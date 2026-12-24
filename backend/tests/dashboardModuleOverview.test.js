const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const Member = require('../models/Member');
const Attendance = require('../models/Attendance');
const MemberMembership = require('../models/MemberMembership');
const Payment = require('../models/Payment');
const MembershipPlan = require('../models/MembershipPlan');
const Expense = require('../models/Expense');
const Enquiry = require('../models/Enquiry');
const PersonalNote = require('../models/PersonalNote');
const Feedback = require('../models/Feedback');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerStaff = require('../models/TrainerStaff');
const { getDashboardStats } = require('../controllers/dashboardController');

const createResponse = () => ({
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

test('Owner dashboard overview returns live tenant-scoped module metrics', async t => {
  const tenantId = 'tenant-id';
  const businessId = 'business-id';
  const ownerId = 'owner-id';
  let membershipPlanFilter;
  let expensePipeline;
  let enquiryFilter;
  let noteFilter;
  let feedbackFilter;
  let membershipAggregateCount = 0;
  let expenseRows = [{ totalMinor: 12500, count: 2 }];

  t.mock.method(Business, 'findOne', () => ({
    select() {
      return this;
    },
    lean: async () => ({ timeZone: 'Asia/Kolkata', businessName: 'Test Gym', status: 'Active' })
  }));
  t.mock.method(Member, 'countDocuments', async filter => filter.status === 'Active' ? 6 : 8);
  t.mock.method(Member, 'find', () => ({
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    select() {
      return this;
    },
    lean: async () => []
  }));
  t.mock.method(Attendance, 'countDocuments', async () => 5);
  t.mock.method(MemberMembership, 'aggregate', async () => {
    membershipAggregateCount += 1;
    return membershipAggregateCount === 1
      ? [{ totalCollected: 1000 }]
      : [{ totalPending: 200 }];
  });
  t.mock.method(Payment, 'aggregate', async () => []);
  t.mock.method(TrainerPTPackage, 'find', () => ({
    populate() {
      return this;
    },
    sort() {
      return this;
    },
    lean: async () => []
  }));
  t.mock.method(MembershipPlan, 'countDocuments', async filter => {
    membershipPlanFilter = filter;
    return 3;
  });
  t.mock.method(Expense, 'aggregate', async pipeline => {
    expensePipeline = pipeline;
    return expenseRows;
  });
  t.mock.method(Enquiry, 'countDocuments', async filter => {
    enquiryFilter = filter;
    return 4;
  });
  t.mock.method(PersonalNote, 'countDocuments', async filter => {
    noteFilter = filter;
    return 7;
  });
  t.mock.method(Feedback, 'countDocuments', async filter => {
    feedbackFilter = filter;
    return 6;
  });
  t.mock.method(TrainerStaff, 'aggregate', async () => [
    { _id: 'Trainer', count: 2 },
    { _id: 'Staff', count: 3 }
  ]);

  const response = createResponse();
  await getDashboardStats({
    tenantId,
    owner: { _id: ownerId, businessId }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.moduleOverview, {
    membershipPlans: { activeCount: 3 },
    attendance: { todayCount: 5 },
    expenses: { monthTotal: 125, monthCount: 2 },
    enquiries: { activeCount: 4 },
    notes: { totalCount: 7 },
    feedback: { totalCount: 6 },
    trainers: { activeCount: 2 },
    staff: { activeCount: 3 },
    reports: { monthlyRevenue: 0, monthPaymentCount: 0 },
    settings: { businessName: 'Test Gym', status: 'Active' },
    collectPayment: { todayCollection: 0, todayPaymentCount: 0 }
  });
  assert.deepEqual(membershipPlanFilter, {
    tenantId,
    businessId,
    deletedAt: null,
    status: 'Active'
  });
  assert.deepEqual(expensePipeline[0].$match, {
    tenantId,
    businessId,
    deletedAt: null,
    archivedAt: null,
    expenseDate: expensePipeline[0].$match.expenseDate
  });
  assert.deepEqual(enquiryFilter, {
    tenantId,
    businessId,
    deletedAt: null,
    status: { $nin: ['CONVERTED', 'LOST'] }
  });
  assert.deepEqual(noteFilter, { tenantId, businessId, ownerId });
  assert.deepEqual(feedbackFilter, { tenantId, businessId });

  expenseRows = [];
  const emptyResponse = createResponse();
  await getDashboardStats({
    tenantId,
    owner: { _id: ownerId, businessId }
  }, emptyResponse);
  assert.deepEqual(emptyResponse.body.moduleOverview.expenses, {
    monthTotal: 0,
    monthCount: 0
  });
});
