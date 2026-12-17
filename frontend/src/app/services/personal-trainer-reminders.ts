import { Injectable } from '@angular/core';
import {
  BehaviorSubject,
  catchError,
  exhaustMap,
  finalize,
  map,
  Observable,
  of,
  Subscription,
  tap,
  timer,
  throwError,
  timeout
} from 'rxjs';
import { PersonalTrainerService } from './personal-trainer';
import { buildSessionReminderWhatsAppUrl } from '../utils/session-reminder';

export interface SessionReminderSnapshot {
  reminders: any[];
  error: string;
  timeZone: string;
}

@Injectable({ providedIn: 'root' })
export class PersonalTrainerReminders {
  private readonly snapshot = new BehaviorSubject<SessionReminderSnapshot>({
    reminders: [],
    error: '',
    timeZone: 'Asia/Kolkata'
  });
  readonly snapshot$ = this.snapshot.asObservable();
  private polling?: Subscription;

  constructor(private readonly service: PersonalTrainerService) {}

  startPolling(): void {
    if (this.polling) return;
    this.polling = timer(0, 60_000).pipe(
      exhaustMap(() => this.requestReminders())
    ).subscribe(result => this.applyReminderResult(result));
  }

  stopPolling(): void {
    this.polling?.unsubscribe();
    this.polling = undefined;
    this.snapshot.next({ reminders: [], error: '', timeZone: 'Asia/Kolkata' });
    this.service.clearSessionCaches();
  }

  openWhatsAppReminder(session: any, timeZone = 'Asia/Kolkata'): Observable<any> {
    let url: string;
    try {
      url = buildSessionReminderWhatsAppUrl(session, timeZone);
    } catch (error) {
      return throwError(() => error);
    }
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      return throwError(() => new Error('WhatsApp could not be opened. Allow pop-ups and try again.'));
    }
    let whatsappOpened = false;

    const payload = session.scheduleId
      ? {
          scheduleId: String(session.scheduleId),
          occurrenceDate: session.occurrenceDate || ''
        }
      : { sessionId: String(session._id) };

    return this.service.markSessionReminderOpened(payload).pipe(
      timeout(12000),
      map(response => {
        if (!response?.success) throw new Error(response?.message || 'Unable to record the reminder action.');
        return response;
      }),
      tap(response => {
        popup.location.href = url;
        whatsappOpened = true;
        const openedAt = response.session?.whatsAppOpenedAt || new Date().toISOString();
        Object.assign(session, response.session || {}, {
          client: session.client,
          whatsAppOpenedAt: openedAt,
          reminderStatus: 'WhatsApp Opened'
        });
        const matches = (item: any) => session.scheduleId
          ? String(item.scheduleId) === String(session.scheduleId)
            && String(item.occurrenceDate) === String(session.occurrenceDate)
          : String(item._id) === String(session._id);
        this.snapshot.next({
          ...this.snapshot.value,
          reminders: this.snapshot.value.reminders.map(item => matches(item)
            ? { ...item, whatsAppOpenedAt: openedAt, reminderStatus: 'WhatsApp Opened' }
            : item)
        });
      }),
      catchError(error => {
        return throwError(() => error);
      }),
      finalize(() => {
        if (!whatsappOpened) popup.close();
      })
    );
  }

  refresh(): void {
    this.requestReminders().subscribe(result => this.applyReminderResult(result));
  }

  private requestReminders(): Observable<{ response: any } | { error: any }> {
    return this.service.listDueSessionReminders().pipe(
      timeout(12000),
      map(response => ({ response })),
      catchError(error => of({ error }))
    );
  }

  private applyReminderResult(result: { response: any } | { error: any }): void {
    if ('error' in result) {
      this.snapshot.next({
        ...this.snapshot.value,
        error: result.error?.error?.message || 'Unable to check session reminders.'
      });
    } else if (result.response?.success) {
      this.snapshot.next({
        reminders: result.response.reminders || [],
        error: '',
        timeZone: result.response.timeZone || 'Asia/Kolkata'
      });
    } else {
      this.snapshot.next({
        ...this.snapshot.value,
        error: result.response?.message || 'Unable to check session reminders.'
      });
    }
  }
}
