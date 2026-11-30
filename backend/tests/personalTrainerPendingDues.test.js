const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const {
  getPersonalTrainerPendingDueSummary,
  listPersonalTrainerPendingDues
} = require('../controllers/personalTrainerController');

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

const mockPersonalTrainerBusiness = t => t.mock.method(Business, 'findById', () => ({
  select() {
    return this;
  },
  lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
}));

test('pending list skips synchronization and summary work for filtered list requests', async t => {
  mockPersonalTrainerBusiness(t);
  let selectedFields;
  const rows = [{
    _id: 'due-1',
    memberId: { fullName: 'Client One', phone: '9876543210' },
    status: 'UNPAID'
  }];
  t.mock.method(TrainerMonthlyDue, 'find', () => ({
    select(fields) {
      selectedFields = fields;
      return this;
    },
    populate() {
      return this;
    },
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => rows
  }));
  t.mock.method(TrainerMonthlyDue, 'countDocuments', async () => 1);
  const aggregate = t.mock.method(TrainerMonthlyDue, 'aggregate', () => {
    throw new Error('The list endpoint should not wait for summary aggregation');
  });

  const res = response();
  await listPersonalTrainerPendingDues({
    tenantId: 'tenant-1',
    owner: { businessId: 'business-1', _id: 'owner-1' },
    query: { sync: 'false', includeSummary: 'false' }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.dues, rows);
  assert.equal(res.body.summary, undefined);
  assert.equal(res.body.pagination.total, 1);
  assert.match(selectedFields, /remainingMinor/);
  assert.doesNotMatch(selectedFields, /packageId/);
  assert.equal(aggregate.mock.calls.length, 0);
});

test('pending summary returns aggregate totals and counts distinct members', async t => {
  mockPersonalTrainerBusiness(t);
  let pipeline;
  let allowDiskUse;
  t.mock.method(TrainerMonthlyDue, 'aggregate', value => {
    pipeline = value;
    return {
      allowDiskUse(value) {
        allowDiskUse = value;
        return Promise.resolve([{
          totalOutstandingMinor: 12550,
          unpaidCount: 2,
          partialCount: 1,
          overdueCount: 1,
          memberCount: 2
        }]);
      }
    };
  });

  const res = response();
  await getPersonalTrainerPendingDueSummary({
    tenantId: 'tenant-1',
    owner: { businessId: 'business-1', _id: 'owner-1' }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.summary.totalOutstandingMinor, 12550);
  assert.equal(res.body.summary.totalOutstanding, 125.5);
  assert.equal(res.body.summary.memberCount, 2);
  assert.equal(allowDiskUse, true);
  assert.equal(pipeline.filter(stage => stage.$group).length, 2);
});
