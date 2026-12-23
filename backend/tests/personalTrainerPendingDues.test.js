const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const {
  getPersonalTrainerPendingDueSummary,
  generatePersonalTrainerMonthlyDues,
  listPersonalTrainerPendingDues,
  getPTEligibleMembers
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

test('pending status uses the ledger due date, not the related training-plan expiry', async t => {
  mockPersonalTrainerBusiness(t);
  let selectedFields;
  let listFilter;
  const populatedFields = [];
  const rows = [{
    _id: 'due-1',
    memberId: { fullName: 'Client One', phone: '9876543210', gender: 'Female' },
    packageId: {
      packageName: 'Strength Plan',
      packageType: 'Personal Training',
      endDate: new Date('2000-01-31T00:00:00.000Z')
    },
    dueDate: new Date('2999-01-01T00:00:00.000Z'),
    status: 'UNPAID'
  }];
  t.mock.method(TrainerMonthlyDue, 'find', filter => {
    listFilter = filter;
    return ({
    select(fields) {
      selectedFields = fields;
      return this;
    },
    populate(path, fields) {
      populatedFields.push({ path, fields });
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
    });
  });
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
  assert.equal(res.body.dues[0].dueDate.toISOString(), '2999-01-01T00:00:00.000Z');
  assert.equal(res.body.dues[0].status, 'UNPAID');
  assert.equal(res.body.dues[0].memberId.gender, 'Female');
  assert.equal(res.body.dues[0].packageName, 'Strength Plan');
  assert.equal(res.body.dues[0].packageType, 'Personal Training');
  assert.equal(res.body.dues[0].packageExpiryDate.toISOString(), '2000-01-31T00:00:00.000Z');
  assert.equal(listFilter.tenantId, 'tenant-1');
  assert.equal(listFilter.businessId, 'business-1');
  assert.equal(res.body.dues[0].packageId, undefined);
  assert.equal(res.body.summary, undefined);
  assert.equal(res.body.pagination.total, 1);
  assert.match(selectedFields, /remainingMinor/);
  assert.match(selectedFields, /packageId/);
  assert.deepEqual(populatedFields[0], {
    path: 'memberId',
    fields: 'fullName phone gender legacyMemberId'
  });
  assert.equal(aggregate.mock.calls.length, 0);
});

test('PT eligible payment members retain gender for grouped WhatsApp reminders', async t => {
  mockPersonalTrainerBusiness(t);
  let filter;
  t.mock.method(TrainerMonthlyDue, 'find', query => {
    filter = query;
    return {
      populate() { return this; },
      sort() { return this; },
      lean: async () => [{
        _id: 'due-1',
        memberId: {
          _id: 'member-1',
          fullName: 'Reena',
          phone: '9876543210',
          legacyMemberId: 'PT-001',
          gender: 'Female'
        },
        packageId: { _id: 'package-1', packageName: 'Strength Plan' },
        billingMonth: 12,
        billingYear: 2026,
        agreedFeeMinor: 50000,
        confirmedPaidMinor: 20000,
        remainingMinor: 30000
      }]
    };
  });

  const res = response();
  await getPTEligibleMembers({
    tenantId: 'tenant-1',
    owner: { businessId: 'business-1', _id: 'owner-1' },
    query: {}
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(filter.tenantId, 'tenant-1');
  assert.equal(filter.businessId, 'business-1');
  assert.equal(res.body.members[0].gender, 'Female');
  assert.equal(res.body.members[0].pendingAmount, 300);
});

test('Overdue filter queries ledger due dates within the current tenant and business', async t => {
  mockPersonalTrainerBusiness(t);
  let listFilter;
  t.mock.method(TrainerMonthlyDue, 'find', filter => {
    listFilter = filter;
    return {
      select() { return this; },
      populate() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => []
    };
  });
  t.mock.method(TrainerMonthlyDue, 'countDocuments', async () => 0);
  const distinct = t.mock.method(TrainerPTPackage, 'distinct', async () => {
    throw new Error('Overdue filtering must not use plan expiry');
  });

  const res = response();
  await listPersonalTrainerPendingDues({
    tenantId: 'tenant-1',
    owner: { businessId: 'business-1', _id: 'owner-1' },
    query: { status: 'OVERDUE', includeSummary: 'false' }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(listFilter.tenantId, 'tenant-1');
  assert.equal(listFilter.businessId, 'business-1');
  assert.deepEqual(listFilter.status, { $in: ['UNPAID', 'PARTIALLY PAID'] });
  assert.ok(listFilter.dueDate.$lt instanceof Date);
  assert.equal(distinct.mock.calls.length, 0);
});

test('monthly due generation stores the plan expiry date without shifting its UTC calendar date', async t => {
  mockPersonalTrainerBusiness(t);
  let operations;
  t.mock.method(TrainerPTPackage, 'find', () => ({
    select() {
      return this;
    },
    lean: async () => [{
      _id: 'package-1',
      memberId: 'member-1',
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-30T00:00:00.000Z'),
      totalFeeMinor: 50000,
      status: 'Expired'
    }]
  }));
  t.mock.method(TrainerMonthlyDue, 'bulkWrite', async writes => {
    operations = writes;
    return { upsertedCount: writes.length };
  });

  const res = response();
  await generatePersonalTrainerMonthlyDues({
    tenantId: 'tenant-1',
    owner: { businessId: 'business-1', _id: 'owner-1' }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(operations.length, 1);
  assert.equal(
    operations[0].updateOne.update.$setOnInsert.dueDate.toISOString(),
    '2026-11-30T00:00:00.000Z'
  );
});

test('a due date today remains pending for the full Asia/Kolkata calendar day', async t => {
  mockPersonalTrainerBusiness(t);
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date()).reduce((values, part) => {
    if (part.type !== 'literal') values[part.type] = part.value;
    return values;
  }, {});
  const expiry = new Date(`${dateParts.year}-${dateParts.month}-${dateParts.day}T00:00:00.000Z`);
  t.mock.method(TrainerMonthlyDue, 'find', () => ({
    select() {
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
    lean: async () => [{
      _id: 'due-today',
      packageId: { endDate: new Date('2000-01-01T00:00:00.000Z') },
      dueDate: expiry,
      status: 'UNPAID'
    }]
  }));
  t.mock.method(TrainerMonthlyDue, 'countDocuments', async () => 1);

  const res = response();
  await listPersonalTrainerPendingDues({
    tenantId: 'tenant-1',
    owner: { businessId: 'business-1', _id: 'owner-1' },
    query: { includeSummary: 'false' }
  }, res);

  assert.equal(res.body.dues[0].status, 'UNPAID');
  assert.equal(res.body.dues[0].dueDate.toISOString(), expiry.toISOString());
});

test('overdue status is based on the ledger due date even when the plan expiry is in the future', async t => {
  mockPersonalTrainerBusiness(t);
  t.mock.method(TrainerMonthlyDue, 'find', () => ({
    select() { return this; },
    populate() { return this; },
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    lean: async () => [{
      _id: 'overdue-due',
      packageId: { endDate: new Date('2999-01-31T00:00:00.000Z') },
      dueDate: new Date('2000-01-01T00:00:00.000Z'),
      confirmedPaidMinor: 0,
      status: 'UNPAID'
    }]
  }));
  t.mock.method(TrainerMonthlyDue, 'countDocuments', async () => 1);

  const res = response();
  await listPersonalTrainerPendingDues({
    tenantId: 'tenant-1',
    owner: { businessId: 'business-1', _id: 'owner-1' },
    query: { includeSummary: 'false' }
  }, res);

  assert.equal(res.body.dues[0].status, 'OVERDUE');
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
          dueTodayCount: 1,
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
  assert.equal(res.body.summary.dueTodayCount, 1);
  assert.equal(allowDiskUse, true);
  assert.equal(pipeline.filter(stage => stage.$group).length, 2);
  assert.match(JSON.stringify(pipeline), /\$dueDate/);
  assert.equal(pipeline[0].$match.tenantId, 'tenant-1');
  assert.equal(pipeline[0].$match.businessId, 'business-1');
  assert.equal(pipeline.some(stage => stage.$lookup?.from === TrainerPTPackage.collection.name), false);
});
