const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const Member = require('../models/Member');
const Expense = require('../models/Expense');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const Enquiry = require('../models/Enquiry');
const PersonalNote = require('../models/PersonalNote');
const Feedback = require('../models/Feedback');
const {
  getDashboardSummary,
  getDashboardFinancials
} = require('../controllers/personalTrainerController');
const { resolveReportPeriod } = require('../utils/reportPeriods');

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

test('PT dashboard overview returns live tenant-scoped module metrics', async t => {
  const tenantId = 'tenant-id';
  const businessId = 'business-id';
  const trainerId = 'trainer-id';
  let memberPipeline;
  let enquiryFilter;
  let noteFilter;
  let feedbackFilter;

  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({
      businessType: 'Personal Trainer',
      businessName: 'Trainer Studio',
      status: 'Active'
    })
  }));
  t.mock.method(Member, 'aggregate', async pipeline => {
    memberPipeline = pipeline;
    return [{ total: 8, active: 6 }];
  });
  t.mock.method(Enquiry, 'countDocuments', async filter => {
    enquiryFilter = filter;
    return 4;
  });
  t.mock.method(PersonalNote, 'countDocuments', async filter => {
    noteFilter = filter;
    return 9;
  });
  t.mock.method(Feedback, 'countDocuments', async filter => {
    feedbackFilter = filter;
    return 3;
  });

  const response = createResponse();
  await getDashboardSummary({
    tenantId,
    owner: { _id: trainerId, businessId }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.summary, {
    totalMembers: 8,
    activeMembers: 6,
    inactiveMembers: 2
  });
  assert.deepEqual(response.body.moduleOverview, {
    activeEnquiries: 4,
    totalNotes: 9,
    totalFeedback: 3,
    settings: { businessName: 'Trainer Studio', status: 'Active' }
  });
  assert.deepEqual(memberPipeline[0].$match, {
    tenantId,
    businessId,
    deletedAt: null
  });
  assert.deepEqual(enquiryFilter, {
    tenantId,
    businessId,
    deletedAt: null,
    status: { $nin: ['CONVERTED', 'LOST'] }
  });
  assert.deepEqual(noteFilter, { tenantId, businessId, ownerId: trainerId });
  assert.deepEqual(feedbackFilter, { tenantId, businessId, trainerId });
});

test('PT dashboard financials return tenant-scoped current-period expenses and zero when empty', async t => {
  const tenantId = 'tenant-id';
  const businessId = 'business-id';
  let expensePipeline;
  let expenseRows = [{ totalMinor: 1250000 }];

  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({
      businessType: 'Personal Trainer',
      timeZone: 'Asia/Kolkata'
    })
  }));
  t.mock.method(TrainerPTPayment, 'aggregate', async () => []);
  t.mock.method(Expense, 'aggregate', async pipeline => {
    expensePipeline = pipeline;
    return expenseRows;
  });

  const request = {
    tenantId,
    owner: { businessId },
    query: { period: 'month', includePending: 'false' }
  };
  const response = createResponse();
  await getDashboardFinancials(request, response);

  const expectedPeriod = resolveReportPeriod({ period: 'month', timezone: 'Asia/Kolkata' });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.financials.monthlyExpenses, 12500);
  assert.deepEqual(expensePipeline[0].$match, {
    tenantId,
    businessId,
    deletedAt: null,
    archivedAt: null,
    expenseDate: { $gte: expectedPeriod.from, $lt: expectedPeriod.toExclusive }
  });

  expenseRows = [];
  const emptyResponse = createResponse();
  await getDashboardFinancials(request, emptyResponse);
  assert.equal(emptyResponse.body.financials.monthlyExpenses, 0);
});
