const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerSession = require('../models/TrainerSession');
const TrainerSessionSchedule = require('../models/TrainerSessionSchedule');
const {
  listSessions,
  createSession,
  completeSessionOccurrence,
  updateSessionOccurrence,
  cancelSessionOccurrence,
  listSessionHistory
} = require('../controllers/personalTrainerController');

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

const createRequest = (body = {}, query = {}, params = {}) => ({
  tenantId,
  owner: { _id: ownerId, businessId },
  body,
  query,
  params
});

const member = { _id: memberId, fullName: 'Member One', phone: '555-0100', memberId: 'M-1' };
const schedule = overrides => ({
  _id: scheduleId,
  tenantId,
  businessId,
  ownerId,
  memberId: member,
  title: 'Strength Training',
  startDate: '2026-11-30',
  endDate: '',
  startTime: '07:00',
  endTime: '08:00',
  repeat: 'weekly',
  weekdays: [1],
  timezone: 'Asia/Kolkata',
  notes: '',
  status: 'Active',
  ...overrides
});

const setupMocks = (t, options = {}) => {
  const scheduleQueries = [];
  const sessionQueries = [];
  const scheduleCreates = [];
  const sessionCreates = [];
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(Member, 'findOne', () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: memberId })
  }));
  t.mock.method(TrainerSessionSchedule, 'find', query => {
    scheduleQueries.push(query);
    return {
      populate() {
        return this;
      },
      lean: async () => options.schedules || []
    };
  });
  t.mock.method(TrainerSessionSchedule, 'create', async document => {
    scheduleCreates.push(document);
    return { ...document, _id: scheduleId };
  });
  t.mock.method(TrainerSession, 'find', query => {
    sessionQueries.push(query);
    const sessions = typeof options.sessions === 'function'
      ? options.sessions(query)
      : options.sessions || [];
    return {
      populate() {
        return this;
      },
      sort() {
        return this;
      },
      lean: async () => sessions
    };
  });
  t.mock.method(TrainerSession, 'create', async document => {
    sessionCreates.push(document);
    return { ...document, _id: '507f1f77bcf86cd799439016' };
  });
  return { scheduleQueries, sessionQueries, scheduleCreates, sessionCreates };
};

const validPayload = overrides => ({
  memberId,
  title: 'Strength Training',
  date: '2026-11-30',
  startTime: '07:00',
  endTime: '08:00',
  repeat: 'weekly',
  endDate: '',
  weekdays: [1],
  notes: '',
  ...overrides
});

test('stores a recurring weekly rule once and creates no per-date session documents', async t => {
  const mocks = setupMocks(t);
  const res = createResponse();

  await createSession(createRequest(validPayload()), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.sessionsCreated, 1);
  assert.equal(mocks.scheduleCreates.length, 1);
  assert.equal(mocks.scheduleCreates[0].tenantId, tenantId);
  assert.equal(mocks.scheduleCreates[0].businessId, businessId);
  assert.equal(mocks.scheduleCreates[0].ownerId, ownerId);
  assert.deepEqual(mocks.scheduleCreates[0].weekdays, [1]);
  assert.equal(mocks.sessionCreates.length, 0);
});

test('daily and weekly rules render only matching selected dates and return all same-day clients sorted by time', async t => {
  const mondaySchedules = Array.from({ length: 5 }, (_, index) => schedule({
    _id: `507f1f77bcf86cd79943901${index}`,
    memberId: { ...member, _id: `507f1f77bcf86cd79943902${index}`, fullName: `Client ${index + 1}` },
    startTime: `${String(7 + index).padStart(2, '0')}:00`,
    endTime: `${String(8 + index).padStart(2, '0')}:00`
  }));
  const mocks = setupMocks(t, { schedules: mondaySchedules });
  const mondayResponse = createResponse();
  await listSessions(createRequest({}, { date: '2026-11-30', status: 'Scheduled' }), mondayResponse);

  assert.equal(mondayResponse.statusCode, 200);
  assert.equal(mondayResponse.body.sessions.length, 5);
  assert.deepEqual(mondayResponse.body.sessions.map(item => item.client.fullName), [
    'Client 1', 'Client 2', 'Client 3', 'Client 4', 'Client 5'
  ]);
  assert.equal(mocks.scheduleQueries[0].tenantId, tenantId);
  assert.equal(mocks.scheduleQueries[0].ownerId, ownerId);

  const tuesdayResponse = createResponse();
  await listSessions(createRequest({}, { date: '2026-12-01', status: 'Scheduled' }), tuesdayResponse);
  assert.equal(tuesdayResponse.body.sessions.length, 0);

  const dailyMocks = setupMocks(t, { schedules: [schedule({ repeat: 'daily', weekdays: [] })] });
  const dailyResponse = createResponse();
  await listSessions(createRequest({}, { date: '2026-12-01', status: 'Scheduled' }), dailyResponse);
  assert.equal(dailyResponse.body.sessions.length, 1);
  assert.equal(dailyMocks.scheduleQueries[0].ownerId, ownerId);
});

test('a persisted occurrence exception suppresses only its matching recurring date', async t => {
  const exception = {
    _id: '507f1f77bcf86cd799439018',
    scheduleId,
    occurrenceDate: '2026-11-30',
    tenantId,
    businessId,
    ownerId,
    memberId: member,
    title: 'Moved Session',
    startAt: new Date('2026-12-01T01:30:00.000Z'),
    endAt: new Date('2026-12-01T02:30:00.000Z'),
    status: 'Scheduled',
    rescheduled: true
  };
  const mocks = setupMocks(t, {
    schedules: [schedule({ weekdays: [1, 3] })],
    sessions: query => query.occurrenceDate
      ? query.occurrenceDate.$gte <= exception.occurrenceDate && query.occurrenceDate.$lte >= exception.occurrenceDate
        ? [exception]
        : []
      : query.startAt.$gte <= exception.startAt && exception.startAt < query.startAt.$lt
        ? [exception]
        : []
  });
  const mondayResponse = createResponse();
  await listSessions(createRequest({}, { date: '2026-11-30', status: 'Scheduled' }), mondayResponse);
  assert.equal(mondayResponse.body.sessions.length, 0);

  const tuesdayResponse = createResponse();
  await listSessions(createRequest({}, { date: '2026-12-01', status: 'Scheduled' }), tuesdayResponse);
  assert.equal(tuesdayResponse.body.sessions.length, 1);
  assert.equal(tuesdayResponse.body.sessions[0].title, 'Moved Session');
  assert.equal(tuesdayResponse.body.sessions[0].rescheduled, true);
  assert.equal(mocks.sessionQueries.length, 4);

  const wednesdayResponse = createResponse();
  await listSessions(createRequest({}, { date: '2026-12-02', status: 'Scheduled' }), wednesdayResponse);
  assert.equal(wednesdayResponse.body.sessions.length, 1);
  assert.equal(wednesdayResponse.body.sessions[0].occurrenceDate, '2026-12-02');
});

test('completing an occurrence persists its own status without changing its recurring rule', async t => {
  const recurring = schedule({ weekdays: [1, 3] });
  let completedException;
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(TrainerSessionSchedule, 'findOne', async query => {
    assert.equal(query.tenantId, tenantId);
    assert.equal(query.ownerId, ownerId);
    return recurring;
  });
  t.mock.method(TrainerSession, 'findOne', async () => null);
  t.mock.method(TrainerSession.prototype, 'save', async function () {
    completedException = {
      ...this.toObject(),
      memberId: member
    };
    return this;
  });
  t.mock.method(TrainerSessionSchedule, 'find', () => ({
    populate() {
      return this;
    },
    lean: async () => [recurring]
  }));
  t.mock.method(TrainerSession, 'find', query => {
    const rows = query.occurrenceDate
      ? query.occurrenceDate.$gte <= completedException.occurrenceDate
        && query.occurrenceDate.$lte >= completedException.occurrenceDate
        ? [completedException]
        : []
      : completedException.startAt >= query.startAt.$gte
        && completedException.startAt < query.startAt.$lt
        ? [completedException]
        : [];
    return {
      populate() {
        return this;
      },
      sort() {
        return this;
      },
      lean: async () => rows
    };
  });

  const res = createResponse();
  await completeSessionOccurrence(createRequest({}, {}, {
    scheduleId,
    date: '2026-11-30'
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.session.status, 'Completed');
  assert.equal(res.body.session.occurrenceDate, '2026-11-30');
  assert.ok(res.body.session.completedAt instanceof Date);
  assert.equal(recurring.status, 'Active');

  const monday = createResponse();
  await listSessions(createRequest({}, { date: '2026-11-30', status: 'Scheduled' }), monday);
  assert.equal(monday.body.sessions.length, 0);

  const history = createResponse();
  await listSessionHistory(createRequest({}, {
    from: '2026-11-30',
    to: '2026-11-30',
    status: 'Completed'
  }), history);
  assert.equal(history.body.sessions.length, 1);
  assert.equal(history.body.sessions[0].status, 'Completed');

  const wednesday = createResponse();
  await listSessions(createRequest({}, { date: '2026-12-02', status: 'Scheduled' }), wednesday);
  assert.equal(wednesday.body.sessions.length, 1);
});

test('cancelling one recurring occurrence persists Cancelled and keeps the remaining rule active', async t => {
  const recurring = schedule({ weekdays: [1, 3] });
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(TrainerSessionSchedule, 'findOne', async query => {
    assert.equal(query.tenantId, tenantId);
    assert.equal(query.ownerId, ownerId);
    return recurring;
  });
  t.mock.method(TrainerSession, 'findOne', async () => null);
  t.mock.method(TrainerSession.prototype, 'save', async function () {
    return this;
  });

  const res = createResponse();
  await cancelSessionOccurrence(createRequest({}, {}, {
    scheduleId,
    date: '2026-11-30'
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.session.status, 'Cancelled');
  assert.equal(res.body.session.occurrenceDate, '2026-11-30');
  assert.equal(recurring.status, 'Active');
});

test('editing an entire recurring schedule starts a new future rule and leaves completed occurrences untouched', async t => {
  const recurring = schedule({
    save: async function () {
      return this;
    }
  });
  let newRule;
  let pendingExceptionsUpdate;
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(Member, 'findOne', () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: memberId })
  }));
  t.mock.method(TrainerSessionSchedule, 'findOne', async query => {
    assert.equal(query.tenantId, tenantId);
    assert.equal(query.ownerId, ownerId);
    return recurring;
  });
  t.mock.method(TrainerSessionSchedule, 'create', async document => {
    newRule = { ...document, _id: '507f1f77bcf86cd799439019' };
    return newRule;
  });
  t.mock.method(TrainerSession, 'findOne', async () => null);
  t.mock.method(TrainerSession, 'updateMany', async (query, update) => {
    pendingExceptionsUpdate = { query, update };
  });

  const res = createResponse();
  await updateSessionOccurrence(createRequest({
    memberId,
    title: 'Updated Strength',
    date: '2026-11-30',
    startTime: '08:00',
    endTime: '09:00',
    repeat: 'weekly',
    weekdays: [2],
    endDate: '',
    notes: 'Future plan',
    scope: 'future'
  }, {}, { scheduleId, date: '2026-11-30' }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(recurring.status, 'Deleted');
  assert.equal(newRule.startDate, '2026-11-30');
  assert.equal(newRule.startTime, '08:00');
  assert.deepEqual(newRule.weekdays, [2]);
  assert.equal(pendingExceptionsUpdate.query.status, 'Scheduled');
  assert.equal(pendingExceptionsUpdate.query.ownerId, ownerId);
  assert.deepEqual(pendingExceptionsUpdate.update, {
    $set: { scheduleId: newRule._id }
  });
});
