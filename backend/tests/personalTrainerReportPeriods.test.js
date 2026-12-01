const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolvePersonalTrainerReportPeriod,
  REPORT_TIME_ZONE
} = require('../utils/personalTrainerReportPeriods');

test('Personal Trainer month period includes the full local calendar month', () => {
  const period = resolvePersonalTrainerReportPeriod(
    { period: 'month' },
    new Date('2026-12-01T04:30:00.000Z')
  );

  assert.equal(period.timeZone, 'Asia/Kolkata');
  assert.equal(period.fromDate, '2026-12-01');
  assert.equal(period.toDate, '2026-12-31');
  assert.equal(period.from.toISOString(), '2026-11-30T18:30:00.000Z');
  assert.equal(period.toExclusive.toISOString(), '2026-12-31T18:30:00.000Z');
});

test('Previous month resolves both calendar boundaries across a year change', () => {
  const period = resolvePersonalTrainerReportPeriod(
    { period: 'lastMonth' },
    new Date('2026-01-01T05:00:00.000Z')
  );

  assert.equal(period.fromDate, '2025-12-01');
  assert.equal(period.toDate, '2025-12-31');
});

test('Last three months covers the current and two preceding calendar months', () => {
  const period = resolvePersonalTrainerReportPeriod(
    { period: 'last3Months' },
    new Date('2026-12-01T04:30:00.000Z')
  );

  assert.equal(period.fromDate, '2026-10-01');
  assert.equal(period.toDate, '2026-12-31');
});

test('Custom report periods reject reversed, malformed, and overlong ranges', () => {
  assert.equal(resolvePersonalTrainerReportPeriod({
    period: 'custom',
    from: '2026-12-02',
    to: '2026-12-01'
  }), null);
  assert.equal(resolvePersonalTrainerReportPeriod({
    period: 'custom',
    from: '2026-02-30',
    to: '2026-03-01'
  }), null);
  assert.equal(resolvePersonalTrainerReportPeriod({
    period: 'custom',
    from: '2025-01-01',
    to: '2026-01-02'
  }), null);
  assert.equal(REPORT_TIME_ZONE, 'Asia/Kolkata');
});
