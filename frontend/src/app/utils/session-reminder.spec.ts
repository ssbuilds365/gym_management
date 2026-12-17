import { buildSessionReminderWhatsAppUrl } from './session-reminder';

describe('buildSessionReminderWhatsAppUrl', () => {
  const now = new Date('2026-12-05T01:00:00.000Z');

  it('creates an encoded reminder for the client and exact upcoming session time', () => {
    const url = new URL(buildSessionReminderWhatsAppUrl({
      startAt: '2026-12-05T01:30:00.000Z',
      client: { fullName: 'Praveen', phone: '+91 98765 43210', gender: 'Male' }
    }, 'Asia/Kolkata', now));
    const message = url.searchParams.get('text') || '';

    expect(url.origin).toBe('https://wa.me');
    expect(url.pathname).toBe('/919876543210');
    expect(message).toContain('Hi Praveen Sir 👋');
    expect(message).toContain('07:00 AM today');
    expect(message).toContain('starts in 30 minutes');
    expect(message).toContain('Please be ready on time.');
  });

  it.each([
    ['male', 'Hi Arpan Sir 👋'],
    ['MALE', 'Hi Arpan Sir 👋'],
    ['Female', 'Hi Priya Mam 👋'],
    ['FEMALE', 'Hi Priya Mam 👋'],
    ['Other', 'Hi Priya 👋'],
    ['unexpected', 'Hi Priya 👋'],
    ['', 'Hi Priya 👋'],
    [undefined, 'Hi Priya 👋'],
    [null, 'Hi Priya 👋']
  ])('uses the saved gender value %s for the greeting', (gender, greeting) => {
    const client: { fullName: string; phone: string; gender?: string | null } = {
      fullName: gender === 'male' || gender === 'MALE' ? 'Arpan' : 'Priya',
      phone: '9876543210'
    };
    if (gender !== undefined) client.gender = gender;
    const url = new URL(buildSessionReminderWhatsAppUrl({
      startAt: '2026-12-05T01:30:00.000Z',
      client
    }, 'Asia/Kolkata', now));
    const message = url.searchParams.get('text') || '';

    expect(message.split('\n')[0]).toBe(greeting);
    expect(message).not.toMatch(/Hi  |  👋/);
  });

  it('does not create a reminder for a session that has started or passed', () => {
    for (const startAt of ['2026-12-05T01:00:00.000Z', '2026-12-05T00:59:00.000Z']) {
      expect(() => buildSessionReminderWhatsAppUrl({
        startAt,
        client: { fullName: 'Arpan', phone: '9876543210' }
      }, 'Asia/Kolkata', now)).toThrow('only before the session starts');
    }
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
    expect(message).toContain('12:35 AM');
  });

  it('rejects invalid Indian mobile numbers with a clear error', () => {
    expect(() => buildSessionReminderWhatsAppUrl({
      startAt: '2026-12-05T01:30:00.000Z',
      client: { fullName: 'Asha', phone: '12345' }
    }, 'Asia/Kolkata', now)).toThrow('valid Indian mobile number');
  });
});
