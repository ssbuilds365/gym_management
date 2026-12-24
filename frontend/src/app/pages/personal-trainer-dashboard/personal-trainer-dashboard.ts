import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy } from '@angular/core';
import { ChangeDetectorRef, Component, EventEmitter, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { finalize, Observable, Subscription, timeout } from 'rxjs';
import { createWhatsAppUrl } from '../../utils/whatsapp';
import { formatMemberGreeting } from '../../utils/member-greeting';
import { debounceTime, distinctUntilChanged, Subject } from 'rxjs';
import { DashboardService } from '../../services/dashboard';
import { PersonalTrainerReminders, SessionReminderSnapshot } from '../../services/personal-trainer-reminders';
import { PrivateAmount } from '../../shared/private-amount';

const getTrainerDateParts = (): { month: number; year: number } => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    month: 'numeric',
    year: 'numeric'
  }).formatToParts(new Date());
  return {
    month: Number(parts.find(part => part.type === 'month')?.value),
    year: Number(parts.find(part => part.type === 'year')?.value)
  };
};
const INITIAL_TRAINER_DATE = getTrainerDateParts();

type TrainerDashboardModuleItem = { label: string; path: string; icon: string };
type TrainerModuleKpi = TrainerDashboardModuleItem & {
  value: string;
  caption: string;
  loading: boolean;
  error?: string;
};

@Component({
  selector: 'app-personal-trainer-dashboard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, PrivateAmount],
  templateUrl: './personal-trainer-dashboard.html',
  styleUrl: './personal-trainer-dashboard.scss'
})
export class PersonalTrainerDashboard implements OnInit, OnDestroy {
  @Output() navigate = new EventEmitter<string>();
  @Input() trainerName = 'Personal Trainer';
  @Input() moduleItems: TrainerDashboardModuleItem[] = [];
  period = 'month';
  fromDate = '';
  toDate = '';
  summaryLoading = true;
  financialLoading = true;
  sessionsLoading = true;
  plansLoading = true;
  birthdaysLoading = true;
  summaryError = '';
  financialError = '';
  sessionsError = '';
  plansError = '';
  birthdaysError = '';
  pendingSummary: any = null;
  pendingLoading = true;
  pendingError = '';
  summary: any = null;
  moduleOverview: any = null;
  attendanceSummary: any = null;
  attendanceSummaryLoading = true;
  attendanceSummaryError = '';
  financials: any = null;
  upcomingSessions: any[] = [];
  todaySessionsCount: number | null = null;
  expiringPlans: any[] = [];
  expiringSummary: any = null;
  birthdays: any[] = [];
  attendanceQuery = '';
  attendanceLoading = false;
  attendanceSearchLoading = false;
  attendanceCalendarLoading = false;
  attendanceDetailsLoading = false;
  attendanceError = '';
  attendancePerson: any = null;
  attendanceMonth = INITIAL_TRAINER_DATE.month;
  attendanceYear = INITIAL_TRAINER_DATE.year;
  readonly attendanceYears = Array.from({ length: 11 }, (_, index) => INITIAL_TRAINER_DATE.year - index);
  attendanceReport: any = null;
  attendanceCalendar: Array<{ date: string; day: number | null; record: any | null; isToday: boolean } | null> = [];
  attendanceRows: Array<any> = [];
  attendanceSuggestions: any[] = [];
  attendanceSearchOpen = false;
  readonly attendanceWeekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  attendanceSelectedDate: any = null;
  attendancePdfLoading = false;
  private attendanceSearchSubject = new Subject<string>();
  private attendanceSearchRequest?: Subscription;
  private attendanceReportRequest?: Subscription;
  private attendanceSearchSubscription?: Subscription;
  private attendanceSearchSequence = 0;
  private attendanceReportSequence = 0;
  private summaryRequest?: Subscription;
  private attendanceSummaryRequest?: Subscription;
  private financialRequest?: Subscription;
  private sessionsRequest?: Subscription;
  private plansRequest?: Subscription;
  private birthdaysRequest?: Subscription;
  private pendingRequest?: Subscription;
  private refreshSubscription?: Subscription;
  private reminderAction?: Subscription;
  private destroyed = false;
  readonly reminderSnapshot$: Observable<SessionReminderSnapshot>;
  reminderActionMessage = '';

  constructor(
    private readonly service: PersonalTrainerService,
    private readonly dashboardService: DashboardService,
    private readonly changeDetector: ChangeDetectorRef,
    private readonly reminders: PersonalTrainerReminders
  ) {
    this.reminderSnapshot$ = this.reminders.snapshot$;
  }

  ngOnInit(): void {
    this.load();
    this.refreshSubscription = this.dashboardService.refreshRequested$
      .subscribe(() => {
        this.service.invalidateDashboardCache();
        this.loadSummary();
        this.loadAttendanceSummary();
        this.loadFinancials();
        this.loadPendingPayments();
        this.loadExpiringPlans();
        this.loadSessions();
        this.reminders.refresh();
      });
    this.attendanceSearchSubscription = this.attendanceSearchSubject.pipe(
      debounceTime(250),
      distinctUntilChanged()
    ).subscribe(query => this.fetchAttendanceSuggestions(query));
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.summaryRequest?.unsubscribe();
    this.attendanceSummaryRequest?.unsubscribe();
    this.financialRequest?.unsubscribe();
    this.sessionsRequest?.unsubscribe();
    this.plansRequest?.unsubscribe();
    this.birthdaysRequest?.unsubscribe();
    this.pendingRequest?.unsubscribe();
    this.refreshSubscription?.unsubscribe();
    this.attendanceSearchRequest?.unsubscribe();
    this.attendanceReportRequest?.unsubscribe();
    this.attendanceSearchSubscription?.unsubscribe();
    this.reminderAction?.unsubscribe();
  }

  load(): void {
    this.loadSummary();
    this.loadAttendanceSummary();
    this.loadFinancials();
    this.loadSessions();
    this.loadExpiringPlans();
    this.loadBirthdays();
    this.loadPendingPayments();
  }

  loadSummary(): void {
    this.summaryRequest?.unsubscribe();
    this.summaryLoading = true;
    this.summaryError = '';
    const request = this.service.getDashboardSummary()
      .pipe(timeout(12000), finalize(() => {
        this.summaryLoading = false;
        this.markViewForCheck();
      }))
      .subscribe({
        next: response => {
          if (response?.success && response.summary) {
            this.summary = response.summary;
            this.moduleOverview = response.moduleOverview || null;
          } else {
            this.summaryError = response?.message || 'Unable to load member summary.';
          }
        },
        error: error => this.summaryError = error?.name === 'TimeoutError'
          ? 'Member summary timed out.'
          : error.error?.message || 'Unable to load member summary.'
      });
    this.summaryRequest = request;
  }

  loadAttendanceSummary(): void {
    this.attendanceSummaryRequest?.unsubscribe();
    this.attendanceSummaryLoading = true;
    this.attendanceSummaryError = '';
    this.attendanceSummaryRequest = this.service.getDashboardAttendanceSummary()
      .pipe(timeout(12000), finalize(() => {
        this.attendanceSummaryLoading = false;
        this.markViewForCheck();
      }))
      .subscribe({
        next: response => {
          if (response?.success) {
            this.attendanceSummary = response.todayAttendance;
          } else {
            this.attendanceSummaryError = response?.message || 'Unable to load attendance summary.';
          }
        },
        error: error => this.attendanceSummaryError = error?.name === 'TimeoutError'
          ? 'Attendance summary timed out.'
          : error.error?.message || 'Unable to load attendance summary.'
      });
  }

  loadFinancials(): void {
    this.financialRequest?.unsubscribe();
    if (this.period === 'custom' && (!this.fromDate || !this.toDate)) {
      this.financials = null;
      this.financialLoading = false;
      this.financialError = 'Select both custom date values';
      return;
    }
    this.financialLoading = true;
    this.financialError = '';
    const request = this.service.getDashboardFinancials(this.period, this.fromDate, this.toDate, false)
      .pipe(timeout(12000), finalize(() => {
        this.financialLoading = false;
        this.markViewForCheck();
      }))
      .subscribe({
        next: response => {
          if (response?.success && response.financials) {
            this.financials = response.financials;
          } else {
            this.financialError = response?.message || 'Unable to load financial metrics.';
          }
        },
        error: error => this.financialError = error?.name === 'TimeoutError'
          ? 'Financial metrics timed out.'
          : error.error?.message || 'Unable to load financial metrics.'
      });
    this.financialRequest = request;
  }

  loadSessions(): void {
    this.sessionsRequest?.unsubscribe();
    this.sessionsLoading = true;
    this.sessionsError = '';
    const request = this.service.getDashboardSessions()
      .pipe(timeout(12000), finalize(() => {
        this.sessionsLoading = false;
        this.markViewForCheck();
      }))
      .subscribe({
        next: response => {
          if (response?.success) {
            this.upcomingSessions = response.upcomingSessions || [];
            this.todaySessionsCount = Number.isFinite(response.todayCount)
              ? response.todayCount
              : null;
          } else {
            this.todaySessionsCount = null;
            this.sessionsError = response?.message || 'Unable to load upcoming sessions.';
          }
        },
        error: error => {
          this.todaySessionsCount = null;
          this.sessionsError = error?.name === 'TimeoutError'
            ? 'Upcoming sessions timed out.'
            : error.error?.message || 'Unable to load upcoming sessions.';
        }
      });
    this.sessionsRequest = request;
  }

  openSessionReminder(session: any, timeZone = 'Asia/Kolkata'): void {
    if (this.reminderAction && !this.reminderAction.closed) return;
    this.reminderActionMessage = '';
    try {
      this.reminderAction = this.reminders.openWhatsAppReminder(session, timeZone)
        .subscribe({
          next: () => {
            this.reminderActionMessage = 'WhatsApp opened. Review the message and press Send.';
            this.markViewForCheck();
          },
          error: error => {
            this.reminderActionMessage = error?.error?.message || error?.message || 'Unable to open WhatsApp reminder.';
            this.markViewForCheck();
          }
        });
    } catch (error: any) {
      this.reminderActionMessage = error?.message || 'Unable to open WhatsApp reminder.';
      this.markViewForCheck();
    }
  }

  reminderMinutesRemaining(session: any): number {
    return Math.max(1, Math.ceil((new Date(session.startAt).getTime() - Date.now()) / 60000));
  }

  loadExpiringPlans(): void {
    this.plansRequest?.unsubscribe();
    this.plansLoading = true;
    this.plansError = '';
    const request = this.service.getDashboardExpiringPlans()
      .pipe(timeout(12000), finalize(() => {
        this.plansLoading = false;
        this.markViewForCheck();
      }))
      .subscribe({
        next: response => {
          if (response?.success) {
            this.expiringPlans = response.expiringPlans || [];
            this.expiringSummary = response.summary || null;
          } else {
            this.plansError = response?.message || 'Unable to load expiring training plans.';
          }
        },
        error: error => this.plansError = error?.name === 'TimeoutError'
          ? 'Expiring plans timed out.'
          : error.error?.message || 'Unable to load expiring training plans.'
      });
    this.plansRequest = request;
  }

  loadPendingPayments(): void {
    this.pendingRequest?.unsubscribe();
    this.pendingLoading = true;
    this.pendingError = '';
    this.pendingRequest = this.service.getPendingDues({ limit: 1 })
      .pipe(timeout(12000), finalize(() => {
        this.pendingLoading = false;
        this.markViewForCheck();
      }))
      .subscribe({
        next: response => {
          if (response?.success && response.summary) this.pendingSummary = response.summary;
          else this.pendingError = response?.message || 'Unable to load pending payments.';
        },
        error: error => this.pendingError = error.error?.message || 'Unable to load pending payments'
      });
  }

  loadBirthdays(): void {
    this.birthdaysRequest?.unsubscribe();
    this.birthdaysLoading = true;
    this.birthdaysError = '';
    this.birthdaysRequest = this.service.getTodaysBirthdays()
      .pipe(timeout(12000), finalize(() => {
        this.birthdaysLoading = false;
        this.markViewForCheck();
      }))
      .subscribe({
        next: response => {
          if (response?.success) this.birthdays = response.members || [];
          else this.birthdaysError = response?.message || 'Unable to load today\'s birthdays.';
        },
        error: error => this.birthdaysError = error.error?.message || 'Unable to load today\'s birthdays.'
      });
  }

  birthdayWhatsApp(member: any): string {
    const message = `${formatMemberGreeting(member.fullName, member.gender, 'Happy Birthday', '! 🎂🎉')}\n\nWishing you a wonderful year filled with good health, happiness and fitness success.\n\nKeep training, stay strong and keep achieving your goals!\n\nBest wishes,\n${this.trainerName || 'Your Personal Trainer'}`;
    try {
      return createWhatsAppUrl(member.phone, message);
    } catch {
      return '';
    }
  }

  searchAttendance(): void {
    if (!this.attendancePerson) {
      this.searchAttendanceLegacy();
      return;
    }
    this.loadAttendance();
  }

  onAttendanceSearchInput(): void {
    this.attendanceQuery = this.attendanceQuery.trimStart();
    this.attendanceError = '';
    if (this.attendancePerson && this.attendanceQuery.trim() !== this.attendancePerson.name) {
      this.attendancePerson = null;
      this.cancelAttendanceReportRequest();
      this.clearAttendanceReport();
    }
    this.attendanceSearchSubject.next(this.attendanceQuery);
  }

  fetchAttendanceSuggestions(query: string): void {
    if (!query || query.length < 2) {
      this.attendanceSearchRequest?.unsubscribe();
      this.attendanceSearchLoading = false;
      this.attendanceSuggestions = [];
      this.attendanceSearchOpen = false;
      return;
    }
    const requestSequence = ++this.attendanceSearchSequence;
    this.attendanceSearchRequest?.unsubscribe();
    this.attendanceSearchOpen = true;
    this.attendanceSearchLoading = true;
    this.attendanceSearchRequest = this.service.searchPTAttendanceMembers(query)
      .pipe(timeout(12000), finalize(() => {
        if (requestSequence === this.attendanceSearchSequence) {
          this.attendanceSearchLoading = false;
          this.markViewForCheck();
        }
      }))
      .subscribe({
        next: response => {
          if (requestSequence !== this.attendanceSearchSequence) return;
          this.attendanceSuggestions = response?.success ? (response.members || []) : [];
        },
        error: () => {
          if (requestSequence !== this.attendanceSearchSequence) return;
          this.attendanceSuggestions = [];
          this.attendanceError = 'Unable to search clients. Please retry.';
        }
      });
  }

  selectAttendanceMember(member: any): void {
    this.attendancePerson = member;
    this.attendanceQuery = member.name;
    this.attendanceSearchOpen = false;
    this.attendanceSuggestions = [];
    this.attendanceError = '';
    this.cancelAttendanceReportRequest();
    this.clearAttendanceReport();
  }

  searchAttendanceLegacy(): void {
    const query = this.attendanceQuery.trim();
    if (!query) {
      this.attendanceError = 'Enter a client name, member ID or mobile number.';
      return;
    }
    const requestSequence = ++this.attendanceSearchSequence;
    this.attendanceSearchLoading = true;
    this.attendanceError = '';
    this.attendanceSearchRequest?.unsubscribe();
    this.attendanceSearchRequest = this.service.searchPTAttendanceMembers(query)
      .pipe(timeout(12000), finalize(() => {
        if (requestSequence === this.attendanceSearchSequence) {
          this.attendanceSearchLoading = false;
          this.markViewForCheck();
        }
      }))
      .subscribe({
      next: response => {
        if (requestSequence !== this.attendanceSearchSequence) return;
        if (!response?.success) {
          this.attendanceError = response?.message || 'Unable to search clients. Please retry.';
          return;
        }
        const members = response.members || [];
        if (!members.length) {
          this.attendanceError = 'No matching client found.';
          return;
        }
        this.selectAttendanceMember(members[0]);
        this.loadAttendance();
      },
      error: error => {
        this.attendanceError = error?.name === 'TimeoutError'
          ? 'Attendance search timed out. Please retry.'
          : error.error?.message || 'Unable to search client attendance.';
      }
    });
  }

  loadAttendance(): void {
    if (!this.attendancePerson?.id) return;
    const requestSequence = ++this.attendanceReportSequence;
    this.attendanceLoading = true;
    this.attendanceCalendarLoading = true;
    this.attendanceDetailsLoading = true;
    this.attendanceError = '';
    this.clearAttendanceReport();
    this.attendanceReportRequest?.unsubscribe();
    this.attendanceReportRequest = this.service.getPTMemberAttendance(
      this.attendancePerson.id,
      this.attendanceMonth,
      this.attendanceYear
    ).pipe(timeout(12000), finalize(() => {
      if (requestSequence === this.attendanceReportSequence) {
        this.attendanceLoading = false;
        this.attendanceCalendarLoading = false;
        this.attendanceDetailsLoading = false;
        this.markViewForCheck();
      }
    })).subscribe({
      next: response => {
        if (requestSequence !== this.attendanceReportSequence) return;
        if (!response?.success) {
          this.attendanceError = response?.message || 'Unable to load attendance report.';
          return;
        }
        this.attendanceReport = response;
        this.buildAttendanceReportView(response);
      },
      error: error => {
        if (requestSequence !== this.attendanceReportSequence) return;
        this.attendanceError = error?.name === 'TimeoutError'
          ? 'Attendance report timed out. Please retry.'
          : error.error?.message || 'Unable to load attendance report.';
      }
    });
  }

  changeAttendancePeriod(): void {
    this.cancelAttendanceReportRequest();
    this.clearAttendanceReport();
  }

  private cancelAttendanceReportRequest(): void {
    this.attendanceReportSequence += 1;
    this.attendanceReportRequest?.unsubscribe();
    this.attendanceReportRequest = undefined;
    this.attendanceLoading = false;
    this.attendanceCalendarLoading = false;
    this.attendanceDetailsLoading = false;
  }

  private clearAttendanceReport(): void {
    this.attendanceReport = null;
    this.attendanceCalendar = [];
    this.attendanceRows = [];
    this.attendanceSelectedDate = null;
  }

  private buildAttendanceReportView(report: any): void {
    const records = [...(report?.daily || [])].sort((a, b) => a.date.localeCompare(b.date));
    const recordsByDate = new Map(records.map(record => [record.date, record]));
    const first = new Date(Date.UTC(report.year, report.month - 1, 1));
    const mondayOffset = (first.getUTCDay() + 6) % 7;
    const cells: Array<{ date: string; day: number | null; record: any | null; isToday: boolean } | null> =
      Array.from({ length: mondayOffset }, (_, index) => ({
        date: `blank-${index}`,
        day: null,
        record: null,
        isToday: false
      }));
    const todayParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: report.timeZone || 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date()).reduce((parts, item) => {
      if (item.type !== 'literal') parts[item.type] = item.value;
      return parts;
    }, {} as Record<string, string>);
    const today = `${todayParts['year']}-${todayParts['month']}-${todayParts['day']}`;
    const daysInMonth = new Date(Date.UTC(report.year, report.month, 0)).getUTCDate();
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = `${report.year}-${String(report.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      cells.push({
        date,
        day,
        record: recordsByDate.get(date) || null,
        isToday: date === today
      });
    }
    while (cells.length % 7 !== 0) cells.push(null);
    this.attendanceCalendar = cells;
    this.attendanceRows = records.map(record => ({
      ...record,
      dayName: new Intl.DateTimeFormat('en-IN', {
        weekday: 'long',
        timeZone: 'UTC'
      }).format(new Date(`${record.date}T00:00:00.000Z`)),
      totalHoursLabel: record.checkIn && !record.checkOut
        ? 'In progress'
        : this.durationLabel(record.durationMinutes ?? record.workingMinutes)
    }));
  }

  private durationLabel(minutes: number | null): string {
    if (minutes === null || minutes === undefined) return '—';
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return hours ? `${hours}h ${remainingMinutes}m` : `${remainingMinutes}m`;
  }

  private attendanceTimeLabel(value: string | Date | null): string {
    if (!value) return '-';
    return new Intl.DateTimeFormat('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: this.attendanceReport?.timeZone || 'Asia/Kolkata'
    }).format(new Date(value));
  }

  private markViewForCheck(): void {
    if (!this.destroyed) this.changeDetector.markForCheck();
  }

  trackAttendanceCell(index: number, cell: { date: string } | null): string {
    return cell?.date || `blank-${index}`;
  }

  trackAttendanceRow(_index: number, row: { date: string }): string {
    return row.date;
  }

  trackAttendanceSuggestion(_index: number, member: { id: string }): string {
    return member.id;
  }

  selectAttendanceDate(record: any): void {
    if (record) this.attendanceSelectedDate = record;
  }

  async downloadAttendancePdf(): Promise<void> {
    if (!this.attendanceReport) return;
    this.attendancePdfLoading = true;
    this.attendanceError = '';
    try {
      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
      let y = 18;
      pdf.setFillColor(23, 37, 84);
      pdf.rect(0, 0, 210, 34, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFontSize(16);
      pdf.text('SS FITNESS MANAGER', 16, 15);
      pdf.setFontSize(11);
      pdf.text(this.attendanceReport.businessName || 'Personal Trainer', 16, 25);
      pdf.setTextColor(20, 20, 20);
      y = 44;
      pdf.setFontSize(14);
      pdf.text('Member Attendance Report', 16, y);
      y += 10;
      pdf.setFontSize(10);
      const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' })
        .format(new Date(Date.UTC(this.attendanceYear, this.attendanceMonth - 1, 15)));
      const rows = [
        ['Member', this.attendanceReport.person.name],
        ['Member ID', this.attendanceReport.person.publicId],
        ['Phone', this.attendanceReport.person.contactNumber],
        ['Trainer', this.attendanceReport.trainerName],
        ['Period', `${monthName} ${this.attendanceYear}`],
        ['Present Days', String(this.attendanceReport.summary.presentDays)],
        ['Absent Days', String(this.attendanceReport.summary.absentDays)],
        ['Total Attendance', String(this.attendanceReport.summary.totalAttendanceRecords)],
        ['Attendance %', `${this.attendanceReport.summary.attendancePercentage}%`],
        ['Working Hours', this.attendanceReport.summary.totalWorkingHours ?? 'Unavailable']
      ];
      rows.forEach(([label, value]) => {
        pdf.setFont('helvetica', 'bold');
        pdf.text(String(label), 16, y);
        pdf.setFont('helvetica', 'normal');
        pdf.text(String(value), 55, y);
        y += 7;
      });
      y += 4;
      pdf.setFont('helvetica', 'bold');
      pdf.text('Date', 16, y);
      pdf.text('Check-in', 48, y);
      pdf.text('Check-out', 78, y);
      pdf.text('Status', 112, y);
      pdf.text('Duration', 150, y);
      y += 6;
      pdf.setFont('helvetica', 'normal');
      for (const record of this.attendanceReport.daily || []) {
        if (y > 280) { pdf.addPage(); y = 18; }
        pdf.text(record.date, 16, y);
        pdf.text(this.attendanceTimeLabel(record.checkIn), 48, y);
        pdf.text(this.attendanceTimeLabel(record.checkOut), 78, y);
        pdf.text(record.status, 112, y);
        pdf.text(record.workingMinutes ? `${record.workingMinutes} min` : '-', 150, y);
        y += 5;
      }
      pdf.save(`Attendance-${this.attendanceReport.person.publicId}-${this.attendanceYear}-${String(this.attendanceMonth).padStart(2, '0')}.pdf`);
    } catch {
      this.attendanceError = 'Unable to load the PDF generator. Please retry.';
    } finally {
      this.attendancePdfLoading = false;
      this.markViewForCheck();
    }
  }

  printAttendanceReport(): void {
    if (!this.attendanceReport) return;
    const popup = window.open('', '_blank', 'width=900,height=900');
    if (!popup) {
      this.attendanceError = 'Please allow pop-ups to print the attendance report.';
      return;
    }
    const rows = (this.attendanceReport.daily || []).map((record: any) =>
      `<tr><td>${record.date}</td><td>${this.attendanceTimeLabel(record.checkIn)}</td><td>${this.attendanceTimeLabel(record.checkOut)}</td><td>${record.status}</td><td>${record.workingMinutes ? record.workingMinutes + ' min' : '-'}</td></tr>`
    ).join('');
    popup.document.write(`<!doctype html><html><head><title>Attendance Report</title><style>body{font-family:Arial;padding:24px}h1{color:#172554}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:8px;text-align:left}.summary{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}.summary div{border:1px solid #ddd;padding:12px}@media print{.no-print{display:none}@page{margin:14mm}}</style></head><body><h1>SS FITNESS MANAGER</h1><h2>Member Attendance Report</h2><p>${this.attendanceReport.person.name} · ${this.attendanceReport.person.publicId} · ${this.attendanceReport.person.contactNumber}</p><p>${this.attendanceMonth}/${this.attendanceYear}</p><div class="summary"><div>Present<br><strong>${this.attendanceReport.summary.presentDays}</strong></div><div>Absent<br><strong>${this.attendanceReport.summary.absentDays}</strong></div><div>Total<br><strong>${this.attendanceReport.summary.totalAttendanceRecords}</strong></div><div>Percentage<br><strong>${this.attendanceReport.summary.attendancePercentage}%</strong></div></div><table><thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th><th>Status</th><th>Duration</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
    popup.document.close();
    popup.focus();
    popup.print();
  }

  sendAttendanceReportWhatsApp(): void {
    if (!this.attendanceReport) return;
    const person = this.attendanceReport.person;
    const message = `${formatMemberGreeting(person.name, person.gender)}\n\nPlease find your attendance summary for ${this.attendanceMonth}/${this.attendanceYear}.\n\nPresent Days: ${this.attendanceReport.summary.presentDays}\nAbsent Days: ${this.attendanceReport.summary.absentDays}\nAttendance Percentage: ${this.attendanceReport.summary.attendancePercentage}%\n\nBest wishes,\n${this.trainerName || 'Your Personal Trainer'}\n\nPlease download your report separately if needed.`;
    try {
      window.open(createWhatsAppUrl(person.contactNumber, message), '_blank', 'noopener');
    } catch {
      this.attendanceError = 'This member does not have a valid mobile number.';
    }
  }

  currency(value: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    }).format(Number(value) || 0);
  }

  get currentMonthExpenseValue(): number | null {
    const value = this.financials?.monthlyExpenses;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  get moduleOverviewCards(): TrainerModuleKpi[] {
    const formattedCount = (value: unknown): string =>
      typeof value === 'number' && Number.isFinite(value)
        ? value.toLocaleString('en-IN')
        : '—';
    const unavailable = 'Live metric unavailable';
    const metrics: Record<string, Omit<TrainerModuleKpi, keyof TrainerDashboardModuleItem>> = {
      attendance: {
        value: this.attendanceSummaryLoading || this.attendanceSummaryError
          ? '—'
          : formattedCount(this.attendanceSummary),
        caption: 'Clients checked in today',
        loading: this.attendanceSummaryLoading,
        error: this.attendanceSummaryError || undefined
      },
      enquiries: {
        value: this.summaryLoading || this.summaryError
          ? '—'
          : formattedCount(this.moduleOverview?.activeEnquiries),
        caption: 'Open enquiries',
        loading: this.summaryLoading,
        error: this.summaryError || undefined
      },
      sessions: {
        value: this.sessionsLoading || this.sessionsError
          ? '—'
          : formattedCount(this.todaySessionsCount),
        caption: 'Scheduled sessions today',
        loading: this.sessionsLoading,
        error: this.sessionsError || undefined
      },
      feedback: {
        value: this.summaryLoading || this.summaryError
          ? '—'
          : formattedCount(this.moduleOverview?.totalFeedback),
        caption: 'Feedback received',
        loading: this.summaryLoading,
        error: this.summaryError || undefined
      },
      notes: {
        value: this.summaryLoading || this.summaryError
          ? '—'
          : formattedCount(this.moduleOverview?.totalNotes),
        caption: 'Saved notes',
        loading: this.summaryLoading,
        error: this.summaryError || undefined
      },
      settings: {
        value: this.summaryLoading || this.summaryError
          ? '—'
          : this.moduleOverview?.settings?.status || '—',
        caption: this.summaryLoading || this.summaryError
          ? unavailable
          : this.moduleOverview?.settings?.businessName || unavailable,
        loading: this.summaryLoading,
        error: this.summaryError || undefined
      }
    };
    const representedByExistingKpis = new Set([
      'dashboard',
      'members',
      'payments',
      'pending-payments',
      'expenses',
      'reports',
      'expiring-plans'
    ]);

    return this.moduleItems
      .filter(item => !representedByExistingKpis.has(item.path) && metrics[item.path])
      .map(item => ({ ...item, ...metrics[item.path] }));
  }

  navigateForFinancial(title: string): void {
    const moduleByMetric: Record<string, string> = {
      'Today Collection': 'Collect Payment',
      'Weekly Collection': 'Collect Payment',
      'Monthly Collection': 'Collect Payment',
      'Monthly Expenses': 'Expense Tracker',
      'Monthly Profit': 'Reports & Analytics',
      'Pending Amount': 'Pending Payments'
    };
    const label = moduleByMetric[title];
    if (label) this.navigate.emit(label);
  }

  remainingLabel(days: number): string {
    return days <= 0 ? 'Expires Today' : `${days} ${days === 1 ? 'Day' : 'Days'} Left`;
  }
}
