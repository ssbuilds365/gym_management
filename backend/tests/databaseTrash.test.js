const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Business = require('../models/Business');
const DatabaseManagementAudit = require('../models/DatabaseManagementAudit');
const Enquiry = require('../models/Enquiry');
const Attendance = require('../models/Attendance');
const BiometricCredential = require('../models/BiometricCredential');
const BiometricEnrollment = require('../models/BiometricEnrollment');
const MemberDeletionAudit = require('../models/MemberDeletionAudit');
const MemberMembership = require('../models/MemberMembership');
const Payment = require('../models/Payment');
const TrashItem = require('../models/TrashItem');
const TrainerAssignment = require('../models/TrainerAssignment');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const {
  getTrash,
  permanentDelete,
  restoreTrashItem
} = require('../controllers/databaseTrashController');
const {
  modelScope,
  permanentDeleteRestriction
} = require('../services/trashService');

const createResponse = () => ({
  headers: {},
  statusCode: 200,
  set(name, value) {
    this.headers[name] = value;
    return this;
  },
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

const businessQuery = business => ({
  select() {
    return this;
  },
  lean: async () => business
});

const trashQuery = item => ({
  select() {
    return this;
  },
  session: async () => item
});

test('trash queries are scoped to tenant, business, and the authenticated PT', async t => {
  const tenantId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const findCalls = [];
  let requestedSkip;
  t.mock.method(Business, 'findOne', () => businessQuery({ businessType: 'Personal Trainer' }));
  t.mock.method(TrashItem, 'countDocuments', filter => Promise.resolve(
    filter.permanentDeleteAllowed ? 1 : 2
  ));
  t.mock.method(TrashItem, 'find', filter => {
    findCalls.push(filter);
    return {
      select() { return this; },
      sort() { return this; },
      skip(value) {
        requestedSkip = value;
        return this;
      },
      limit() { return this; },
      lean: async () => []
    };
  });

  const response = createResponse();
  await getTrash({
    query: { page: '9', search: 'session' },
    tenantId,
    owner: { _id: ownerId, businessId: tenantId, name: 'Trainer' }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.page, 1);
  assert.equal(requestedSkip, 0);
  assert.equal(response.body.total, 2);
  assert.equal(response.body.permanentDeleteCount, 1);
  assert.equal(String(findCalls[0].tenantId), String(tenantId));
  assert.equal(String(findCalls[0].businessId), String(tenantId));
  assert.equal(String(findCalls[0].trainerId), String(ownerId));
  assert.equal(new RegExp(findCalls[0].recordName.$regex, 'i').test('Session A'), true);
});

test('a non-restorable member tombstone cannot be restored', async t => {
  const tenantId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const item = {
    _id: new mongoose.Types.ObjectId(),
    tenantId,
    businessId: tenantId,
    trainerId: ownerId,
    originalModel: 'Member',
    originalId: new mongoose.Types.ObjectId(),
    restoreMode: 'none',
    permanentDeleteRestriction: 'Member deletion is not reversible.'
  };
  const transactionSession = {
    withTransaction: async callback => callback(),
    endSession: async () => {}
  };
  t.mock.method(mongoose, 'startSession', async () => transactionSession);
  t.mock.method(Business, 'findOne', () => businessQuery({ businessType: 'Personal Trainer' }));
  t.mock.method(TrashItem, 'findOne', () => trashQuery(item));

  const response = createResponse();
  await restoreTrashItem({
    params: { id: String(item._id) },
    tenantId,
    owner: { _id: ownerId, businessId: tenantId, name: 'Trainer' }
  }, response);

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.message, item.permanentDeleteRestriction);
});

test('restoring an enquiry requires the original to remain deleted and audits the operation', async t => {
  const tenantId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const item = {
    _id: new mongoose.Types.ObjectId(),
    tenantId,
    businessId: tenantId,
    trainerId: ownerId,
    originalModel: 'Enquiry',
    originalId: new mongoose.Types.ObjectId(),
    restoreMode: 'soft',
    restoreData: null,
    deleteOne: async () => {}
  };
  const transactionSession = {
    withTransaction: async callback => callback(),
    endSession: async () => {}
  };
  let restoreFilter;
  let auditEvents = 0;
  t.mock.method(mongoose, 'startSession', async () => transactionSession);
  t.mock.method(Business, 'findOne', () => businessQuery({ businessType: 'Gym' }));
  t.mock.method(TrashItem, 'findOne', () => trashQuery(item));
  t.mock.method(Enquiry, 'findOneAndUpdate', (filter, update) => {
    restoreFilter = filter;
    assert.equal(update.$set.deletedAt, null);
    return Promise.resolve({ _id: item.originalId });
  });
  t.mock.method(DatabaseManagementAudit, 'create', async () => {
    auditEvents++;
    return [];
  });

  const response = createResponse();
  await restoreTrashItem({
    params: { id: String(item._id) },
    tenantId,
    owner: { _id: ownerId, businessId: tenantId, name: 'Owner', role: 'owner' }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(restoreFilter.deletedAt, { $ne: null });
  assert.equal(String(restoreFilter.tenantId), String(tenantId));
  assert.equal(String(restoreFilter.businessId), String(tenantId));
  assert.equal(auditEvents, 1);
});

test('permanent deletion removes both an eligible original record and its Trash item', async t => {
  const tenantId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  let originalDeleted = false;
  let trashDeleted = false;
  const item = {
    _id: new mongoose.Types.ObjectId(),
    tenantId,
    businessId: tenantId,
    trainerId: null,
    originalModel: 'Enquiry',
    originalId: new mongoose.Types.ObjectId(),
    restoreMode: 'soft',
    permanentDeleteAllowed: true,
    deleteOne: async () => { trashDeleted = true; }
  };
  const transactionSession = {
    withTransaction: async callback => callback(),
    endSession: async () => {}
  };
  t.mock.method(mongoose, 'startSession', async () => transactionSession);
  t.mock.method(Business, 'findOne', () => businessQuery({ businessType: 'Gym' }));
  t.mock.method(TrashItem, 'findOne', () => trashQuery(item));
  t.mock.method(Enquiry, 'findOne', () => ({
    select() { return this; },
    session() { return this; },
    lean: async () => ({ status: 'NEW', convertedMemberId: null })
  }));
  t.mock.method(Enquiry, 'deleteOne', filter => {
    assert.equal(String(filter.tenantId), String(tenantId));
    assert.equal(String(filter.businessId), String(tenantId));
    originalDeleted = true;
    return Promise.resolve({ deletedCount: 1 });
  });
  t.mock.method(DatabaseManagementAudit, 'create', async () => []);

  const response = createResponse();
  await permanentDelete({
    params: { id: String(item._id) },
    body: { reason: 'Obsolete enquiry retention ended', confirmationText: 'DELETE' },
    tenantId,
    owner: { _id: ownerId, businessId: tenantId, role: 'owner' }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.deletedCount, 1);
  assert.equal(originalDeleted, true);
  assert.equal(trashDeleted, true);
});

test('membership and trainer record scopes retain tenant and owner boundaries', () => {
  const tenantId = new mongoose.Types.ObjectId();
  const businessId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  assert.deepEqual(modelScope('TrainerSession', tenantId, businessId, ownerId), {
    tenantId,
    businessId,
    ownerId
  });
  assert.deepEqual(modelScope('Member', tenantId, businessId, ownerId), {
    tenantId,
    businessId
  });
});

test('financial records remain non-purgeable even with an explicit request', async () => {
  const restriction = await permanentDeleteRestriction({
    originalModel: 'Expense',
    permanentDeleteAllowed: false,
    permanentDeleteRestriction: 'Expense and financial audit history must be retained.'
  });
  assert.equal(restriction, 'Expense and financial audit history must be retained.');

  const trashSchema = TrashItem.schema;
  assert.equal(trashSchema.path('snapshot').options.select, false);
  assert.equal(trashSchema.path('restoreData').options.select, false);
  assert.equal(
    trashSchema.indexes().some(([fields, options]) =>
      options.unique === true && options.name === 'trash_original_record_unique'
      && fields.originalModel === 1 && fields.originalId === 1
    ),
    true
  );
});

test('member history, payment, attendance, and biometric references block permanent deletion', async t => {
  const tenantId = new mongoose.Types.ObjectId();
  const businessId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const dependencyModels = [
    Payment,
    MemberMembership,
    Attendance,
    BiometricEnrollment,
    BiometricCredential,
    TrainerPTPackage,
    TrainerPTPayment,
    TrainerMonthlyDue,
    TrainerAssignment,
    Enquiry,
    MemberDeletionAudit
  ];

  for (const model of dependencyModels) {
    t.mock.method(model, 'exists', filter => {
      assert.equal(String(filter.memberId || filter.convertedMemberId || filter.deletedMemberId), String(memberId));
      return Promise.resolve(model === Payment ? { _id: new mongoose.Types.ObjectId() } : null);
    });
  }

  const restriction = await permanentDeleteRestriction({
    originalModel: 'Member',
    originalId: memberId,
    tenantId,
    businessId,
    restoreMode: 'soft',
    permanentDeleteAllowed: true
  });
  assert.match(restriction, /financial, or audit history must be retained/);
});
