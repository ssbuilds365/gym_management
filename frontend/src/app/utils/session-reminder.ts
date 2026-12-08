import { createWhatsAppUrl } from './global-message';

interface DateParts {
  year: string;
  month: string;
  day: string;
}

const getDateParts = (value: Date, timeZone: string): DateParts => {
  const parts: DateParts = { year: '', month: '', day: '' };
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(value).forEach(part => {
    if (part.type === 'year' || part.type === 'month' || part.type === 'day') {
      parts[part.type] = part.value;
    }
  });
  return parts;
};

export const buildSessionReminderWhatsAppUrl = (
  session: any,
  timeZone = 'Asia/Kolkata',
  now = new Date()
): string => {
  const startAt = new Date(session.startAt);
  const clientName = String(session.client?.fullName || 'there').trim();
  const startTime = new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(startAt);
  const sessionDate = getDateParts(startAt, timeZone);
  const today = getDateParts(now, timeZone);
  const dateReference = sessionDate.year === today.year
    && sessionDate.month === today.month
    && sessionDate.day === today.day
    ? 'today'
    : `on ${new Intl.DateTimeFormat('en-IN', {
      timeZone,
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    }).format(startAt)}`;
  const minutesUntilStart = Math.max(1, Math.ceil((startAt.getTime() - now.getTime()) / 60000));
  const message = [
    `Hi ${clientName}! 👋`,
    '',
    'This is a friendly reminder from your personal trainer.',
    '',
    `Your personal training session is scheduled to start at ${startTime} ${dateReference}.`,
    '',
    `Your session starts in ${minutesUntilStart} minute${minutesUntilStart === 1 ? '' : 's'}.`,
    '',
    'Please be ready on time.',
    '',
    'See you soon! 💪',
    '',
    'SS Fitness Manager.'
  ].join('\n');

  return createWhatsAppUrl(session.client?.phone || '', message);
};
