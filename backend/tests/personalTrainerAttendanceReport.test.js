const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerAssignment = require('../models/TrainerAssignment');
const Attendance = require('../models/Attendance');
const {
  getPTMemberAttendanceReport,
  getPTBirthdays
} = require('../controllers/personalTrainerController');

const tenantId = '507f1f77bcf86cd799439011';
const businessId = '507f1f77bcf86cd799439012';
const memberId = '507f1f77bcf86cd799439013';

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

const setupReportMocks = (t, records) => {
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
  t.mock.method(Member, 'findOne', () => ({
    select() {
      return this;
    },
    lean: async () => ({
      _id: memberId,
      fullName: 'Test Member',
      phone: '9876543210',
      gender: 'Female',
      legacyMemberId: 'PT-001',
      joiningDate: new Date('2020-01-01T00:00:00.000Z'),
      status: 'Active'
    })
  }));
  t.mock.method(TrainerPTPackage, 'exists', async () => true);
  t.mock.method(TrainerAssignment, 'exists', async () => false);
  let attendanceFilter;
  t.mock.method(Attendance, 'find', filter => {
    attendanceFilter = filter;
    return {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      lean: async () => records
    };
  });
  return () => attendanceFilter;
};

const request = () => ({
  tenantId,
  owner: { _id: '507f1f77bcf86cd799439014', businessId, name: 'Trainer' },
  query: { memberId, month: '1', year: '2020' }
});

test('PT attendance report returns one actual day per date and scopes the indexed month query', async t => {
  const firstCheckIn = new Date('2020-01-03T03:30:00.000Z');
  const getFilter = setupReportMocks(t, [
    {
      attendanceDate: new Date('2020-01-03T00:00:00.000Z'),
      checkIn: firstCheckIn,
      checkOut: null,
      durationMinutes: null,
      status: 'Present',
      attendanceType: 'Manual'
    },
    {
      attendanceDate: new Date('2020-01-03T00:00:00.000Z'),
      checkIn: new Date('2020-01-03T04:30:00.000Z'),
      checkOut: new Date('2020-01-03T05:30:00.000Z'),
      durationMinutes: 60,
      status: 'Present',
      attendanceType: 'Manual'
    },
    {
      attendanceDate: new Date('2020-01-05T00:00:00.000Z'),
      checkIn: new Date('2020-01-05T03:30:00.000Z'),
      checkOut: new Date('2020-01-05T04:30:00.000Z'),
      durationMinutes: 60,
      status: 'Absent',
      attendanceType: 'Manual'
    },
    {
      attendanceDate: new Date('2020-01-04T00:00:00.000Z'),
      checkIn: new Date('2020-01-04T03:30:00.000Z'),
      checkOut: new Date('2020-01-04T04:00:00.000Z'),
      durationMinutes: 30,
      status: 'Late',
      attendanceType: 'Manual'
    }
  ]);
  const res = response();

  await getPTMemberAttendanceReport(request(), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.timeZone, 'Asia/Kolkata');
  assert.equal(res.body.person.gender, 'Female');
  assert.equal(res.body.daily.length, 3);
  assert.deepEqual(res.body.daily.map(row => row.date), ['2020-01-03', '2020-01-04', '2020-01-05']);
  assert.equal(res.body.daily[0].status, 'Present');
  assert.equal(res.body.daily[0].checkOut, null);
  assert.equal(res.body.daily[0].workingMinutes, 0);
  assert.equal(res.body.daily[1].status, 'Late');
  assert.equal(res.body.daily[2].status, 'Absent');
  assert.equal(res.body.summary.presentDays, 2);
  assert.equal(res.body.summary.absentDays, 1);
  assert.equal(res.body.summary.totalAttendanceRecords, 3);
  assert.equal(res.body.summary.attendancePercentage, 66.67);
  assert.deepEqual(getFilter().memberId, memberId);
  assert.equal(getFilter().tenantId, tenantId);
  assert.equal(getFilter().businessId, businessId);
  assert.ok(getFilter().$or[0].attendanceDate.$gte instanceof Date);
  assert.ok(getFilter().$or[0].attendanceDate.$lt instanceof Date);
});

test('PT attendance report returns no fabricated days for an empty month', async t => {
  setupReportMocks(t, []);
  const res = response();

  await getPTMemberAttendanceReport(request(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.daily, []);
  assert.equal(res.body.summary.presentDays, 0);
  assert.equal(res.body.summary.absentDays, 0);
  assert.equal(res.body.summary.totalAttendanceRecords, 0);
  assert.equal(res.body.summary.attendancePercentage, 0);
});

test('PT birthday data includes only the scoped member gender used by greeting previews', async t => {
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
  let pipeline;
  t.mock.method(Member, 'aggregate', async value => {
    pipeline = value;
    return [{
      _id: memberId,
      fullName: 'Reena',
      phone: '9876543210',
      gender: 'Female',
      dateOfBirth: new Date('2000-01-01T00:00:00.000Z')
    }];
  });
  const res = response();

  await getPTBirthdays({
    tenantId,
    owner: { businessId }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.members[0].gender, 'Female');
  assert.equal(pipeline[0].$match.tenantId, tenantId);
  assert.equal(pipeline[0].$match.businessId, businessId);
  assert.equal(pipeline.at(-1).$project.gender, 1);
});
