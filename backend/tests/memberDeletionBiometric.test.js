const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.MONGODB_URI ||= 'mongodb://127.0.0.1:27017/ssfm-member-deletion-tests';
process.env.BIOMETRIC_TEMPLATE_KEY = crypto.randomBytes(32).toString('base64');

const Member = require('../models/Member');
const Payment = require('../models/Payment');
const MemberMembership = require('../models/MemberMembership');
const Attendance = require('../models/Attendance');
const BiometricEnrollment = require('../models/BiometricEnrollment');
const BiometricCredential = require('../models/BiometricCredential');
const BiometricEnrollmentLock = require('../models/BiometricEnrollmentLock');
const MemberDeletionAudit = require('../models/MemberDeletionAudit');
const MemberImportBatch = require('../models/MemberImportBatch');
const Business = require('../models/Business');
const Enquiry = require('../models/Enquiry');
const Feedback = require('../models/Feedback');
const TrainerAssignment = require('../models/TrainerAssignment');
const TrainerFeedbackLink = require('../models/TrainerFeedbackLink');
const TrainerSession = require('../models/TrainerSession');
const TrainerSessionSchedule = require('../models/TrainerSessionSchedule');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const TrashItem = require('../models/TrashItem');
const { deleteMember } = require('../controllers/memberController');

const tenantId = '507f1f77bcf86cd799439012';
const businessId = '507f1f77bcf86cd799439013';
const memberId = '507f1f77bcf86cd799439011';
const ownerId = '507f1f77bcf86cd799439014';
const paidMembershipId = '507f1f77bcf86cd799439015';
const paymentMembershipId = '507f1f77bcf86cd799439016';

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

const query = value => ({
  select() { return this; },
  session() { return this; },
  lean: async () => value,
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject);
  }
});

const installMocks = (t, { businessType = 'Gym', transactionUnavailable = false, failFirstAttendance = false } = {}) => {
  const member = {
    _id: memberId,
    tenantId,
    businessId,
    fullName: 'Asha Member',
    phone: '9876543210',
    email: 'asha@example.test',
    status: 'Active',
    qrTokenHash: 'hashed-qr',
    sourceEnquiryId: '507f1f77bcf86cd799439017',
    deletionStatus: null,
    deletionInProgress: false,
    deletionProgress: null,
    save: async () => {}
  };
  const calls = {
    find: [],
    count: [],
    delete: [],
    update: [],
    audit: null,
    trash: null,
    memberSaves: 0,
    member
  };
  member.save = async () => { calls.memberSaves += 1; };
  const counts = new Map([
    ['Attendance', 2],
    ['BiometricEnrollment', 1],
    ['BiometricCredential', 1],
    ['MemberMembership', 1],
    ['TrainerAssignment', 1],
    ['TrainerSession', 1],
    ['TrainerSessionSchedule', 1],
    ['Feedback', 1],
    ['TrainerFeedbackLink', 1],
    ['Enquiry', 1],
    ['MemberImportBatch', 1],
    ['TrainerPTPayment', 3],
    ['TrainerPTPackage', 2],
    ['TrainerMonthlyDue', 2]
  ]);
  const models = [
    Attendance,
    BiometricEnrollment,
    BiometricCredential,
    MemberMembership,
    TrainerAssignment,
    TrainerSession,
    TrainerSessionSchedule,
    Feedback,
    TrainerFeedbackLink,
    Enquiry,
    MemberImportBatch
  ];
  const campaignCollection = {
    countDocuments: async filter => {
      calls.count.push({ model: 'GlobalMessageCampaign', filter });
      return filter.currentRecipientId ? 1 : 2;
    },
    updateMany: async (filter, update, options) => {
      calls.update.push({ model: 'GlobalMessageCampaign', filter, update, options });
      return { matchedCount: filter.currentRecipientId ? 1 : 2, modifiedCount: 1 };
    }
  };

  t.mock.method(mongoose.connection, 'collection', () => campaignCollection);
  t.mock.method(Business, 'findOne', () => query({ businessType }));
  t.mock.method(BiometricEnrollmentLock, 'findOne', () => query(null));
  t.mock.method(BiometricEnrollmentLock, 'create', async () => [{ _id: 'lock-1' }]);
  t.mock.method(BiometricEnrollmentLock, 'updateOne', async () => ({ acknowledged: true }));
  t.mock.method(Member, 'findOne', filter => {
    calls.find.push(filter);
    if (filter.deletionStatus === 'COMPLETED') return query(member.deletionStatus === 'COMPLETED' ? member : null);
    if (filter.deletionStatus === 'IN_PROGRESS') return query(member.deletionStatus === 'IN_PROGRESS' ? member : null);
    return query(member);
  });
  t.mock.method(Payment, 'find', filter => {
    calls.find.push({ model: 'Payment', filter });
    return query([{ membershipId: paymentMembershipId }]);
  });
  t.mock.method(MemberMembership, 'find', filter => {
    calls.find.push({ model: 'MemberMembership', filter });
    return query([
      { _id: paymentMembershipId, paidAmount: 0 },
      { _id: paidMembershipId, paidAmount: 300 }
    ]);
  });
  t.mock.method(TrashItem, 'findOne', filter => {
    calls.find.push({ model: 'TrashItem', filter });
    return query(calls.trash);
  });
  t.mock.method(TrashItem, 'create', async (records, options) => {
    calls.trash = {
      ...records[0],
      _id: 'trash-1',
      save: async () => {}
    };
    return [calls.trash];
  });
  t.mock.method(MemberDeletionAudit, 'create', async records => {
    calls.audit = records[0];
    return records;
  });
  t.mock.method(MemberDeletionAudit, 'updateOne', async (filter, update) => {
    calls.audit = update.$set;
    return { acknowledged: true, upsertedCount: 1 };
  });
  t.mock.method(MemberDeletionAudit, 'findOne', () => query(calls.audit));

  const countMethod = (model, name) => t.mock.method(model, 'countDocuments', async filter => {
    calls.count.push({ model: name, filter });
    return counts.get(name) || 0;
  });
  const deleteMethod = (model, name) => t.mock.method(model, 'deleteMany', async (filter, options) => {
    calls.delete.push({ model: name, filter, options });
    if (name === 'Attendance' && failFirstAttendance) {
      const failures = calls.delete.filter(call => call.model === 'Attendance').length;
      if (failures === 1) throw new Error('temporary database failure');
    }
    return { deletedCount: counts.get(name) || 0 };
  });
  const updateMethod = (model, name) => t.mock.method(model, 'updateMany', async (filter, update, options) => {
    calls.update.push({ model: name, filter, update, options });
    return { modifiedCount: counts.get(name) || 0 };
  });
  for (const model of models) countMethod(model, model.modelName);
  for (const model of models.filter(model => model !== BiometricCredential && model !== MemberImportBatch)) {
    deleteMethod(model, model.modelName);
  }
  updateMethod(BiometricCredential, 'BiometricCredential');
  updateMethod(MemberImportBatch, 'MemberImportBatch');
  for (const model of [TrainerPTPayment, TrainerPTPackage, TrainerMonthlyDue]) {
    countMethod(model, model.modelName);
  }

  const session = {
    withTransaction: async callback => {
      if (transactionUnavailable) {
        const error = new Error('Transaction numbers are only allowed on a replica set member or mongos');
        error.code = 20;
        throw error;
      }
      await callback();
    },
    endSession: async () => {}
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  return { member, calls, counts };
};

test('gym-owner deletion is tenant-scoped, removes operational PII, and retains financial records', async t => {
  const { calls } = installMocks(t);
  const res = response();
  await deleteMember({
    params: { id: memberId },
    tenantId,
    owner: { _id: ownerId, businessId, role: 'owner' },
    body: {}
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.trashItemId, 'trash-1');
  assert.equal(res.body.retainedFinancialRecords.payments, 1);
  assert.equal(res.body.retainedFinancialRecords.memberships, 2);
  assert.equal(res.body.retainedFinancialRecords.trainerPayments, 3);
  assert.equal(calls.audit.businessId, businessId);
  assert.equal(calls.audit.deletedAttendanceCount, 2);
  assert.equal(calls.audit.deletedFeedbackCount, 1);
  assert.equal(calls.audit.scrubbedCampaignRecipientCount, 2);
  assert.equal(calls.trash.recordName, 'Deleted member');
  assert.equal(calls.trash.snapshot, null);

  const attendance = calls.delete.find(call => call.model === 'Attendance');
  assert.equal(attendance.filter.tenantId, tenantId);
  assert.equal(attendance.filter.businessId, businessId);
  assert.deepEqual(attendance.filter.$or, [
    { memberId },
    { subjectType: 'Member', subjectId: memberId }
  ]);
  const paymentQuery = calls.find.find(call => call.model === 'Payment');
  assert.equal(paymentQuery.filter.tenantId, tenantId);
  assert.equal(paymentQuery.filter.businessId, businessId);
  assert.equal(calls.delete.some(call => ['Payment', 'TrainerPTPayment', 'TrainerPTPackage', 'TrainerMonthlyDue'].includes(call.model)), false);
  const campaignUpdate = calls.update.find(call => call.model === 'GlobalMessageCampaign'
    && call.filter['recipients.memberId']);
  assert.equal(campaignUpdate.filter.tenantId, tenantId);
  assert.equal(campaignUpdate.filter.businessId, businessId);
  assert.equal(campaignUpdate.update.$set['recipients.$[recipient].memberId'], null);
});

test('personal-trainer deletion resumes safely after a staged failure without duplicating audit records', async t => {
  const { calls } = installMocks(t, {
    businessType: 'Personal Trainer',
    transactionUnavailable: true,
    failFirstAttendance: true
  });
  const req = {
    params: { id: memberId },
    tenantId,
    owner: { _id: ownerId, businessId, role: 'owner' },
    body: {}
  };
  const firstResponse = response();
  await deleteMember(req, firstResponse);
  assert.equal(firstResponse.statusCode, 503);
  assert.equal(calls.memberSaves > 0, true);
  assert.equal(calls.audit, null);

  const secondResponse = response();
  await deleteMember(req, secondResponse);
  assert.equal(secondResponse.statusCode, 200);
  assert.equal(secondResponse.body.trashItemId, 'trash-1');
  assert.equal(calls.audit.status, 'COMPLETED');
  assert.equal(calls.audit.businessId, businessId);
  assert.equal(calls.delete.filter(call => call.model === 'Attendance').length, 2);
  assert.equal(calls.member.deletionStatus, 'COMPLETED');
  assert.equal(calls.member.deletionInProgress, false);
  assert.equal(calls.member.fullName, 'Deleted member');
  assert.equal(calls.member.email, '');
  assert.equal(calls.member.qrTokenHash, null);
  assert.equal(calls.trash.recordName, 'Deleted member');
  assert.equal(calls.audit.retainedTrainerPaymentCount, 3);

  const completedStageCount = calls.delete.length;
  const completedAudit = calls.audit;
  const repeatedResponse = response();
  await deleteMember(req, repeatedResponse);
  assert.equal(repeatedResponse.statusCode, 200);
  assert.equal(repeatedResponse.body.trashItemId, 'trash-1');
  assert.equal(calls.delete.length, completedStageCount);
  assert.equal(calls.audit, completedAudit);
});
