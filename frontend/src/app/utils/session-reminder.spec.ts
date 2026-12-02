import { buildSessionReminderWhatsAppUrl } from './session-reminder';

describe('buildSessionReminderWhatsAppUrl', () => {
  const now = new Date('2026-12-05T01:00:00.000Z');

  it('creates an encoded reminder for the client and exact upcoming session time', () => {
    const url = new URL(buildSessionReminderWhatsAppUrl({
      startAt: '2026-12-05T01:30:00.000Z',
      client: { fullName: 'Praveen', phone: '+91 98765 43210' }
    }, 'Asia/Kolkata', now));
    const message = url.searchParams.get('text') || '';

    expect(url.origin).toBe('https://wa.me');
    expect(url.pathname).toBe('/919876543210');
    expect(message).toContain('Hi Praveen! 👋');
    expect(message).toContain('07:00 am today');
    expect(message).toContain('starts in 30 minutes');
    expect(message).toContain('Please be ready on time.');
  });

  it('uses the actual remaining time and date for a future-day session', () => {
    const url = new URL(buildSessionReminderWhatsAppUrl({
      startAt: '2026-12-05T19:05:00.000Z',
      client: { fullName: 'Asha', phone: '09876543210' }
    }, 'Asia/Kolkata', now));
    const message = url.searchParams.get('text') || '';

    expect(url.pathname).toBe('/919876543210');
    expect(message).toContain('on Sunday, 06 December 2026');
    expect(message).toContain('starts in 1085 minutes');
  });

  it('rejects invalid Indian mobile numbers with a clear error', () => {
    expect(() => buildSessionReminderWhatsAppUrl({
      startAt: '2026-12-05T01:30:00.000Z',
      client: { fullName: 'Asha', phone: '12345' }
    }, 'Asia/Kolkata', now)).toThrow('valid Indian mobile number');
  });
});
