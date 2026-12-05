const test = require('node:test');
const assert = require('node:assert/strict');
const { getPTPlanValidity, localTodayDateOnly } = require('../services/ptBiometricPlan');

const packageFor = (startDate, endDate) => ({
  startDate: new Date(`${startDate}T00:00:00.000Z`),
  endDate: new Date(`${endDate}T00:00:00.000Z`)
});

test('PT plan is active on its start date', () => {
  const plan = getPTPlanValidity(
    packageFor('2026-12-01', '2026-12-31'),
    new Date('2026-12-01T10:00:00.000Z'),
    'Asia/Kolkata'
  );
  assert.equal(plan.status, 'Active');
});

test('PT plan is active on its expiry date', () => {
  const plan = getPTPlanValidity(
    packageFor('2026-12-01', '2026-12-31'),
    new Date('2026-12-31T10:00:00.000Z'),
    'Asia/Kolkata'
  );
  assert.equal(plan.status, 'Active');
});

test('PT plan expired after expiry date is blocked', () => {
  const plan = getPTPlanValidity(
    packageFor('2026-12-01', '2026-12-31'),
    new Date('2027-01-01T00:30:00.000Z'),
    'Asia/Kolkata'
  );
  assert.equal(plan.status, 'Expired');
});

test('future PT plan is not started', () => {
  const plan = getPTPlanValidity(
    packageFor('2027-01-01', '2027-01-31'),
    new Date('2026-12-31T12:00:00.000Z'),
    'Asia/Kolkata'
  );
  assert.equal(plan.status, 'NotStarted');
});

test('renewal replaces the latest plan dynamically without cached biometric eligibility', () => {
  const expired = getPTPlanValidity(
    packageFor('2026-12-01', '2026-12-31'),
    new Date('2027-01-01T10:00:00.000Z'),
    'Asia/Kolkata'
  );
  const renewed = getPTPlanValidity(
    packageFor('2027-01-01', '2027-01-31'),
    new Date('2027-01-01T10:00:00.000Z'),
    'Asia/Kolkata'
  );
  assert.equal(expired.status, 'Expired');
  assert.equal(renewed.status, 'Active');
});

test('Asia/Kolkata date-only boundaries do not expire at UTC midnight', () => {
  assert.equal(
    localTodayDateOnly(new Date('2026-12-31T20:30:00.000Z'), 'Asia/Kolkata'),
    '2027-01-01'
  );
  assert.equal(
    localTodayDateOnly(new Date('2026-12-31T18:29:59.000Z'), 'Asia/Kolkata'),
    '2026-12-31'
  );
});
