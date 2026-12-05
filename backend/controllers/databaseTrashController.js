const crypto = require('crypto');
const mongoose = require('mongoose');
const DatabaseManagementAudit = require('../models/DatabaseManagementAudit');
const ExpenseAudit = require('../models/ExpenseAudit');
const TrashItem = require('../models/TrashItem');
const { expenseSnapshot } = require('../utils/expenses');
const {
  actorContext,
  modelScope,
  permanentDeleteRestriction,
  resolveModel
} = require('../services/trashService');

const VALID_MODELS = new Set([
  'Member',
  'Expense',
  'Enquiry',
  'MembershipPlan',
  'TrainerStaff',
  'TrainerSession',
  'TrainerSessionSchedule',
  'PersonalNote',
  'Feedback'
]);

class TrashOperationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const dateValue = value => {
  if (!value) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? false
    : parsed;
};

const actorScope = actor => ({
  tenantId: actor.tenantId,
  businessId: actor.businessId,
  ...(actor.trainerId ? { trainerId: actor.trainerId } : { trainerId: null })
});

const softStateFilter = modelName => {
  if (['Member', 'Enquiry', 'MembershipPlan'].includes(modelName)) return { deletedAt: { $ne: null } };
  if (modelName === 'Expense') {
    return { $or: [{ archivedAt: { $ne: null } }, { deletedAt: { $ne: null } }] };
  }
  if (modelName === 'TrainerSession') return { status: 'Cancelled' };
  if (modelName === 'TrainerSessionSchedule') return { status: 'Deleted' };
  return {};
};

const getActor = async req => {
  if (!req.owner?.businessId) throw new TrashOperationError('Business scope is unavailable.', 403);
  return actorContext(req);
};

const scopedItem = (id, actor, session, includeSnapshot = false) => {
  let query = TrashItem.findOne({ _id: id, ...actorScope(actor) });
  if (includeSnapshot) query = query.select('+snapshot +restoreData');
  return query.session(session || null);
};

const addAudit = async ({ req, item, operation, reason, session }) => {
  await DatabaseManagementAudit.create([{
    tenantId: req.tenantId,
    actorId: req.owner._id,
    actorRole: req.owner.role || item.deletedRole,
    category: 'trash',
    operation,
    affectedRecordCount: 1,
    filters: { trashItemId: item._id, originalModel: item.originalModel, originalId: item.originalId },
    reason: reason || `${operation.replace(/_/g, ' ').toLowerCase()} via Recycle Bin`,
    status: 'SUCCEEDED',
    requestId: crypto.randomBytes(18).toString('hex')
  }], { session });
};

const getTrash = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const actor = await getActor(req);
    const page = Number.parseInt(req.query.page, 10) || 1;
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    if (page < 1 || page > 100_000) {
      return res.status(400).json({ success: false, message: 'Invalid page number.' });
    }

    const filter = actorScope(actor);
    const modelName = String(req.query.type || '').trim();
    if (modelName) {
      if (!VALID_MODELS.has(modelName)) {
        return res.status(400).json({ success: false, message: 'Invalid record type.' });
      }
      filter.originalModel = modelName;
    }
    const search = String(req.query.search || '').trim().slice(0, 80);
    if (search) filter.recordName = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const from = dateValue(req.query.from);
    const to = dateValue(req.query.to);
    if (from === false || to === false || (from && to && from > to)) {
      return res.status(400).json({ success: false, message: 'Choose a valid date range.' });
    }
    if (from || to) {
      filter.deletedAt = {};
      if (from) filter.deletedAt.$gte = from;
      if (to) {
        const toExclusive = new Date(to);
        toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);
        filter.deletedAt.$lt = toExclusive;
      }
    }

    const [total, permanentDeleteCount] = await Promise.all([
      TrashItem.countDocuments(filter),
      TrashItem.countDocuments({ ...actorScope(actor), permanentDeleteAllowed: true })
    ]);
    const resolvedPage = Math.min(page, Math.max(1, Math.ceil(total / limit)));
    const records = await TrashItem.find(filter)
      .select('originalModel originalId recordName deletedByName deletedRole deletedAt restoreMode permanentDeleteAllowed permanentDeleteRestriction reason')
      .sort({ deletedAt: -1, _id: -1 })
      .skip((resolvedPage - 1) * limit)
      .limit(limit)
      .lean();
    return res.json({
      success: true,
      page: resolvedPage,
      limit,
      total,
      permanentDeleteCount,
      records
    });
  } catch (error) {
    if (error instanceof TrashOperationError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('List Recycle Bin error:', error);
    return res.status(503).json({ success: false, message: 'Recycle Bin is temporarily unavailable.' });
  }
};

const restoreSoftRecord = async ({ item, req, session }) => {
  const model = resolveModel(item.originalModel);
  const filter = {
    _id: item.originalId,
    ...modelScope(item.originalModel, item.tenantId, item.businessId, item.trainerId),
    ...softStateFilter(item.originalModel)
  };
  const update = {};
  switch (item.originalModel) {
    case 'Member':
      update.deletedAt = null;
      if (item.restoreData?.status) update.status = item.restoreData.status;
      break;
    case 'Expense':
      update.deletedAt = null;
      update.deletedBy = null;
      update.archivedAt = null;
      update.archivedBy = null;
      break;
    case 'Enquiry':
      update.deletedAt = null;
      update.updatedBy = req.owner._id;
      break;
    case 'MembershipPlan':
      update.deletedAt = null;
      if (item.restoreData?.status) update.status = item.restoreData.status;
      break;
    case 'TrainerSession':
      update.status = item.restoreData?.status || 'Scheduled';
      break;
    case 'TrainerSessionSchedule':
      update.status = item.restoreData?.status || 'Active';
      break;
    default:
      throw new TrashOperationError('This record cannot be restored safely.', 409);
  }
  if (item.originalModel === 'Expense') {
    const expense = await model.findOne(filter).session(session);
    if (!expense) throw new TrashOperationError('The original record is no longer available to restore.', 409);
    const before = expenseSnapshot(expense);
    Object.assign(expense, update, { updatedBy: req.owner._id });
    await expense.save({ session });
    await ExpenseAudit.create([{
      tenantId: item.tenantId,
      businessId: item.businessId,
      expenseId: expense._id,
      action: 'RESTORED',
      actorId: req.owner._id,
      before,
      after: expenseSnapshot(expense)
    }], { session });
    return;
  }
  const restored = await model.findOneAndUpdate(filter, { $set: update }, {
    new: true,
    session
  });
  if (!restored) throw new TrashOperationError('The original record is no longer available to restore.', 409);

  if (item.originalModel === 'TrainerSessionSchedule' && Array.isArray(item.restoreData?.occurrences)) {
    for (const occurrence of item.restoreData.occurrences) {
      await resolveModel('TrainerSession').updateOne({
        _id: occurrence.id,
        tenantId: item.tenantId,
        businessId: item.businessId,
        ownerId: item.trainerId,
        scheduleId: item.originalId,
        status: 'Cancelled'
      }, { $set: { status: occurrence.status } }, { session });
    }
  }
};

const restoreTrashItem = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid Recycle Bin item ID.' });
  }
  const session = await mongoose.startSession();
  try {
    const actor = await getActor(req);
    let restoredItem;
    await session.withTransaction(async () => {
      const item = await scopedItem(req.params.id, actor, session, true);
      if (!item) throw new TrashOperationError('Recycle Bin item not found.', 404);
      if (item.restoreMode === 'none') {
        throw new TrashOperationError(item.permanentDeleteRestriction || 'Restoration is disabled for this item.', 409);
      }
      if (item.restoreMode === 'soft') {
        await restoreSoftRecord({ item, req, session });
      } else {
        const model = resolveModel(item.originalModel);
        if (!VALID_MODELS.has(item.originalModel) || !item.snapshot || !model) {
          throw new TrashOperationError('This item does not contain restorable record data.', 409);
        }
        const snapshot = { ...item.snapshot, _id: item.originalId };
        delete snapshot.__v;
        const expectedScope = modelScope(item.originalModel, item.tenantId, item.businessId, item.trainerId);
        if (item.originalModel === 'Feedback') delete expectedScope.trainerId;
        if (Object.entries(expectedScope).some(([field, value]) => String(snapshot[field]) !== String(value))) {
          throw new TrashOperationError('Stored record scope does not match this Recycle Bin item.', 409);
        }
        if (item.originalModel === 'Feedback' && snapshot.trainerId
            && String(snapshot.trainerId) !== String(item.trainerId)) {
          throw new TrashOperationError('Stored feedback belongs to another trainer.', 409);
        }
        const restoredDocument = new model(snapshot);
        await restoredDocument.save({ session, timestamps: false });
      }
      await item.deleteOne({ session });
      await addAudit({ req, item, operation: 'TRASH_RESTORE', session });
      restoredItem = { id: item._id, originalModel: item.originalModel, originalId: item.originalId };
    });
    return res.json({ success: true, message: 'Record restored successfully.', restoredItem });
  } catch (error) {
    if (error instanceof TrashOperationError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: 'A conflicting record already exists; this item was not restored.' });
    }
    console.error('Restore Recycle Bin item error:', error);
    return res.status(503).json({ success: false, message: 'Unable to restore this record.' });
  } finally {
    await session.endSession();
  }
};

const permanentlyDeleteOne = async ({ id, req, actor, reason }) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const item = await scopedItem(id, actor, session, true);
      if (!item) throw new TrashOperationError('Recycle Bin item not found.', 404);
      const restriction = await permanentDeleteRestriction(item, session);
      if (restriction) throw new TrashOperationError(restriction, 409);
      const model = resolveModel(item.originalModel);
      if (!model || !VALID_MODELS.has(item.originalModel)) {
        throw new TrashOperationError('This record type cannot be permanently deleted.', 409);
      }
      if (item.restoreMode === 'none') {
        throw new TrashOperationError(item.permanentDeleteRestriction || 'Permanent deletion is disabled for this item.', 409);
      }
      if (item.restoreMode === 'soft') {
        const filter = {
          _id: item.originalId,
          ...modelScope(item.originalModel, item.tenantId, item.businessId, item.trainerId),
          ...softStateFilter(item.originalModel)
        };
        const deletion = await model.deleteOne(filter, { session });
        if (deletion.deletedCount !== 1) {
          throw new TrashOperationError('Original record was not found; the Recycle Bin entry was retained.', 409);
        }
      }
      await item.deleteOne({ session });
      await addAudit({ req, item, operation: 'TRASH_PERMANENT_DELETE', reason, session });
      result = { id: item._id, originalModel: item.originalModel };
    });
    return { success: true, result };
  } finally {
    await session.endSession();
  }
};

const validateDeleteConfirmation = req => {
  if (req.body?.confirmationText !== 'DELETE') {
    throw new TrashOperationError('Type DELETE to confirm permanent deletion.');
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 8 || reason.length > 500) {
    throw new TrashOperationError('Provide a reason between 8 and 500 characters.');
  }
  return reason;
};

const permanentDelete = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid Recycle Bin item ID.' });
  }
  try {
    const reason = validateDeleteConfirmation(req);
    const actor = await getActor(req);
    const { result } = await permanentlyDeleteOne({ id: req.params.id, req, actor, reason });
    return res.json({
      success: true,
      deletedCount: 1,
      failedCount: 0,
      results: [{ ...result, success: true }]
    });
  } catch (error) {
    if (error instanceof TrashOperationError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Permanent Recycle Bin deletion error:', error);
    return res.status(503).json({ success: false, message: 'Unable to permanently delete this record.' });
  }
};

const permanentDeleteMany = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100
      || ids.some(id => !mongoose.Types.ObjectId.isValid(id))
      || new Set(ids.map(String)).size !== ids.length) {
    return res.status(400).json({ success: false, message: 'Select between 1 and 100 unique Recycle Bin records.' });
  }
  let reason;
  let actor;
  try {
    reason = validateDeleteConfirmation(req);
    actor = await getActor(req);
  } catch (error) {
    return res.status(error.status || 400).json({ success: false, message: error.message });
  }

  const results = [];
  for (const id of ids) {
    try {
      const { result } = await permanentlyDeleteOne({ id, req, actor, reason });
      results.push({ ...result, success: true });
    } catch (error) {
      results.push({
        id,
        success: false,
        message: error instanceof TrashOperationError ? error.message : 'Permanent deletion failed.'
      });
      if (!(error instanceof TrashOperationError)) console.error('Bulk Recycle Bin deletion error:', error);
    }
  }
  const deletedCount = results.filter(result => result.success).length;
  return res.status(deletedCount === results.length ? 200 : deletedCount ? 207 : 409).json({
    success: deletedCount === results.length,
    deletedCount,
    failedCount: results.length - deletedCount,
    message: results.find(result => !result.success)?.message || '',
    results
  });
};

const emptyTrash = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  let reason;
  let actor;
  try {
    reason = validateDeleteConfirmation(req);
    actor = await getActor(req);
  } catch (error) {
    return res.status(error.status || 400).json({ success: false, message: error.message });
  }

  let cursor;
  try {
    const scope = actorScope(actor);
    const retainedCount = await TrashItem.countDocuments({
      ...scope,
      permanentDeleteAllowed: false
    });
    cursor = TrashItem.find({ ...scope, permanentDeleteAllowed: true })
      .select('_id')
      .sort({ _id: 1 })
      .lean()
      .cursor();
    const results = [];
    for await (const item of cursor) {
      try {
        const { result } = await permanentlyDeleteOne({ id: item._id, req, actor, reason });
        results.push({ ...result, success: true });
      } catch (error) {
        results.push({
          id: item._id,
          success: false,
          message: error instanceof TrashOperationError ? error.message : 'Permanent deletion failed.'
        });
        if (!(error instanceof TrashOperationError)) console.error('Empty Recycle Bin deletion error:', error);
      }
    }
    const deletedCount = results.filter(result => result.success).length;
    return res.status(deletedCount === results.length ? 200 : deletedCount ? 207 : 409).json({
      success: deletedCount === results.length,
      deletedCount,
      failedCount: results.length - deletedCount,
      retainedCount,
      message: results.find(result => !result.success)?.message || '',
      results
    });
  } catch (error) {
    console.error('Empty Recycle Bin error:', error);
    return res.status(503).json({ success: false, message: 'Unable to empty the Recycle Bin.' });
  } finally {
    if (cursor) await cursor.close();
  }
};

module.exports = {
  emptyTrash,
  getTrash,
  permanentDelete,
  permanentDeleteMany,
  restoreTrashItem
};
