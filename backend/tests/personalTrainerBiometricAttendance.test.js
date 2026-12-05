const test = require('node:test');
const assert = require('node:assert/strict');
process.env.MONGODB_URI ||= 'mongodb://127.0.0.1:27017/ssfm-pt-biometric-attendance-tests';
process.env.BIOMETRIC_TEMPLATE_KEY = Buffer.alloc(32, 11).toString('base64');

const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const Attendance = require('../models/Attendance');
const BiometricCredential = require('../models/BiometricCredential');
const faceRecognition = require('../services/faceRecognition');
const { encryptTemplate } = require('../utils/biometricTemplateEncryption');
const { FACE_MODEL_VERSION } = require('../services/biometricIdentity');
const { ptFaceAttendance } = require('../controllers/personalTrainerController');

const tenantId = '507f1f77bcf86cd799439011';
const businessId = '507f1f77bcf86cd799439012';
const ownerId = '507f1f77bcf86cd799439013';
const memberId = '507f1f77bcf86cd799439014';
const descriptor = [1, ...Array(127).fill(0)];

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

const request = (action = 'check-in') => ({
  tenantId,
  owner: { _id: ownerId, businessId },
  params: { action },
  body: { image: 'captured-face-image' }
});

const createCredential = (memberDescriptor = descriptor) => ({
  memberId,
  subjectType: 'Member',
  modelVersion: FACE_MODEL_VERSION,
  encryptedTemplate: encryptTemplate({
    descriptor: memberDescriptor,
    modelVersion: FACE_MODEL_VERSION
  })
});

const setupMocks = (t, options = {}) => {
  const member = options.member === undefined
    ? { _id: memberId, fullName: 'PT Client', status: 'Active' }
    : options.member;
  const packageRow = options.packageRow === undefined
    ? { trainerId: ownerId, startDate: new Date('2020-01-01'), endDate: new Date('2020-01-31') }
    : options.packageRow;
  const attendanceCreates = [];
  let attendanceUpdate;

  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType: 'Personal Trainer', timeZone: 'Asia/Kolkata' })
  }));
  t.mock.method(Member, 'findOne', filter => {
    assert.equal(String(filter.tenantId), tenantId);
    assert.equal(String(filter.businessId), businessId);
    assert.equal(filter.deletedAt, null);
    return { lean: async () => member };
  });
  t.mock.method(TrainerPTPackage, 'findOne', filter => {
    assert.equal(String(filter.tenantId), tenantId);
    assert.equal(String(filter.businessId), businessId);
    assert.equal(String(filter.memberId), memberId);
    return {
      sort() {
        return { lean: async () => packageRow };
      }
    };
  });
  t.mock.method(BiometricCredential, 'find', filter => {
    assert.equal(String(filter.tenantId), tenantId);
    assert.equal(String(filter.businessId), businessId);
    assert.equal(filter.registrationStatus, 'Active');
    assert.equal(filter.consentStatus, 'Granted');
    const records = options.credentials === undefined
      ? [createCredential()]
      : options.credentials;
    return {
      select() {
        return this;
      },
      then(resolve, reject) {
        return Promise.resolve(records).then(resolve, reject);
      }
    };
  });
  t.mock.method(faceRecognition, 'descriptorFromImage', async () => descriptor);
  t.mock.method(Attendance, 'findOne', () => ({
    sort: async () => options.openAttendance || null
  }));
  t.mock.method(Attendance, 'create', async documents => {
    attendanceCreates.push(...documents);
    if (options.createError) throw options.createError;
    return documents.map(document => ({ ...document, _id: 'attendance-id' }));
  });
  t.mock.method(Attendance, 'updateOne', async (filter, update) => {
    attendanceUpdate = { filter, update };
    return { modifiedCount: 1 };
  });

  return { attendanceCreates, getAttendanceUpdate: () => attendanceUpdate };
};

for (const scenario of [
  {
    title: 'accepts paid members with an active PT package',
    packageRow: { trainerId: ownerId, startDate: new Date('2026-12-01'), endDate: new Date('2026-12-31'), paymentStatus: 'PAID' }
  },
  {
    title: 'accepts pending-payment members with an expired PT package',
    packageRow: { trainerId: ownerId, startDate: new Date('2020-01-01'), endDate: new Date('2020-01-31'), paymentStatus: 'PENDING' }
  },
  {
    title: 'accepts unpaid members with a future PT package',
    packageRow: { trainerId: ownerId, startDate: new Date('2030-01-01'), endDate: new Date('2030-01-31'), paymentStatus: 'UNPAID' }
  },
  {
    title: 'accepts an active member when no PT package exists',
    packageRow: null
  }
]) {
  test(`PT biometric attendance ${scenario.title}`, async t => {
    const { attendanceCreates } = setupMocks(t, { packageRow: scenario.packageRow });
    const res = response();

    await ptFaceAttendance(request(), res);

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.code, 'ATTENDANCE_SUCCESS');
    assert.equal(res.body.message, 'Attendance Marked Successfully');
    assert.equal(Object.hasOwn(res.body, 'plan'), false);
    assert.equal(attendanceCreates.length, 1);
    assert.equal(attendanceCreates[0].attendanceType, 'Biometric');
    assert.equal(String(attendanceCreates[0].tenantId), tenantId);
    assert.equal(String(attendanceCreates[0].businessId), businessId);
    assert.equal(String(attendanceCreates[0].memberId), memberId);
  });
}

test('rejects a face that does not match a registered PT member', async t => {
  setupMocks(t, { credentials: [createCredential([0, 1, ...Array(126).fill(0)])] });
  const res = response();

  await ptFaceAttendance(request(), res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'UNKNOWN_FACE');
});

test('rejects attendance when no active registered biometric is available', async t => {
  setupMocks(t, { credentials: [] });
  const res = response();

  await ptFaceAttendance(request(), res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'UNKNOWN_FACE');
});

test('rejects a member whose package is owned by a different trainer', async t => {
  const { attendanceCreates } = setupMocks(t, {
    packageRow: { trainerId: '507f1f77bcf86cd799439099' }
  });
  const res = response();

  await ptFaceAttendance(request(), res);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MEMBER_NOT_OWNED');
  assert.equal(attendanceCreates.length, 0);
});

test('rejects a member outside the authenticated tenant and business', async t => {
  const { attendanceCreates } = setupMocks(t, { member: null });
  const res = response();

  await ptFaceAttendance(request(), res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'MEMBER_NOT_FOUND');
  assert.equal(attendanceCreates.length, 0);
});

test('returns the existing already-checked-in response without creating another record', async t => {
  const { attendanceCreates } = setupMocks(t, {
    openAttendance: { checkIn: new Date('2026-12-05T05:00:00.000Z') }
  });
  const res = response();

  await ptFaceAttendance(request(), res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ALREADY_CHECKED_IN');
  assert.equal(attendanceCreates.length, 0);
});

test('maps a concurrent duplicate-key check-in to the duplicate response', async t => {
  const { attendanceCreates } = setupMocks(t, { createError: { code: 11000 } });
  const res = response();

  await ptFaceAttendance(request(), res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ALREADY_CHECKED_IN');
  assert.equal(attendanceCreates.length, 1);
});

test('keeps biometric check-out behavior independent from PT package status', async t => {
  const { getAttendanceUpdate } = setupMocks(t, {
    packageRow: { trainerId: ownerId, endDate: new Date('2020-01-31') },
    openAttendance: { _id: 'attendance-id', checkIn: new Date('2026-12-05T05:00:00.000Z') }
  });
  const res = response();

  await ptFaceAttendance(request('check-out'), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.code, 'CHECK_OUT_SUCCESS');
  assert.ok(getAttendanceUpdate());
  assert.equal(getAttendanceUpdate().update.$set.checkoutType, 'MANUAL');
});
