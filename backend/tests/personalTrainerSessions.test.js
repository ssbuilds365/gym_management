const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerSession = require('../models/TrainerSession');
const TrainerSessionSchedule = require('../models/TrainerSessionSchedule');
const { createSession } = require('../controllers/personalTrainerController');

const tenantId = '507f1f77bcf86cd799439011';
const businessId = '507f1f77bcf86cd799439012';
const ownerId = '507f1f77bcf86cd799439013';
const memberId = '507f1f77bcf86cd799439014';
const scheduleId = '507f1f77bcf86cd799439015';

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

const createRequest = body => ({
  tenantId,
  owner: { _id: ownerId, businessId },
  body
});

const setupMocks = (t, { memberFound = true, conflicts = [] } = {}) => {
  const memberQueries = [];
  const overlapQueries = [];
  const inserted = [];
  const schedules = [];

  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(Member, 'findOne', query => {
    memberQueries.push(query);
    return {
      select() {
        return this;
      },
      lean: async () => memberFound ? { _id: memberId } : null
    };
  });
  t.mock.method(TrainerSession, 'find', query => {
    overlapQueries.push(query);
    return {
      select() {
        return this;
      },
      lean: async () => conflicts
    };
  });
  t.mock.method(TrainerSession, 'insertMany', async documents => {
    inserted.push(...documents);
    return documents.map((document, index) => ({ ...document, _id: `session-${index + 1}` }));
  });
  t.mock.method(TrainerSessionSchedule, 'create', async schedule => {
    schedules.push(schedule);
    return { ...schedule, _id: scheduleId };
  });

  return { memberQueries, overlapQueries, inserted, schedules };
};

const validPayload = overrides => ({
  memberId,
  title: 'Strength Training',
  date: '2026-12-01',
  startTime: '10:00',
  endTime: '11:00',
  repeat: 'none',
  endDate: '',
  weekdays: [],
  notes: '',
  ...overrides
});

test('creates a one-time session with authenticated tenant and trainer scope', async t => {
  const mocks = setupMocks(t);
  const res = createResponse();

  await createSession(createRequest(validPayload()), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.sessionsCreated, 1);
  assert.equal(mocks.inserted.length, 1);
  assert.equal(mocks.inserted[0].tenantId, tenantId);
  assert.equal(mocks.inserted[0].businessId, businessId);
  assert.equal(mocks.inserted[0].ownerId, ownerId);
  assert.equal(mocks.inserted[0].memberId, memberId);
  assert.equal(mocks.inserted[0].startAt.toISOString(), '2026-12-01T04:30:00.000Z');
  assert.equal(mocks.overlapQueries.length, 1);
  assert.equal(mocks.schedules.length, 0);
  assert.equal(mocks.memberQueries[0].tenantId, tenantId);
  assert.equal(mocks.memberQueries[0].businessId, businessId);
});

test('creates all daily and weekly occurrences in a single overlap query', async t => {
  const dailyMocks = setupMocks(t);
  const dailyResponse = createResponse();
  await createSession(createRequest(validPayload({
    repeat: 'daily',
    endDate: '2026-12-03'
  })), dailyResponse);

  assert.equal(dailyResponse.statusCode, 201);
  assert.equal(dailyResponse.body.sessionsCreated, 3);
  assert.deepEqual(dailyMocks.inserted.map(session => session.startAt.toISOString()), [
    '2026-12-01T04:30:00.000Z',
    '2026-12-02T04:30:00.000Z',
    '2026-12-03T04:30:00.000Z'
  ]);
  assert.equal(dailyMocks.overlapQueries.length, 1);
  assert.equal(dailyMocks.schedules[0].timezone, 'Asia/Kolkata');

  const weeklyMocks = setupMocks(t);
  const weeklyResponse = createResponse();
  await createSession(createRequest(validPayload({
    repeat: 'weekly',
    endDate: '2026-12-15'
  })), weeklyResponse);

  assert.equal(weeklyResponse.statusCode, 201);
  assert.equal(weeklyResponse.body.sessionsCreated, 3);
  assert.equal(weeklyMocks.overlapQueries.length, 1);

  const customMocks = setupMocks(t);
  const customResponse = createResponse();
  await createSession(createRequest(validPayload({
    repeat: 'custom',
    endDate: '2026-12-10',
    weekdays: [2, 2, 4]
  })), customResponse);
  assert.equal(customResponse.statusCode, 201);
  assert.equal(customResponse.body.sessionsCreated, 4);
  assert.deepEqual(customMocks.schedules[0].weekdays, [2, 4]);
});

test('rejects invalid time ranges, earlier recurrence end dates, and clients outside the business', async t => {
  const timeMocks = setupMocks(t);
  const invalidTimeResponse = createResponse();
  await createSession(createRequest(validPayload({ endTime: '09:00' })), invalidTimeResponse);
  assert.equal(invalidTimeResponse.statusCode, 400);
  assert.equal(timeMocks.inserted.length, 0);

  const invalidDateMocks = setupMocks(t);
  const invalidDateResponse = createResponse();
  await createSession(createRequest(validPayload({ date: '2026-02-31' })), invalidDateResponse);
  assert.equal(invalidDateResponse.statusCode, 400);
  assert.equal(invalidDateMocks.inserted.length, 0);

  const dateMocks = setupMocks(t);
  const invalidEndDateResponse = createResponse();
  await createSession(createRequest(validPayload({
    repeat: 'daily',
    endDate: '2026-11-30'
  })), invalidEndDateResponse);
  assert.equal(invalidEndDateResponse.statusCode, 400);
  assert.equal(dateMocks.inserted.length, 0);

  const ownershipMocks = setupMocks(t, { memberFound: false });
  const wrongClientResponse = createResponse();
  await createSession(createRequest(validPayload()), wrongClientResponse);
  assert.equal(wrongClientResponse.statusCode, 404);
  assert.equal(ownershipMocks.overlapQueries.length, 0);
  assert.equal(ownershipMocks.inserted.length, 0);
});

test('rejects overlapping occurrences without creating a recurrence schedule', async t => {
  const mocks = setupMocks(t, {
    conflicts: [{
      startAt: new Date('2026-12-02T04:45:00.000Z'),
      endAt: new Date('2026-12-02T05:30:00.000Z')
    }]
  });
  const res = createResponse();

  await createSession(createRequest(validPayload({
    repeat: 'daily',
    endDate: '2026-12-03'
  })), res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'SESSION_OVERLAP');
  assert.match(res.body.message, /2026-12-02/);
  assert.equal(mocks.schedules.length, 0);
  assert.equal(mocks.inserted.length, 0);
});
