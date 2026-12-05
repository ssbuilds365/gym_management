const dateOnly = value => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

const localTodayDateOnly = (now, timeZone) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(
    parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value])
  );
  return `${values.year}-${values.month}-${values.day}`;
};

const getPTPlanValidity = (packageRow, now = new Date(), timeZone = 'Asia/Kolkata') => {
  if (!packageRow) return { status: 'NotFound', startDate: null, endDate: null };
  const startDate = dateOnly(packageRow.startDate);
  const endDate = dateOnly(packageRow.endDate);
  if (!startDate || !endDate) return { status: 'Invalid', startDate, endDate };
  const today = localTodayDateOnly(now, timeZone);
  if (today < startDate) return { status: 'NotStarted', startDate, endDate };
  if (today > endDate) return { status: 'Expired', startDate, endDate };
  return { status: 'Active', startDate, endDate };
};

module.exports = { dateOnly, localTodayDateOnly, getPTPlanValidity };
