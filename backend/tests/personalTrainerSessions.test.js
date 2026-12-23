const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerSession = require('../models/TrainerSession');
const TrainerSessionSchedule = require('../models/TrainerSessionSchedule');
const {
  listSessions,
  createSession,
  updateSession,
  completeSession,
  completeSessionOccurrence,
  updateSessionOccurrence,
  cancelSessionOccurrence,
  listSessionHistory,
  listDueSessionReminders,
  markSessionReminderOpened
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

const member = { _id: memberId, fullName: 'Member One', phone: '555-0100', memberId: 'M-1', gender: 'Female' };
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
  const sessionExistsQueries = [];
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(Member, 'findOne', query => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: query._id || memberId })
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
  t.mock.method(TrainerSession, 'exists', async query => {
    sessionExistsQueries.push(query);
    return options.duplicateSession || null;
  });
  return { scheduleQueries, sessionQueries, scheduleCreates, sessionCreates, sessionExistsQueries };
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

test('accepts minute-level times, identical client slots, and overlapping sessions', async t => {
  const mocks = setupMocks(t);
  const slots = [
    { memberId, startTime: '05:00', endTime: '06:00' },
    { memberId: '507f1f77bcf86cd799439020', startTime: '05:30', endTime: '06:30' },
    { memberId: '507f1f77bcf86cd799439021', startTime: '06:00', endTime: '07:00' },
    { memberId: '507f1f77bcf86cd799439022', startTime: '05:00', endTime: '06:00' },
    { memberId, startTime: '06:15', endTime: '07:45' },
    { memberId, startTime: '07:10', endTime: '08:40' }
  ];

  for (const slot of slots) {
    const res = createResponse();
    await createSession(createRequest(validPayload({
      ...slot,
      repeat: 'none',
      weekdays: []
    })), res);
    assert.equal(res.statusCode, 201);
  }

  assert.equal(mocks.sessionCreates.length, slots.length);
  assert.equal(mocks.sessionCreates[3].startAt.toISOString(), '2026-11-29T23:30:00.000Z');
  assert.equal(mocks.sessionCreates[3].endAt.toISOString(), '2026-11-30T00:30:00.000Z');
  assert.equal(mocks.sessionCreates[4].startAt.toISOString(), '2026-11-30T00:45:00.000Z');
  assert.equal(mocks.sessionCreates[4].endAt.toISOString(), '2026-11-30T02:15:00.000Z');
  assert.equal(mocks.sessionCreates[5].startAt.toISOString(), '2026-11-30T01:40:00.000Z');
  assert.equal(mocks.sessionCreates[5].endAt.toISOString(), '2026-11-30T03:10:00.000Z');
  assert.equal(mocks.sessionExistsQueries.length, slots.length);
  assert.equal(mocks.sessionExistsQueries[0].tenantId, tenantId);
  assert.equal(mocks.sessionExistsQueries[0].businessId, businessId);
  assert.equal(mocks.sessionExistsQueries[0].ownerId, ownerId);
});

test('rejects a repeated active one-off session for the same client and exact time', async t => {
  const mocks = setupMocks(t, { duplicateSession: { _id: 'existing-session' } });
  const res = createResponse();

  await createSession(createRequest(validPayload({
    repeat: 'none',
    weekdays: [],
    startTime: '05:15',
    endTime: '06:15'
  })), res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'SESSION_DUPLICATE');
  assert.equal(mocks.sessionCreates.length, 0);
  assert.equal(mocks.sessionExistsQueries[0].memberId, memberId);
  assert.equal(mocks.sessionExistsQueries[0].status, 'Scheduled');
});

test('rejects overnight sessions with an explicit same-day validation message', async t => {
  const mocks = setupMocks(t);
  const res = createResponse();

  await createSession(createRequest(validPayload({
    repeat: 'none',
    startTime: '23:30',
    endTime: '00:30'
  })), res);

  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /overnight sessions are not supported/i);
  assert.equal(mocks.sessionCreates.length, 0);
});

test('updates a one-off session without rejecting other overlapping sessions', async t => {
  const sessionId = '507f1f77bcf86cd799439023';
  const existingSession = {
    _id: sessionId,
    memberId,
    title: 'Strength Training',
    status: 'Scheduled',
    startAt: new Date('2026-11-30T01:30:00.000Z'),
    endAt: new Date('2026-11-30T02:30:00.000Z'),
    save: async function () { return this; }
  };
  let duplicateQuery;
  t.mock.method(Business, 'findById', () => ({
    select() { return this; },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(TrainerSession, 'findOne', async () => existingSession);
  t.mock.method(TrainerSession, 'exists', async query => {
    duplicateQuery = query;
    return null;
  });
  t.mock.method(TrainerSession, 'findById', () => ({
    populate() { return this; },
    lean: async () => ({ ...existingSession, memberId: member })
  }));

  const res = createResponse();
  await updateSession(createRequest({
    date: '2026-11-30',
    startTime: '05:15',
    endTime: '06:15'
  }, {}, { id: sessionId }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(existingSession.startAt.toISOString(), '2026-11-29T23:45:00.000Z');
  assert.equal(existingSession.endAt.toISOString(), '2026-11-30T00:45:00.000Z');
  assert.equal(duplicateQuery._id.$ne, sessionId);
});

test('completes only the selected client session occurrence', async t => {
  const sessionId = '507f1f77bcf86cd799439024';
  const otherSession = { _id: 'other-client-session', status: 'Scheduled' };
  let updateQuery;
  t.mock.method(Business, 'findById', () => ({
    select() { return this; },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(TrainerSession, 'findOneAndUpdate', async (query, update) => {
    updateQuery = { query, update };
    return { _id: sessionId, status: 'Completed' };
  });

  const res = createResponse();
  await completeSession(createRequest({}, {}, { id: sessionId }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(updateQuery.query._id, sessionId);
  assert.equal(updateQuery.query.status, 'Scheduled');
  assert.equal(updateQuery.query.tenantId, tenantId);
  assert.equal(otherSession.status, 'Scheduled');
});

test('uses client-scoped one-off uniqueness and preserves recurring schedule/date uniqueness', () => {
  const indexes = TrainerSession.schema.indexes();
  const activeClientIndex = indexes.find(([, options]) =>
    options.name === 'trainer_session_active_client_slot_unique'
  );
  const recurringOccurrenceIndex = indexes.find(([key]) =>
    key.scheduleId === 1 && key.occurrenceDate === 1
  );

  assert.ok(activeClientIndex);
  assert.equal(activeClientIndex[1].unique, true);
  assert.deepEqual(activeClientIndex[1].partialFilterExpression, {
    status: 'Scheduled',
    scheduleId: null
  });
  assert.ok(recurringOccurrenceIndex);
  assert.equal(recurringOccurrenceIndex[1].unique, true);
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

test('due reminder polling returns all scheduled clients in the 30-minute window without writing records', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-05T00:30:00.000Z') });
  const clients = [
    { ...member, _id: '507f1f77bcf86cd799439030', fullName: 'Thirty Minutes' },
    { ...member, _id: '507f1f77bcf86cd799439031', fullName: 'Twenty Nine Minutes' },
    { ...member, _id: '507f1f77bcf86cd799439032', fullName: 'Ten Minutes' },
    { ...member, _id: '507f1f77bcf86cd799439033', fullName: 'Five Minutes' },
    { ...member, _id: '507f1f77bcf86cd799439034', fullName: 'Completed' },
    { ...member, _id: '507f1f77bcf86cd799439035', fullName: 'Shared Client One' },
    { ...member, _id: '507f1f77bcf86cd799439036', fullName: 'Shared Client Two' },
    { ...member, _id: '507f1f77bcf86cd799439037', fullName: 'Cancelled' }
  ];
  const scheduledSessions = [
    { _id: 'session-30', memberId: clients[0], startAt: new Date('2026-12-05T01:00:00.000Z'), endAt: new Date('2026-12-05T02:00:00.000Z'), status: 'Scheduled' },
    { _id: 'session-29', memberId: clients[1], startAt: new Date('2026-12-05T00:59:00.000Z'), endAt: new Date('2026-12-05T01:59:00.000Z'), status: 'Scheduled' },
    { _id: 'session-10', memberId: clients[2], startAt: new Date('2026-12-05T00:50:00.000Z'), endAt: new Date('2026-12-05T01:50:00.000Z'), status: 'Scheduled' },
    { _id: 'session-5', memberId: clients[3], startAt: new Date('2026-12-05T00:45:00.000Z'), endAt: new Date('2026-12-05T01:45:00.000Z'), status: 'Scheduled' },
    { _id: 'session-completed', memberId: clients[4], startAt: new Date('2026-12-05T01:00:00.000Z'), endAt: new Date('2026-12-05T02:00:00.000Z'), status: 'Completed' },
    { _id: 'session-shared-one', memberId: clients[5], startAt: new Date('2026-12-05T01:00:00.000Z'), endAt: new Date('2026-12-05T02:00:00.000Z'), status: 'Scheduled' },
    { _id: 'session-shared-two', memberId: clients[6], startAt: new Date('2026-12-05T01:00:00.000Z'), endAt: new Date('2026-12-05T02:00:00.000Z'), status: 'Scheduled' },
    { _id: 'session-cancelled', memberId: clients[7], startAt: new Date('2026-12-05T01:00:00.000Z'), endAt: new Date('2026-12-05T02:00:00.000Z'), status: 'Cancelled' }
  ];
  const dailySchedule = schedule({
    repeat: 'daily',
    weekdays: [],
    startDate: '2026-12-01',
    startTime: '06:30',
    endTime: '07:30'
  });
  const sessionQueries = [];
  t.mock.method(Business, 'findById', () => ({
    select() { return this; },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(TrainerSessionSchedule, 'find', query => ({
    populate() { return this; },
    lean: async () => {
      assert.equal(query.tenantId, tenantId);
      assert.equal(query.businessId, businessId);
      assert.equal(query.ownerId, ownerId);
      return [dailySchedule];
    }
  }));
  t.mock.method(TrainerSession, 'find', query => {
    sessionQueries.push(query);
    const records = query.scheduleId ? [] : scheduledSessions;
    return {
      populate() { return this; },
      sort() { return this; },
      select() { return this; },
      lean: async () => records
    };
  });

  const first = createResponse();
  await listDueSessionReminders(createRequest(), first);
  const second = createResponse();
  await listDueSessionReminders(createRequest(), second);

  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.body.reminders.map(item => item.client.fullName), [
    'Five Minutes',
    'Ten Minutes',
    'Twenty Nine Minutes',
    'Thirty Minutes',
    'Shared Client One',
    'Shared Client Two',
    'Member One'
  ]);
  assert.deepEqual(second.body.reminders.map(item => item._id), first.body.reminders.map(item => item._id));
  assert.equal(first.body.reminders.find(item => item.client.fullName === 'Member One').client.gender, 'Female');
  assert.equal(sessionQueries[0].tenantId, tenantId);
  assert.equal(sessionQueries[0].ownerId, ownerId);
  assert.equal(sessionQueries[0].status, 'Scheduled');
  assert.equal(sessionQueries[0].startAt.$gt.toISOString(), '2026-12-05T00:30:00.000Z');
  assert.equal(sessionQueries[0].startAt.$lte.toISOString(), '2026-12-05T01:00:00.000Z');
});

test('records WhatsApp opened on only the selected in-window recurring occurrence', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-05T00:30:00.000Z') });
  const recurring = schedule({
    memberId,
    repeat: 'daily',
    weekdays: [],
    startDate: '2026-12-01',
    startTime: '06:30',
    endTime: '07:30'
  });
  let savedOccurrence;
  t.mock.method(Business, 'findById', () => ({
    select() { return this; },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(TrainerSessionSchedule, 'findOne', async query => {
    assert.equal(query.tenantId, tenantId);
    assert.equal(query.businessId, businessId);
    assert.equal(query.ownerId, ownerId);
    return recurring;
  });
  t.mock.method(TrainerSession, 'findOne', async () => null);
  t.mock.method(TrainerSession.prototype, 'save', async function () {
    savedOccurrence = this.toObject();
    return this;
  });

  const res = createResponse();
  await markSessionReminderOpened(createRequest({
    scheduleId,
    occurrenceDate: '2026-12-05'
  }), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(savedOccurrence.scheduleId.toString(), scheduleId);
  assert.equal(savedOccurrence.occurrenceDate, '2026-12-05');
  assert.equal(savedOccurrence.status, 'Scheduled');
  assert.equal(savedOccurrence.whatsAppOpenedAt.toISOString(), '2026-12-05T00:30:00.000Z');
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
    $set: { scheduleId: newRule._id, whatsAppOpenedAt: null }
  });
});
