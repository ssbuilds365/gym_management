const {
  getLocalDateParts,
  localDateTimeToUtc
} = require('./dashboardPeriods');

const DAY_MS = 86400000;
const REPORT_TIME_ZONE = 'Asia/Kolkata';

const parseDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() + 1 === month
    && date.getUTCDate() === day
    ? { year, month, day }
    : null;
};

const dateKey = ({ year, month, day }) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const shiftDays = (parts, days) => {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
};

const resolvePersonalTrainerReportPeriod = (query = {}, now = new Date()) => {
  const timeZone = REPORT_TIME_ZONE;
  const today = getLocalDateParts(now, timeZone);
  const todayParts = { year: today.year, month: today.month, day: today.day };
  const period = String(query.period || 'month');
  let fromParts;
  let toParts;

  switch (period) {
    case 'today':
      fromParts = todayParts;
      toParts = todayParts;
      break;
    case 'week': {
      const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
      fromParts = shiftDays(todayParts, -((weekday + 6) % 7));
      toParts = shiftDays(fromParts, 6);
      break;
    }
    case 'month':
      fromParts = { year: today.year, month: today.month, day: 1 };
      toParts = shiftDays({ year: today.year, month: today.month + 1, day: 1 }, -1);
      break;
    case 'lastMonth': {
      const previousMonth = new Date(Date.UTC(today.year, today.month - 2, 1));
      fromParts = {
        year: previousMonth.getUTCFullYear(),
        month: previousMonth.getUTCMonth() + 1,
        day: 1
      };
      toParts = shiftDays({ year: today.year, month: today.month, day: 1 }, -1);
      break;
    }
    case 'last3Months': {
      const firstMonth = new Date(Date.UTC(today.year, today.month - 3, 1));
      fromParts = {
        year: firstMonth.getUTCFullYear(),
        month: firstMonth.getUTCMonth() + 1,
        day: 1
      };
      toParts = shiftDays({ year: today.year, month: today.month + 1, day: 1 }, -1);
      break;
    }
    case 'custom':
      fromParts = parseDate(query.from);
      toParts = parseDate(query.to);
      break;
    default:
      return null;
  }

  if (!fromParts || !toParts) return null;
  const fromKey = dateKey(fromParts);
  const toKey = dateKey(toParts);
  if (fromKey > toKey) return null;
  const calendarDays = (
    Date.UTC(toParts.year, toParts.month - 1, toParts.day)
    - Date.UTC(fromParts.year, fromParts.month - 1, fromParts.day)
  ) / DAY_MS + 1;
  if (calendarDays > 366) return null;

  const from = localDateTimeToUtc(fromParts, timeZone);
  const toDayStart = localDateTimeToUtc(toParts, timeZone);
  const toExclusive = localDateTimeToUtc(shiftDays(toParts, 1), timeZone);
  return {
    period,
    timeZone,
    from,
    to: new Date(toExclusive.getTime() - 1),
    toDayStart,
    toExclusive,
    fromDate: fromKey,
    toDate: toKey,
    calendarDays
  };
};

module.exports = {
  REPORT_TIME_ZONE,
  parseDate,
  resolvePersonalTrainerReportPeriod
};
