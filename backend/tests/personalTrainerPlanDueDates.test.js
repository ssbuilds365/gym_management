const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const { createMember } = require('../controllers/memberController');
const { renewMemberPlan } = require('../controllers/personalTrainerController');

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

const ptBusinessQuery = () => ({
  select() {
    return this;
  },
  lean: async () => ({
    businessType: 'Personal Trainer',
    timeZone: 'Asia/Kolkata',
    businessName: 'PT Studio'
  })
});

test('new PT client ledger uses the selected plan expiry, not its billing-month start', async t => {
  const memberId = '507f1f77bcf86cd799439011';
  let dueUpdate;
  const session = {
    withTransaction: callback => callback(),
    endSession: async () => {}
  };
  t.mock.method(Member, 'findOne', () => ({
    then: resolve => resolve(null)
  }));
  t.mock.method(Business, 'findById', ptBusinessQuery);
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Member, 'create', async () => [{ _id: memberId }]);
  t.mock.method(TrainerPTPackage, 'findOne', () => ({
    session: async () => null
  }));
  t.mock.method(TrainerPTPackage, 'create', async ([fields]) => [{
    ...fields,
    _id: '507f1f77bcf86cd799439012'
  }]);
  t.mock.method(TrainerMonthlyDue, 'updateOne', async (_filter, update) => {
    dueUpdate = update;
    return { upsertedCount: 1 };
  });

  const res = response();
  await createMember({
    tenantId: '507f1f77bcf86cd799439013',
    owner: { businessId: '507f1f77bcf86cd799439014', _id: '507f1f77bcf86cd799439015' },
    body: {
      fullName: 'Client One',
      phone: '9876543210',
      agreedTrainingFee: 500,
      planDuration: 'Monthly',
      planStartDate: '2026-11-01',
      planExpiryDate: '2026-11-30',
      billingMonth: 11,
      billingYear: 2026
    }
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(
    dueUpdate.$setOnInsert.dueDate.toISOString(),
    '2026-11-30T00:00:00.000Z'
  );
});

test('renewal creates a new due cycle with the renewed expiry and partial payment allocation', async t => {
  const memberId = '507f1f77bcf86cd799439011';
  const packageId = '507f1f77bcf86cd799439012';
  const dueId = new mongoose.Types.ObjectId();
  let dueFields;
  let paymentFields;
  let packageFields;
  const member = {
    _id: new mongoose.Types.ObjectId(memberId),
    fullName: 'Client One',
    phone: '9876543210',
    legacyMemberId: 'PT-001',
    assignedTrainerId: null
  };
  const packageRecord = {
    _id: new mongoose.Types.ObjectId(packageId),
    endDate: new Date('2028-02-29T00:00:00.000Z'),
    save: async () => {}
  };
  const dueRecord = { _id: dueId };

  t.mock.method(Business, 'findById', ptBusinessQuery);
  t.mock.method(Member, 'findOne', () => ({
    lean: async () => member
  }));
  t.mock.method(TrainerPTPackage, 'findOne', () => ({
    sort() {
      return this;
    },
    lean: async () => ({
      packageName: 'Previous plan',
      totalFeeMinor: 50000
    })
  }));
  t.mock.method(TrainerPTPackage, 'create', async fields => {
    packageFields = fields;
    return packageRecord;
  });
  t.mock.method(TrainerMonthlyDue, 'create', async fields => {
    dueFields = fields;
    return dueRecord;
  });
  t.mock.method(TrainerPTPayment.prototype, 'save', async function save() {
    paymentFields = this;
  });

  const res = response();
  await renewMemberPlan({
    params: { memberId },
    tenantId: '507f1f77bcf86cd799439013',
    owner: {
      businessId: '507f1f77bcf86cd799439014',
      _id: '507f1f77bcf86cd799439015',
      name: 'Trainer One'
    },
    body: {
      packageName: 'Renewed plan',
      packageType: 'Monthly',
      startDate: '2028-02-01',
      endDate: '2028-02-29',
      agreedFee: 500,
      paymentOption: 'Partial Payment',
      amountReceived: 125
    }
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(packageFields.endDate.toISOString(), '2028-02-29T00:00:00.000Z');
  assert.equal(dueFields.dueDate.toISOString(), '2028-02-29T00:00:00.000Z');
  assert.equal(dueFields.billingMonth, 2);
  assert.equal(dueFields.billingYear, 2028);
  assert.equal(dueFields.agreedFeeMinor, 50000);
  assert.equal(dueFields.confirmedPaidMinor, 12500);
  assert.equal(dueFields.remainingMinor, 37500);
  assert.equal(dueFields.status, 'PARTIALLY PAID');
  assert.equal(String(paymentFields.allocations[0].dueId), String(dueId));
  assert.equal(paymentFields.allocations[0].remainingBalanceMinor, 37500);
});
