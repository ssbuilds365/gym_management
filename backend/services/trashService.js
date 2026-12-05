const Business = require('../models/Business');
const Attendance = require('../models/Attendance');
const BiometricCredential = require('../models/BiometricCredential');
const BiometricEnrollment = require('../models/BiometricEnrollment');
const Enquiry = require('../models/Enquiry');
const Expense = require('../models/Expense');
const Feedback = require('../models/Feedback');
const Member = require('../models/Member');
const MembershipPlan = require('../models/MembershipPlan');
const MemberDeletionAudit = require('../models/MemberDeletionAudit');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const PersonalNote = require('../models/PersonalNote');
const TrainerAssignment = require('../models/TrainerAssignment');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerSession = require('../models/TrainerSession');
const TrainerSessionSchedule = require('../models/TrainerSessionSchedule');
const TrainerStaff = require('../models/TrainerStaff');
const MemberMembership = require('../models/MemberMembership');
const Payment = require('../models/Payment');
const TrashItem = require('../models/TrashItem');

const modelByName = Object.freeze({
  Member,
  Expense,
  Enquiry,
  MembershipPlan,
  TrainerStaff,
  TrainerSession,
  TrainerSessionSchedule,
  PersonalNote,
  Feedback
});

const modelScope = (modelName, tenantId, businessId, ownerId) => {
  const filter = { tenantId };
  if (modelName !== 'TrainerStaff') filter.businessId = businessId;
  if (['TrainerSession', 'TrainerSessionSchedule', 'PersonalNote'].includes(modelName)) {
    filter.ownerId = ownerId;
  }
  if (modelName === 'Feedback') filter.trainerId = ownerId;
  return filter;
};

const actorContext = async req => {
  if (!req.tenantId || !req.owner?.businessId) {
    throw new Error('Authenticated Trash scope is unavailable.');
  }
  const business = await Business.findOne({
    _id: req.owner.businessId,
    businessType: { $exists: true }
  }).select('businessType').lean();
  if (!business) throw new Error('Business context is unavailable for Trash operation.');
  const isPersonalTrainer = business.businessType === 'Personal Trainer';
  return {
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    trainerId: isPersonalTrainer ? req.owner._id : null,
    deletedBy: req.owner._id,
    deletedByName: String(req.owner.name || req.owner.fullName || '').slice(0, 120),
    deletedRole: isPersonalTrainer ? 'Personal Trainer' : 'Gym Owner'
  };
};

const createTrashRecord = async ({
  req,
  modelName,
  record,
  recordName,
  restoreMode,
  snapshot = null,
  restoreData = null,
  permanentDeleteAllowed = false,
  permanentDeleteRestriction = '',
  reason = '',
  session
}) => {
  const actor = await actorContext(req);
  if (!modelByName[modelName] || !record?._id) {
    throw new Error('Unsupported or invalid Trash record.');
  }
  const originalScope = modelScope(modelName, actor.tenantId, actor.businessId, req.owner._id);
  const existing = await TrashItem.findOne({
    ...originalScope,
    originalModel: modelName,
    originalId: record._id
  }).session(session || null);
  if (existing) throw new Error('This record is already in the Recycle Bin.');

  const [trashItem] = await TrashItem.create([{
    ...actor,
    originalModel: modelName,
    originalId: record._id,
    recordName: String(recordName || 'Unnamed record').trim().slice(0, 160),
    restoreMode,
    snapshot,
    restoreData,
    permanentDeleteAllowed,
    permanentDeleteRestriction,
    reason: String(reason || '').trim().slice(0, 500)
  }], { session });
  return trashItem;
};

const permanentDeleteRestriction = async (item, session) => {
  if (!item.permanentDeleteAllowed) {
    return item.permanentDeleteRestriction || 'Permanent deletion is disabled for this record type.';
  }
  const model = modelByName[item.originalModel];
  if (!model) return 'This record type is not supported for permanent deletion.';
  const query = (sourceModel, filter) => {
    const operation = sourceModel.exists(filter);
    return session ? operation.session(session) : operation;
  };
  if (item.originalModel === 'Member') {
    const id = item.originalId;
    const references = await Promise.all([
      query(Payment, { tenantId: item.tenantId, memberId: id }),
      query(MemberMembership, { tenantId: item.tenantId, memberId: id }),
      query(Attendance, { tenantId: item.tenantId, memberId: id }),
      query(BiometricEnrollment, { tenantId: item.tenantId, memberId: id }),
      query(BiometricCredential, { tenantId: item.tenantId, memberId: id }),
      query(TrainerPTPackage, { tenantId: item.tenantId, businessId: item.businessId, memberId: id }),
      query(TrainerPTPayment, { tenantId: item.tenantId, businessId: item.businessId, memberId: id }),
      query(TrainerMonthlyDue, { tenantId: item.tenantId, businessId: item.businessId, memberId: id }),
      query(TrainerAssignment, { tenantId: item.tenantId, businessId: item.businessId, memberId: id }),
      query(Enquiry, { tenantId: item.tenantId, businessId: item.businessId, convertedMemberId: id }),
      query(MemberDeletionAudit, { tenantId: item.tenantId, deletedMemberId: id })
    ]);
    return references.some(Boolean)
      ? 'Member records linked to attendance, biometrics, financial, or audit history must be retained.'
      : '';
  }
  if (item.originalModel === 'Expense') {
    return 'Expense and financial audit history must be retained.';
  }

  if (item.originalModel === 'Enquiry') {
    const enquiry = item.restoreMode === 'snapshot'
      ? item.snapshot
      : await model.findOne({
        _id: item.originalId,
        tenantId: item.tenantId,
        businessId: item.businessId
      }).select('convertedMemberId status').session(session || null).lean();
    if (enquiry?.convertedMemberId || enquiry?.status === 'CONVERTED') {
      return 'Converted enquiries are retained with their member history.';
    }
  }
  if (item.originalModel === 'MembershipPlan') {
    if (await query(MemberMembership, {
      tenantId: item.tenantId,
      businessId: item.businessId,
      planId: item.originalId
    })) {
      return 'Membership plans referenced by membership history cannot be permanently deleted.';
    }
  }
  if (item.originalModel === 'TrainerStaff') {
    const id = item.originalId;
    const references = await Promise.all([
      query(Member, { tenantId: item.tenantId, businessId: item.businessId, assignedTrainerId: id }),
      query(Member, { tenantId: item.tenantId, businessId: item.businessId, additionalTrainerIds: id }),
      query(TrainerAssignment, { tenantId: item.tenantId, businessId: item.businessId, trainerId: id }),
      query(TrainerPTPackage, { tenantId: item.tenantId, businessId: item.businessId, trainerId: id }),
      query(MemberMembership, { tenantId: item.tenantId, businessId: item.businessId, attributedTrainerId: id }),
      query(Payment, { tenantId: item.tenantId, businessId: item.businessId, attributedTrainerId: id }),
      query(Enquiry, {
        tenantId: item.tenantId,
        businessId: item.businessId,
        $or: [
          { assignedStaffId: id },
          { 'followUps.assignedStaffId': id },
          { 'trials.assignedTrainerId': id }
        ]
      })
    ]);
    if (references.some(Boolean)) return 'Trainer or staff history still references this record.';
  }
  if (item.originalModel === 'TrainerSession') {
    const sessionRecord = item.restoreMode === 'snapshot'
      ? item.snapshot
      : await model.findOne({
        _id: item.originalId,
        tenantId: item.tenantId,
        businessId: item.businessId,
        ownerId: item.trainerId
      }).select('status').session(session || null).lean();
    if (sessionRecord?.status === 'Completed') return 'Completed training history cannot be permanently deleted.';
  }
  if (item.originalModel === 'TrainerSessionSchedule') {
    if (await query(TrainerSession, {
      tenantId: item.tenantId,
      businessId: item.businessId,
      ownerId: item.trainerId,
      scheduleId: item.originalId
    })) {
      return 'Schedules referenced by session history cannot be permanently deleted.';
    }
  }
  return '';
};

const resolveModel = modelName => modelByName[modelName] || null;

module.exports = {
  actorContext,
  createTrashRecord,
  modelScope,
  permanentDeleteRestriction,
  resolveModel
};
