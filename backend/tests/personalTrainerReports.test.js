const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const Attendance = require('../models/Attendance');
const Expense = require('../models/Expense');
const trainerController = require('../controllers/personalTrainerController');
const {
  getPTReportOverview,
  getPTReportDetails
} = require('../controllers/personalTrainerReportController');

const tenantId = '507f1f77bcf86cd799439011';
const businessId = '507f1f77bcf86cd799439012';
const trainerId = '507f1f77bcf86cd799439013';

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

const request = (query = { period: 'month' }) => ({
  tenantId,
  owner: { _id: trainerId, businessId, name: 'Trainer One' },
  query
});

const setupBusiness = t => t.mock.method(Business, 'findById', () => ({
  select() {
    return this;
  },
  lean: async () => ({ businessType: 'Personal Trainer', businessName: 'Trainer Studio' })
}));

test('PT report overview returns calculated data, zero-safe fields, and tenant-scoped aggregations', async t => {
  setupBusiness(t);
  const pipelineCalls = [];
  t.mock.method(Member, 'aggregate', async pipeline => {
    pipelineCalls.push(pipeline);
    return [{ totalMembers: 3, activeMembers: 2, newMembers: 1 }];
  });
  t.mock.method(TrainerPTPackage, 'aggregate', async pipeline => {
    pipelineCalls.push(pipeline);
    return [{ retentionCohort: 2, retainedMembers: 1, expiringPlans: 3, expiredPlans: 4 }];
  });
  t.mock.method(TrainerPTPackage, 'countDocuments', async filter => {
    pipelineCalls.push([{ $match: filter }]);
    return 4;
  });
  t.mock.method(TrainerMonthlyDue, 'aggregate', async pipeline => {
    pipelineCalls.push(pipeline);
    return [{ pendingMinor: 12500, pendingPaymentMembers: 2 }];
  });
  t.mock.method(TrainerPTPayment, 'aggregate', async pipeline => {
    pipelineCalls.push(pipeline);
    if (pipeline.some(stage => stage.$unwind === '$refunds')) return [{ refundMinor: 2500 }];
    if (pipeline.some(stage => stage.$group?.totalRevenueMinor)) {
      return [{ totalRevenueMinor: 50000, successfulTransactions: 4 }];
    }
    if (pipeline.some(stage => stage.$group?.todayMinor)) {
      return [{ todayMinor: 1000, weeklyMinor: 4000, monthlyMinor: 9000 }];
    }
    if (pipeline.some(stage => stage.$group?._id?.$dateToString)) {
      return [{ _id: '2026-12-01', amountMinor: 50000 }];
    }
    return [];
  });
  t.mock.method(Expense, 'aggregate', async pipeline => {
    pipelineCalls.push(pipeline);
    return [{ summary: [{ totalMinor: 12000 }], categories: [{ _id: 'Rent', amountMinor: 12000 }] }];
  });
  t.mock.method(Attendance, 'aggregate', async pipeline => {
    pipelineCalls.push(pipeline);
    return [{ _id: '2026-12-01', totalAttendance: 4, presentDays: 3, absentDays: 1 }];
  });
  t.mock.method(trainerController, 'getTrainerSessionsForRange', async () => [
    { status: 'Completed', startAt: '2026-12-01T05:00:00.000Z' },
    { status: 'Scheduled', startAt: '2099-12-01T05:00:00.000Z' },
    { status: 'Cancelled', startAt: '2026-12-01T06:00:00.000Z' }
  ]);
  const res = response();

  await getPTReportOverview(request(), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.business.businessName, 'Trainer Studio');
  assert.equal(res.body.trainer.name, 'Trainer One');
  assert.match(res.body.period.from, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(res.body.period.to, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(res.body.period.timezone, 'Asia/Kolkata');
  assert.equal(res.body.summary.totalRevenue, 500);
  assert.equal(res.body.summary.netCollection, 475);
  assert.equal(res.body.summary.pendingFees, 125);
  assert.equal(res.body.summary.totalExpenses, 120);
  assert.equal(res.body.summary.netProfit, 355);
  assert.equal(res.body.summary.totalMembers, 3);
  assert.equal(res.body.summary.inactiveMembers, 1);
  assert.equal(res.body.summary.attendancePercentage, 75);
  assert.equal(res.body.summary.totalSessions, 3);
  assert.equal(res.body.summary.completedSessions, 1);
  assert.equal(res.body.summary.pendingSessions, 1);
  assert.equal(res.body.summary.cancelledSessions, 1);
  assert.equal(res.body.summary.upcomingSessions, 1);
  assert.ok(pipelineCalls.every(pipeline => {
    const match = pipeline.find(stage => stage.$match)?.$match;
    return match?.tenantId === tenantId && match?.businessId === businessId;
  }));
});

test('empty PT report data produces numeric zeroes and an explicit valid date range', async t => {
  setupBusiness(t);
  t.mock.method(Member, 'aggregate', async () => []);
  t.mock.method(TrainerPTPackage, 'aggregate', async () => []);
  t.mock.method(TrainerPTPackage, 'countDocuments', async () => 0);
  t.mock.method(TrainerMonthlyDue, 'aggregate', async () => []);
  t.mock.method(TrainerPTPayment, 'aggregate', async () => []);
  t.mock.method(Expense, 'aggregate', async () => [{ summary: [], categories: [] }]);
  t.mock.method(Attendance, 'aggregate', async () => []);
  t.mock.method(trainerController, 'getTrainerSessionsForRange', async () => []);
  const res = response();

  await getPTReportOverview(request(), res);

  assert.equal(res.statusCode, 200);
  for (const [key, value] of Object.entries(res.body.summary)) {
    if (key !== 'retentionRate') assert.equal(typeof value, 'number', `${key} should be numeric`);
    assert.notEqual(value, undefined, `${key} should never be undefined`);
  }
  assert.equal(res.body.summary.totalRevenue, 0);
  assert.equal(res.body.summary.netCollection, 0);
  assert.equal(res.body.summary.pendingFees, 0);
  assert.equal(res.body.summary.activeMembers, 0);
  assert.deepEqual(res.body.charts.dailyCollections, []);
});

test('PT report rejects reversed custom dates before running any report queries', async t => {
  setupBusiness(t);
  const aggregate = t.mock.method(Member, 'aggregate', async () => {
    throw new Error('Invalid period must not query report data');
  });
  const res = response();

  await getPTReportOverview(request({ period: 'custom', from: '2026-12-02', to: '2026-12-01' }), res);

  assert.equal(res.statusCode, 400);
  assert.equal(aggregate.mock.calls.length, 0);
  assert.equal(res.body.success, false);
});

test('PT report details rejects unsupported report types', async t => {
  setupBusiness(t);
  const res = response();

  await getPTReportDetails(request({ period: 'month', type: 'gym-payments' }), res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
});

test('PT report details are paginated and scoped to the authenticated tenant and business', async t => {
  setupBusiness(t);
  let findFilter;
  let countFilter;
  t.mock.method(Member, 'find', filter => {
    findFilter = filter;
    return {
      select() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => [{
        fullName: 'Client One',
        phone: '9876543210',
        legacyMemberId: 'PT-001',
        status: 'Active',
        joiningDate: new Date('2026-12-01T00:00:00.000Z')
      }]
    };
  });
  t.mock.method(Member, 'countDocuments', async filter => {
    countFilter = filter;
    return 1;
  });
  const res = response();

  await getPTReportDetails(request({
    period: 'custom',
    from: '2026-12-01',
    to: '2026-12-31',
    type: 'pt-clients',
    page: '1',
    limit: '25',
    search: 'Client'
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.records[0].clientName, 'Client One');
  assert.equal(res.body.total, 1);
  assert.equal(findFilter.tenantId, tenantId);
  assert.equal(findFilter.businessId, businessId);
  assert.equal(countFilter.tenantId, tenantId);
  assert.equal(countFilter.businessId, businessId);
  assert.equal(res.body.period.from, '2026-12-01');
  assert.equal(res.body.period.to, '2026-12-31');
});
