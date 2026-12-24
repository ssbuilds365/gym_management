const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const { getDashboardExpiringPlans } = require('../controllers/personalTrainerController');
const { getLocalDateParts, localDateTimeToUtc } = require('../utils/dashboardPeriods');

const tenantId = '507f1f77bcf86cd799439011';
const businessId = '507f1f77bcf86cd799439012';

const createResponse = () => ({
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

const createRequest = (query = {}) => ({
  tenantId,
  owner: {
    _id: '507f1f77bcf86cd799439013',
    businessId,
    name: 'Trainer'
  },
  query: { viewAll: 'true', page: '1', limit: '10', ...query }
});

const setupMocks = (t, aggregateImplementation) => {
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({
      businessType: 'Personal Trainer',
      timeZone: 'Asia/Kolkata',
      businessName: 'Trainer Studio'
    })
  }));
  t.mock.method(TrainerPTPackage, 'aggregate', aggregateImplementation);
};

test('PT expiry page returns scoped, paginated package data with partial payment totals', async t => {
  const memberId = '507f1f77bcf86cd799439014';
  const packageId = '507f1f77bcf86cd799439015';
  const localToday = getLocalDateParts(new Date(), 'Asia/Kolkata');
  const expiryDate = localDateTimeToUtc({
    year: localToday.year,
    month: localToday.month,
    day: localToday.day
  }, 'Asia/Kolkata');
  const pipelines = [];
  setupMocks(t, async pipeline => {
    pipelines.push(pipeline);
    if (pipeline.some(stage => stage.$facet)) {
      return [{
        data: [{
          _id: packageId,
          member: {
            _id: memberId,
            fullName: 'Test Member',
            phone: '9876543210',
            gender: 'Female',
            legacyMemberId: 'PT-001'
          },
          packageName: 'Quarterly Training',
          endDate: expiryDate,
          totalFeeMinor: 50000,
          paidMinor: 20000,
          status: 'Active'
        }],
        metadata: [{ total: 1 }]
      }];
    }
    return [{
      totalTrainingPlans: 1,
      expiringInNext5Days: 1,
      expiringToday: 1,
      alreadyExpired: 0
    }];
  });
  const res = createResponse();

  await getDashboardExpiringPlans(createRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.timeZone, 'Asia/Kolkata');
  assert.equal(res.body.expiringPlans.length, 1);
  assert.equal(res.body.expiringPlans[0].packageId, packageId);
  assert.equal(res.body.expiringPlans[0].member.fullName, 'Test Member');
  assert.equal(res.body.expiringPlans[0].member.phone, '9876543210');
  assert.equal(res.body.expiringPlans[0].member.gender, 'Female');
  assert.equal(res.body.expiringPlans[0].remainingDays, 0);
  assert.equal(res.body.expiringPlans[0].agreedFee, 500);
  assert.equal(res.body.expiringPlans[0].paidAmount, 200);
  assert.equal(res.body.expiringPlans[0].pendingAmount, 300);
  assert.equal(res.body.expiringPlans[0].paymentStatus, 'Partially Paid');
  assert.equal(res.body.summary.totalTrainingPlans, 1);
  assert.equal(res.body.summary.expiringInNext5Days, 1);
  assert.equal(res.body.pagination.total, 1);
  assert.equal(pipelines.length, 2);

  const pagePipeline = pipelines.find(pipeline => pipeline.some(stage => stage.$facet));
  assert.equal(pagePipeline[0].$match.tenantId, tenantId);
  assert.equal(pagePipeline[0].$match.businessId, businessId);
  assert.deepEqual(pagePipeline[0].$match.endDate, { $type: 'date' });
  assert.ok(pagePipeline.some(stage => stage.$project?.totalFeeMinor === 1));
  const memberLookup = pagePipeline.find(stage => stage.$lookup?.from === Member.collection.name);
  assert.equal(memberLookup.$lookup.pipeline[0].$match.tenantId, tenantId);
  assert.equal(memberLookup.$lookup.pipeline[0].$match.businessId, businessId);
  assert.equal(memberLookup.$lookup.pipeline[1].$project.phone, 1);
  assert.equal(memberLookup.$lookup.pipeline[1].$project.gender, 1);

  const summaryPipeline = pipelines.find(pipeline => !pipeline.some(stage => stage.$facet));
  assert.equal(summaryPipeline[0].$match.tenantId, tenantId);
  assert.equal(summaryPipeline[0].$match.businessId, businessId);
  assert.deepEqual(summaryPipeline[0].$match.endDate, { $type: 'date' });
});

test('PT expiry date filtering stays tenant-scoped and does not include cancelled or missing-date plans', async t => {
  const queries = [];
  setupMocks(t, async pipeline => {
    queries.push(pipeline);
    return pipeline.some(stage => stage.$facet)
      ? [{ data: [], metadata: [] }]
      : [{}];
  });
  const res = createResponse();

  const localToday = getLocalDateParts(new Date(), 'Asia/Kolkata');
  const expiry = `${localToday.year}-${String(localToday.month).padStart(2, '0')}-${String(localToday.day).padStart(2, '0')}`;
  await getDashboardExpiringPlans(createRequest({
    expiry,
    status: 'Active',
    search: 'client.*'
  }), res);

  const pagePipeline = queries.find(pipeline => pipeline.some(stage => stage.$facet));
  const match = pagePipeline[0].$match;
  assert.equal(match.tenantId, tenantId);
  assert.equal(match.businessId, businessId);
  assert.equal(match.status, 'Active');
  assert.ok(match.endDate.$gte instanceof Date);
  assert.ok(match.endDate.$lt instanceof Date);
  const memberSearch = pagePipeline.find(stage => stage.$match?.$or);
  assert.ok(memberSearch.$match.$or.some(condition => condition['member.phone']));
  assert.ok(memberSearch.$match.$or.some(condition => condition.packageName));
  assert.equal(memberSearch.$match.$or[0]['member.fullName'].$regex, 'client\\.\\*');
  assert.equal(res.body.expiringPlans.length, 0);
});
