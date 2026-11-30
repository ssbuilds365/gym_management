import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, map, of, Subject, switchMap, takeUntil, timeout, timer } from 'rxjs';
import { MemberService } from '../../services/member';
import { PersonalTrainerService } from '../../services/personal-trainer';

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
  statusFilter = '';
  searchFilter = '';
  showForm = false;
  editingId = '';
  loading = false;
  clientsLoading = false;
  saving = false;
  error = '';
  sessionError = '';
  clientsError = '';
  success = '';
  timeZone = 'Asia/Kolkata';
  form: SessionForm = createEmptyForm();

  private readonly sessionRequests = new Subject<{ filters: SessionFilters; debounce: boolean }>();
  private readonly destroy$ = new Subject<void>();

  constructor(
    private readonly service: PersonalTrainerService,
    private readonly members: MemberService,
    private readonly changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.sessionRequests.pipe(
      switchMap(({ filters, debounce }) => (debounce ? timer(250) : of(0)).pipe(
        switchMap(() => this.service.listSessions(filters.date, filters.status, filters.search).pipe(
          timeout(12000),
          map(response => ({ response })),
          catchError(error => of({ error }))
        ))
      )),
      takeUntil(this.destroy$)
    ).subscribe(result => {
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
        this.sessionError = '';
      }
      this.changeDetector.markForCheck();
    });

    this.load();
    this.loadClients();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  load(): void {
    this.loading = true;
    this.sessionError = '';
    this.sessions = [];
    this.changeDetector.markForCheck();
    this.sessionRequests.next({
      filters: {
        date: this.dateFilter,
        status: this.statusFilter,
        search: this.searchFilter.trim()
      },
      debounce: false
    });
  }

  onSearchChange(): void {
    this.loading = true;
    this.sessionError = '';
    this.sessions = [];
    this.changeDetector.markForCheck();
    this.sessionRequests.next({
      filters: {
        date: this.dateFilter,
        status: this.statusFilter,
        search: this.searchFilter.trim()
      },
      debounce: true
    });
  }

  clearFilters(): void {
    this.dateFilter = '';
    this.statusFilter = '';
    this.searchFilter = '';
    this.load();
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
    const payload: SessionForm = {
      ...this.form,
      title: this.form.title.trim(),
      notes: this.form.notes.trim(),
      weekdays: [...new Set(this.form.weekdays)]
    };
    const request = isEditing
      ? this.service.updateSession(this.editingId, payload)
      : this.service.createSession(payload);

    this.saving = true;
    this.changeDetector.markForCheck();
    request.pipe(timeout(12000)).subscribe({
      next: response => {
        this.saving = false;
        if (!response?.success) {
          this.error = response?.message || 'Unable to save session.';
          this.changeDetector.markForCheck();
          return;
        }
        this.success = isEditing ? 'Session updated.' : 'Session created.';
        this.cancel();
        this.clearFilters();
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
    this.form = {
      memberId: session.memberId?._id || session.memberId,
      title: session.title,
      date: start.date,
      startTime: start.time,
      endTime: end.time,
      repeat: 'none',
      endDate: '',
      weekdays: [],
      notes: session.notes || ''
    };
    this.changeDetector.markForCheck();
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
      next: () => { this.success = 'Schedule paused.'; this.load(); },
      error: error => { this.error = error.error?.message || 'Unable to pause schedule'; this.changeDetector.markForCheck(); }
    });
  }

  resume(session: any): void {
    if (!session.scheduleId) return;
    this.service.resumeSessionSchedule(session.scheduleId).subscribe({
      next: () => { this.success = 'Schedule resumed.'; this.load(); },
      error: error => { this.error = error.error?.message || 'Unable to resume schedule'; this.changeDetector.markForCheck(); }
    });
  }

  deleteSchedule(session: any): void {
    if (!session.scheduleId || !window.confirm('Delete this recurring schedule? Future sessions will be removed.')) return;
    this.service.deleteSessionSchedule(session.scheduleId).subscribe({
      next: () => { this.success = 'Schedule deleted.'; this.load(); },
      error: error => { this.error = error.error?.message || 'Unable to delete schedule'; this.changeDetector.markForCheck(); }
    });
  }

  cancel(): void {
    if (this.saving) return;
    this.showForm = false;
    this.editingId = '';
    this.form = createEmptyForm();
    this.changeDetector.markForCheck();
  }

  trackBySession(_index: number, session: any): string {
    return String(session._id);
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
