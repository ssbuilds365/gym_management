import { createWhatsAppUrl } from './whatsapp';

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
  const clientName = String(session.client?.fullName || '').trim() || 'there';
  const minutesUntilStart = Math.ceil((startAt.getTime() - now.getTime()) / 60000);
  if (Number.isNaN(startAt.getTime()) || minutesUntilStart <= 0) {
    throw new Error('Session reminders are available only before the session starts.');
  }
  const startTime = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(startAt);
  const normalizedGender = String(session.client?.gender || '').trim().toLowerCase();
  const genderTitle = normalizedGender === 'male'
    ? 'Sir'
    : normalizedGender === 'female' ? 'Mam' : '';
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
  const message = [
    `Hi ${clientName}${genderTitle ? ` ${genderTitle}` : ''} 👋`,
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
