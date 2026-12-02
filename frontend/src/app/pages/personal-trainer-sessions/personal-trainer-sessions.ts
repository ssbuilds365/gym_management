import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, map, Observable, of, Subject, Subscription, switchMap, takeUntil, timeout, timer } from 'rxjs';
import { DashboardService } from '../../services/dashboard';
import { MemberService } from '../../services/member';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerReminders } from '../../services/personal-trainer-reminders';
import { normalizeIndianMobile } from '../../utils/global-message';

interface SessionForm {
  memberId: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  repeat: 'none' | 'daily' | 'weekly' | 'custom';
  endDate: string;
  weekdays: number[];
  notes: string;
}

interface SessionFilters {
  date: string;
  status: string;
  search: string;
  view: 'day' | 'week';
}

const createEmptyForm = (): SessionForm => ({
  memberId: '',
  title: 'Personal Training',
  date: '',
  startTime: '07:00',
  endTime: '08:00',
  repeat: 'none',
  endDate: '',
  weekdays: [],
  notes: ''
});

@Component({
  selector: 'app-personal-trainer-sessions',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-sessions.html',
  styleUrl: './personal-trainer-sessions.scss'
})
export class PersonalTrainerSessions implements OnInit, OnDestroy {
  sessions: any[] = [];
  clients: any[] = [];
  dateFilter = '';
  viewMode: 'day' | 'week' = 'day';
  pageMode: 'upcoming' | 'history' = 'upcoming';
  statusFilter = 'Scheduled';
  searchFilter = '';
  historyFrom = '';
  historyTo = '';
  historyStatus = '';
  historyMemberId = '';
  historyPage = 1;
  historyPages = 1;
  historyTotal = 0;
  showReminderHistory = false;
  reminderHistoryLoaded = false;
  reminderHistoryLoading = false;
  reminderHistory: any[] = [];
  reminderHistoryError = '';
  showForm = false;
  editingId = '';
  editingOccurrence: { scheduleId: string; date: string } | null = null;
  editingScope: 'this' | 'future' = 'this';
  loading = false;
  clientsLoading = false;
  saving = false;
  error = '';
  sessionError = '';
  clientsError = '';
  success = '';
  timeZone = 'Asia/Kolkata';
  form: SessionForm = createEmptyForm();
  readonly weekdays = [
    { value: 1, label: 'Monday' },
    { value: 2, label: 'Tuesday' },
    { value: 3, label: 'Wednesday' },
    { value: 4, label: 'Thursday' },
    { value: 5, label: 'Friday' },
    { value: 6, label: 'Saturday' },
    { value: 0, label: 'Sunday' }
  ];

  private readonly sessionRequests = new Subject<{ filters: SessionFilters; debounce: boolean }>();
  private readonly destroy$ = new Subject<void>();
  private historyRequest?: Subscription;
  private reminderHistoryRequest?: Subscription;
  private reminderAction?: Subscription;

  constructor(
    private readonly service: PersonalTrainerService,
    private readonly members: MemberService,
    private readonly changeDetector: ChangeDetectorRef,
    private readonly dashboard: DashboardService,
    private readonly reminders: PersonalTrainerReminders
  ) {}

  ngOnInit(): void {
    this.sessionRequests.pipe(
      switchMap(({ filters, debounce }) => (debounce ? timer(250) : of(0)).pipe(
        switchMap(() => this.service.listSessions(filters.date, filters.status, filters.search, filters.view).pipe(
          timeout(12000),
          map(response => ({ response })),
          catchError(error => of({ error }))
        ))
      )),
      takeUntil(this.destroy$)
    ).subscribe(result => {
      if (this.pageMode !== 'upcoming') return;
      this.loading = false;
      if ('error' in result) {
        this.sessions = [];
        this.sessionError = result.error?.name === 'TimeoutError'
          ? 'Loading sessions timed out. Please retry.'
          : result.error?.error?.message || 'Unable to load sessions.';
      } else if (!result.response?.success) {
        this.sessions = [];
        this.sessionError = result.response?.message || 'Unable to load sessions.';
      } else {
        this.sessions = result.response.sessions || [];
        this.timeZone = result.response.timeZone || 'Asia/Kolkata';
        if (!this.dateFilter && this.viewMode === 'day') this.dateFilter = result.response.from || '';
        this.sessionError = '';
      }
      this.changeDetector.markForCheck();
    });

    this.load();
    this.loadClients();
  }

  ngOnDestroy(): void {
    this.historyRequest?.unsubscribe();
    this.reminderHistoryRequest?.unsubscribe();
    this.reminderAction?.unsubscribe();
    this.destroy$.next();
    this.destroy$.complete();
  }

  load(): void {
    if (this.pageMode === 'history') this.loadHistory();
    else this.loadUpcoming();
  }

  private loadUpcoming(): void {
    this.historyRequest?.unsubscribe();
    this.loading = true;
    this.sessionError = '';
    this.sessions = [];
    this.changeDetector.markForCheck();
    this.sessionRequests.next({
      filters: {
        date: this.dateFilter,
        status: this.statusFilter,
        search: this.searchFilter.trim(),
        view: this.viewMode
      },
      debounce: false
    });
  }

  selectPage(page: 'upcoming' | 'history'): void {
    this.pageMode = page;
    this.error = '';
    this.load();
  }

  changeDate(days: number): void {
    const current = this.dateFilter || this.getToday();
    this.dateFilter = this.shiftDate(current, days * (this.viewMode === 'week' ? 7 : 1));
    this.load();
  }

  goToday(): void {
    this.dateFilter = this.getToday();
    this.load();
  }

  setView(view: 'day' | 'week'): void {
    this.viewMode = view;
    this.load();
  }

  onSearchChange(): void {
    if (this.pageMode === 'history') {
      this.historyPage = 1;
      this.loadHistory();
      return;
    }
    this.loading = true;
    this.sessionError = '';
    this.sessions = [];
    this.changeDetector.markForCheck();
    this.sessionRequests.next({
      filters: {
        date: this.dateFilter,
        status: this.statusFilter,
        search: this.searchFilter.trim(),
        view: this.viewMode
      },
      debounce: true
    });
  }

  clearFilters(): void {
    if (this.pageMode === 'history') {
      this.historyFrom = '';
      this.historyTo = '';
      this.historyStatus = '';
      this.historyMemberId = '';
      this.searchFilter = '';
      this.historyPage = 1;
      this.loadHistory();
      return;
    }
    this.statusFilter = 'Scheduled';
    this.searchFilter = '';
    this.load();
  }

  loadHistory(): void {
    this.historyRequest?.unsubscribe();
    this.loading = true;
    this.sessionError = '';
    this.sessions = [];
    this.changeDetector.markForCheck();
    this.historyRequest = this.service.listSessionHistory({
      memberId: this.historyMemberId,
      from: this.historyFrom,
      to: this.historyTo,
      status: this.historyStatus,
      search: this.searchFilter.trim(),
      page: this.historyPage,
      limit: 25
    }).pipe(timeout(12000), takeUntil(this.destroy$)).subscribe({
      next: response => {
        this.loading = false;
        if (!response?.success) {
          this.sessionError = response?.message || 'Unable to load session history.';
        } else {
          this.sessions = response.sessions || [];
          this.historyPage = response.pagination?.page || 1;
          this.historyPages = response.pagination?.pages || 1;
          this.historyTotal = response.pagination?.total || 0;
          this.timeZone = response.timeZone || this.timeZone;
        }
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.loading = false;
        this.sessions = [];
        this.sessionError = error?.name === 'TimeoutError'
          ? 'Loading session history timed out. Please retry.'
          : error.error?.message || 'Unable to load session history.';
        this.changeDetector.markForCheck();
      }
    });
  }

  loadClients(): void {
    this.clientsLoading = true;
    this.clientsError = '';
    this.members.getMembers('', '', 1, 100).pipe(
      timeout(12000),
      map(response => ({ response })),
      catchError(error => of({ error })),
      takeUntil(this.destroy$)
    ).subscribe(result => {
      this.clientsLoading = false;
      if ('error' in result) {
        this.clients = [];
        this.clientsError = result.error?.name === 'TimeoutError'
          ? 'Loading clients timed out. Please retry.'
          : result.error?.error?.message || 'Unable to load clients.';
      } else {
        this.clients = result.response?.members || [];
        this.clientsError = '';
      }
      this.changeDetector.markForCheck();
    });
  }

  openCreate(): void {
    this.showForm = true;
    this.editingId = '';
    this.editingOccurrence = null;
    this.editingScope = 'this';
    this.form = { ...createEmptyForm(), date: this.dateFilter || this.getToday() };
    this.changeDetector.markForCheck();
  }

  save(): void {
    this.error = '';
    this.success = '';
    const validationError = this.validateForm();
    if (validationError) {
      this.error = validationError;
      return;
    }
    if (this.saving) return;

    const isEditing = Boolean(this.editingId);
    const payload: SessionForm & { scope?: 'this' | 'future' } = {
      ...this.form,
      title: this.form.title.trim(),
      notes: this.form.notes.trim(),
      weekdays: [...new Set(this.form.weekdays)]
    };
    if (this.editingOccurrence) payload.scope = this.editingScope;
    const request = this.editingOccurrence
      ? this.service.updateSessionOccurrence(this.editingOccurrence.scheduleId, this.editingOccurrence.date, payload)
      : isEditing
        ? this.service.updateSession(this.editingId, payload)
        : this.service.createSession(payload);

    this.saving = true;
    this.changeDetector.markForCheck();
    request.pipe(timeout(12000), takeUntil(this.destroy$)).subscribe({
      next: response => {
        this.saving = false;
        if (!response?.success) {
          this.error = response?.message || 'Unable to save session.';
          this.changeDetector.markForCheck();
          return;
        }
        this.success = isEditing ? 'Session updated.' : 'Session created.';
        this.cancel();
        this.dashboard.requestRefresh();
        this.reminders.refresh();
        this.load();
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.saving = false;
        this.error = error?.name === 'TimeoutError'
          ? 'Saving the session timed out. Please retry.'
          : error.error?.message || 'Unable to save session.';
        this.changeDetector.markForCheck();
      }
    });
  }

  edit(session: any): void {
    const start = this.getDateTimeParts(session.startAt);
    const end = this.getDateTimeParts(session.endAt);
    this.editingId = session._id;
    this.showForm = true;
    this.editingScope = 'this';
    this.editingOccurrence = session.scheduleId ? {
      scheduleId: String(session.scheduleId),
      date: session.occurrenceDate || start.date
    } : null;
    this.form = {
      memberId: session.memberId?._id || session.memberId,
      title: session.title,
      date: start.date,
      startTime: start.time,
      endTime: end.time,
      repeat: session.repeat || (session.scheduleId ? 'weekly' : 'none'),
      endDate: session.endDate || '',
      weekdays: session.weekdays?.length
        ? session.weekdays
        : session.scheduleId && (session.repeat === 'weekly' || !session.repeat)
          ? [new Date(`${start.date}T00:00:00Z`).getUTCDay()]
          : [],
      notes: session.notes || ''
    };
    this.changeDetector.markForCheck();
  }

  markCompleted(session: any): void {
    this.runSessionAction(
      session,
      'Session completed.',
      session.scheduleId
        ? this.service.completeSessionOccurrence(String(session.scheduleId), session.occurrenceDate || this.getDateTimeParts(session.startAt).date)
        : this.service.completeSession(session._id)
    );
  }

  skipSession(session: any): void {
    if (!window.confirm('Cancel this session occurrence? The recurring schedule will remain active.')) return;
    this.runSessionAction(
      session,
      'Session cancelled.',
      session.scheduleId
        ? this.service.cancelSessionOccurrence(String(session.scheduleId), session.occurrenceDate || this.getDateTimeParts(session.startAt).date)
        : this.service.cancelSession(session._id)
    );
  }

  private runSessionAction(session: any, message: string, request: Observable<any>): void {
    if (session.status !== 'Scheduled') return;
    this.error = '';
    request.pipe(timeout(12000), takeUntil(this.destroy$)).subscribe({
      next: (response: any) => {
        if (!response?.success) {
          this.error = response?.message || 'Unable to update session.';
        } else {
          this.success = message;
          this.sessions = this.statusFilter === '' || this.statusFilter === 'Completed'
            ? this.sessions.map(item => String(item._id) === String(session._id)
              ? { ...item, ...response.session, client: item.client }
              : item)
            : this.sessions.filter(item => String(item._id) !== String(session._id));
          this.dashboard.requestRefresh();
          this.reminders.refresh();
        }
        this.changeDetector.markForCheck();
      },
      error: (error: any) => {
        this.error = error?.name === 'TimeoutError'
          ? 'Updating the session timed out. Please retry.'
          : error.error?.message || 'Unable to update session.';
        this.changeDetector.markForCheck();
      }
    });
  }

  onWeekdayToggle(value: number, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.form.weekdays = checked
      ? [...new Set([...this.form.weekdays, value])]
      : this.form.weekdays.filter(day => day !== value);
  }

  delete(session: any): void {
    if (!window.confirm('Delete this session permanently?')) return;
    this.service.deleteSession(session._id).subscribe({
      next: response => {
        if (!response?.success) {
          this.error = response?.message || 'Unable to delete session.';
          this.changeDetector.markForCheck();
          return;
        }
        this.success = 'Session deleted.';
        this.dashboard.requestRefresh();
        this.reminders.refresh();
        this.load();
      },
      error: error => {
        this.error = error.error?.message || 'Unable to delete session.';
        this.changeDetector.markForCheck();
      }
    });
  }

  pause(session: any): void {
    if (!session.scheduleId) return;
    this.service.pauseSessionSchedule(session.scheduleId).subscribe({
      next: () => { this.success = 'Schedule paused.'; this.reminders.refresh(); this.load(); },
      error: error => { this.error = error.error?.message || 'Unable to pause schedule'; this.changeDetector.markForCheck(); }
    });
  }

  resume(session: any): void {
    if (!session.scheduleId) return;
    this.service.resumeSessionSchedule(session.scheduleId).subscribe({
      next: () => { this.success = 'Schedule resumed.'; this.reminders.refresh(); this.load(); },
      error: error => { this.error = error.error?.message || 'Unable to resume schedule'; this.changeDetector.markForCheck(); }
    });
  }

  deleteSchedule(session: any): void {
    if (!session.scheduleId || !window.confirm('Delete this recurring schedule? Future sessions will be removed.')) return;
    this.service.deleteSessionSchedule(session.scheduleId).subscribe({
      next: () => { this.success = 'Schedule deleted.'; this.reminders.refresh(); this.load(); },
      error: error => { this.error = error.error?.message || 'Unable to delete schedule'; this.changeDetector.markForCheck(); }
    });
  }

  cancel(): void {
    if (this.saving) return;
    this.showForm = false;
    this.editingId = '';
    this.editingOccurrence = null;
    this.editingScope = 'this';
    this.form = createEmptyForm();
    this.changeDetector.markForCheck();
  }

  trackBySession(_index: number, session: any): string {
    return String(session._id);
  }

  changeHistoryPage(page: number): void {
    this.historyPage = Math.max(1, Math.min(this.historyPages, page));
    this.loadHistory();
  }

  toggleReminderHistory(): void {
    this.showReminderHistory = !this.showReminderHistory;
    if (this.showReminderHistory && !this.reminderHistoryLoaded) this.loadReminderHistory();
  }

  loadReminderHistory(): void {
    this.reminderHistoryRequest?.unsubscribe();
    this.reminderHistoryLoading = true;
    this.reminderHistoryError = '';
    this.reminderHistoryRequest = this.service.listSessionReminderHistory()
      .pipe(timeout(12000), takeUntil(this.destroy$))
      .subscribe({
        next: response => {
          this.reminderHistoryLoading = false;
          if (response?.success) {
            this.reminderHistory = response.reminders || [];
            this.timeZone = response.timeZone || this.timeZone;
            this.reminderHistoryLoaded = true;
          } else {
            this.reminderHistoryError = response?.message || 'Unable to load reminder history.';
          }
          this.changeDetector.markForCheck();
        },
        error: error => {
          this.reminderHistoryLoading = false;
          this.reminderHistoryError = error?.name === 'TimeoutError'
            ? 'Loading reminder history timed out.'
            : error.error?.message || 'Unable to load reminder history.';
          this.changeDetector.markForCheck();
        }
      });
  }

  openWhatsAppReminder(session: any): void {
    if (this.reminderAction && !this.reminderAction.closed) return;
    this.error = '';
    this.success = '';
    try {
      this.reminderAction = this.reminders.openWhatsAppReminder(session, this.timeZone)
        .pipe(takeUntil(this.destroy$))
        .subscribe({
          next: () => {
            this.success = 'WhatsApp opened. Review the message and press Send.';
            this.changeDetector.markForCheck();
          },
          error: error => {
            this.error = error?.error?.message || error?.message || 'Unable to open WhatsApp reminder.';
            this.changeDetector.markForCheck();
          }
        });
    } catch (error: any) {
      this.error = error?.message || 'Unable to open WhatsApp reminder.';
      this.changeDetector.markForCheck();
    }
  }

  reminderStatus(session: any): string {
    return session.reminderStatus || 'Upcoming';
  }

  hasValidReminderPhone(session: any): boolean {
    return Boolean(normalizeIndianMobile(session.client?.phone || ''));
  }

  displayStatus(session: any): string {
    if (session.rescheduled && session.status === 'Scheduled') return 'Rescheduled';
    return session.status === 'Scheduled' ? 'Pending' : session.status;
  }

  private getToday(): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const part = (type: string) => parts.find(item => item.type === type)?.value || '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  private shiftDate(value: string, days: number): string {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
  }

  private validateForm(): string {
    if (!this.form.memberId) return 'Select a client.';
    if (!this.form.title.trim()) return 'Session title is required.';
    if (this.form.title.trim().length > 120) return 'Session title must be 120 characters or fewer.';
    if (!this.isValidDate(this.form.date)) return 'Enter a valid session date.';
    if (!this.isValidTime(this.form.startTime) || !this.isValidTime(this.form.endTime)) {
      return 'Enter valid start and end times.';
    }
    if (this.form.endTime <= this.form.startTime) return 'End time must be later than start time.';
    if (!['none', 'daily', 'weekly', 'custom'].includes(this.form.repeat)) return 'Select a valid repeat option.';
    if (this.form.repeat !== 'none' && this.form.endDate) {
      if (!this.isValidDate(this.form.endDate)) return 'Enter a valid repeat end date.';
      if (this.form.endDate < this.form.date) return 'End date must be on or after the session date.';
    }
    if (this.form.repeat === 'custom' && !this.form.weekdays.length) {
      return 'Select at least one weekday.';
    }
    if (this.editingOccurrence && this.editingScope === 'future'
      && this.form.repeat === 'weekly' && !this.form.weekdays.length) {
      return 'Select at least one weekday.';
    }
    if (this.form.notes.length > 2000) return 'Notes must be 2,000 characters or fewer.';
    return '';
  }

  private isValidDate(value: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return date.getUTCFullYear() === Number(match[1])
      && date.getUTCMonth() + 1 === Number(match[2])
      && date.getUTCDate() === Number(match[3]);
  }

  private isValidTime(value: string): boolean {
    return /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);
  }

  private getDateTimeParts(value: string | Date): { date: string; time: string } {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(value));
    const part = (type: string) => parts.find(item => item.type === type)?.value || '';
    return {
      date: `${part('year')}-${part('month')}-${part('day')}`,
      time: `${part('hour')}:${part('minute')}`
    };
  }
}
