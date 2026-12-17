import { of } from 'rxjs';
import { vi } from 'vitest';
import { PersonalTrainerService } from './personal-trainer';
import { PersonalTrainerReminders } from './personal-trainer-reminders';

describe('PersonalTrainerReminders', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('checks immediately and polls every minute without accumulating duplicate reminders', async () => {
    vi.useFakeTimers();
    const reminder = { _id: 'occurrence-1', reminderStatus: 'Reminder Due' };
    const service = {
      listDueSessionReminders: vi.fn(() => of({ success: true, reminders: [reminder] })),
      clearSessionCaches: vi.fn()
    };
    const reminders = new PersonalTrainerReminders(service as unknown as PersonalTrainerService);
    const snapshots: any[] = [];
    reminders.snapshot$.subscribe(snapshot => snapshots.push(snapshot));

    reminders.startPolling();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.listDueSessionReminders).toHaveBeenCalledTimes(1);
    expect(snapshots[snapshots.length - 1].reminders).toEqual([reminder]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.listDueSessionReminders).toHaveBeenCalledTimes(2);
    expect(snapshots[snapshots.length - 1].reminders).toEqual([reminder]);

    reminders.stopPolling();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.listDueSessionReminders).toHaveBeenCalledTimes(2);
    expect(snapshots[snapshots.length - 1].reminders).toEqual([]);
  });

  it('records an opened occurrence before navigating to the encoded WhatsApp chat', () => {
    const popup = {
      location: { href: '' },
      close: vi.fn()
    };
    const service = {
      markSessionReminderOpened: vi.fn(() => of({
        success: true,
        session: { whatsAppOpenedAt: '2026-12-05T00:30:00.000Z' }
      }))
    };
    const reminders = new PersonalTrainerReminders(service as unknown as PersonalTrainerService);
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    const session: {
      _id: string;
      startAt: string;
      client: { fullName: string; phone: string };
      reminderStatus?: string;
    } = {
      _id: 'session-one',
      startAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      client: { fullName: 'Praveen', phone: '9876543210' }
    };

    reminders.openWhatsAppReminder(session, 'Asia/Kolkata').subscribe();

    expect(service.markSessionReminderOpened).toHaveBeenCalledWith({ sessionId: 'session-one' });
    expect(popup.location.href).toContain('https://wa.me/919876543210?text=');
    expect(session.reminderStatus).toBe('WhatsApp Opened');
    expect(popup.close).not.toHaveBeenCalled();
  });

  it('does not open WhatsApp for a session that has already started', () => {
    const open = vi.spyOn(window, 'open');
    const service = {
      markSessionReminderOpened: vi.fn()
    };
    const reminders = new PersonalTrainerReminders(service as unknown as PersonalTrainerService);
    const onError = vi.fn();

    reminders.openWhatsAppReminder({
      _id: 'past-session',
      startAt: '2000-01-01T00:00:00.000Z',
      client: { fullName: 'Praveen', phone: '9876543210' }
    }).subscribe({ error: onError });

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Session reminders are available only before the session starts.'
    }));
    expect(open).not.toHaveBeenCalled();
    expect(service.markSessionReminderOpened).not.toHaveBeenCalled();
  });
});
