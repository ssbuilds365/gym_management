import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { finalize, Subscription, timeout } from 'rxjs';
import { createWhatsAppUrl } from '../../utils/global-message';
import { debounceTime, distinctUntilChanged, Subject } from 'rxjs';
import { DashboardService } from '../../services/dashboard';

@Component({
  selector: 'app-personal-trainer-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-dashboard.html',
  styleUrl: './personal-trainer-dashboard.scss'
})
export class PersonalTrainerDashboard implements OnInit, OnDestroy {
  @Output() navigate = new EventEmitter<string>();
  @Input() trainerName = 'Personal Trainer';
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
  attendanceSummary: any = null;
  attendanceSummaryLoading = true;
  attendanceSummaryError = '';
  financials: any = null;
  upcomingSessions: any[] = [];
  expiringPlans: any[] = [];
  expiringSummary: any = null;
  birthdays: any[] = [];
  attendanceQuery = '';
  attendanceLoading = false;
  attendanceError = '';
  attendancePerson: any = null;
  attendanceMonth = new Date().getMonth() + 1;
  attendanceYear = new Date().getFullYear();
  attendanceReport: any = null;
  attendanceSuggestions: any[] = [];
  attendanceSearchOpen = false;
  readonly attendanceWeekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  attendanceSelectedDate: any = null;
  attendancePdfLoading = false;
  private attendanceSearchSubject = new Subject<string>();
  private attendanceSearchRequest?: Subscription;
  private attendanceReportRequest?: Subscription;
  private attendanceSearchSubscription?: Subscription;
  private summaryRequest?: Subscription;
  private attendanceSummaryRequest?: Subscription;
  private financialRequest?: Subscription;
  private sessionsRequest?: Subscription;
  private plansRequest?: Subscription;
  private birthdaysRequest?: Subscription;
  private pendingRequest?: Subscription;
  private refreshSubscription?: Subscription;

  constructor(
    private readonly service: PersonalTrainerService,
    private readonly dashboardService: DashboardService
  ) {}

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
      });
    this.attendanceSearchSubscription = this.attendanceSearchSubject.pipe(
      debounceTime(250),
      distinctUntilChanged()
    ).subscribe(query => this.fetchAttendanceSuggestions(query));
  }

  ngOnDestroy(): void {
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
    this.summary = null;
    const request = this.service.getDashboardSummary()
      .pipe(timeout(12000), finalize(() => this.summaryLoading = false))
      .subscribe({
        next: response => {
          if (response?.success && response.summary) {
            this.summary = response.summary;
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
    this.attendanceSummary = null;
    this.attendanceSummaryLoading = true;
    this.attendanceSummaryError = '';
    this.attendanceSummaryRequest = this.service.getDashboardAttendanceSummary()
      .pipe(timeout(12000), finalize(() => this.attendanceSummaryLoading = false))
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
    this.financials = null;
    const request = this.service.getDashboardFinancials(this.period, this.fromDate, this.toDate, false)
      .pipe(timeout(12000), finalize(() => this.financialLoading = false))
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
      .pipe(timeout(12000), finalize(() => this.sessionsLoading = false))
      .subscribe({
        next: response => this.upcomingSessions = response?.success ? (response.upcomingSessions || []) : [],
        error: error => this.sessionsError = error?.name === 'TimeoutError'
          ? 'Upcoming sessions timed out.'
          : error.error?.message || 'Unable to load upcoming sessions.'
      });
    this.sessionsRequest = request;
  }

  loadExpiringPlans(): void {
    this.plansRequest?.unsubscribe();
    this.plansLoading = true;
    this.plansError = '';
    const request = this.service.getDashboardExpiringPlans()
      .pipe(timeout(12000), finalize(() => this.plansLoading = false))
      .subscribe({
        next: response => {
          this.expiringPlans = response?.success ? (response.expiringPlans || []) : [];
          this.expiringSummary = response?.summary || null;
        },
        error: error => this.plansError = error?.name === 'TimeoutError'
          ? 'Expiring plans timed out.'
          : error.error?.message || 'Unable to load expiring training plans.'
      });
    this.plansRequest = request;
  }

  loadPendingPayments(): void {
    this.pendingRequest?.unsubscribe();
    this.pendingSummary = null;
    this.pendingLoading = true;
    this.pendingError = '';
    this.pendingRequest = this.service.getPendingDues({ limit: 1 })
      .pipe(timeout(12000), finalize(() => this.pendingLoading = false))
      .subscribe({
        next: response => this.pendingSummary = response.summary || null,
        error: error => this.pendingError = error.error?.message || 'Unable to load pending payments'
      });
  }

  loadBirthdays(): void {
    this.birthdaysRequest?.unsubscribe();
    this.birthdaysLoading = true;
    this.birthdaysError = '';
    this.birthdaysRequest = this.service.getTodaysBirthdays()
      .pipe(timeout(12000), finalize(() => this.birthdaysLoading = false))
      .subscribe({
        next: response => this.birthdays = response?.success ? (response.members || []) : [],
        error: error => this.birthdaysError = error.error?.message || 'Unable to load today\'s birthdays.'
      });
  }

  birthdayWhatsApp(member: any): string {
    const message = `Happy Birthday ${member.fullName}! 🎂🎉\n\nWishing you a wonderful year filled with good health, happiness and fitness success.\n\nKeep training, stay strong and keep achieving your goals!\n\nBest wishes,\n${this.trainerName || 'Your Personal Trainer'}`;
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
    this.attendanceSearchSubject.next(this.attendanceQuery);
  }

  fetchAttendanceSuggestions(query: string): void {
    if (!query || query.length < 2) {
      this.attendanceSuggestions = [];
      this.attendanceSearchOpen = false;
      return;
    }
    this.attendanceSearchRequest?.unsubscribe();
    this.attendanceSearchOpen = true;
    this.attendanceSearchRequest = this.service.searchPTAttendanceMembers(query)
      .pipe(timeout(12000))
      .subscribe({
        next: response => {
          this.attendanceSuggestions = response?.success ? (response.members || []) : [];
        },
        error: () => {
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
    this.loadAttendance();
  }

  searchAttendanceLegacy(): void {
    const query = this.attendanceQuery.trim();
    if (!query) {
      this.attendanceError = 'Enter a client name, member ID or mobile number.';
      return;
    }
    this.attendanceLoading = true;
    this.attendanceError = '';
    this.attendanceSearchRequest?.unsubscribe();
    this.attendanceSearchRequest = this.service.searchPTAttendanceMembers(query)
      .pipe(timeout(12000))
      .subscribe({
      next: response => {
        const members = response?.members || [];
        if (!members.length) {
          this.attendanceLoading = false;
          this.attendanceError = 'No matching client found.';
          return;
        }
        this.selectAttendanceMember(members[0]);
      },
      error: error => {
        this.attendanceLoading = false;
        this.attendanceError = error?.name === 'TimeoutError'
          ? 'Attendance search timed out. Please retry.'
          : error.error?.message || 'Unable to search client attendance.';
      }
    });
  }

  loadAttendance(): void {
    if (!this.attendancePerson?.id) return;
    this.attendanceLoading = true;
    this.attendanceError = '';
    this.attendanceReportRequest?.unsubscribe();
    this.attendanceReportRequest = this.service.getPTMemberAttendance(
      this.attendancePerson.id,
      this.attendanceMonth,
      this.attendanceYear
    ).pipe(timeout(12000)).subscribe({
      next: response => { this.attendanceLoading = false; this.attendanceReport = response; },
      error: error => {
        this.attendanceLoading = false;
        this.attendanceError = error?.name === 'TimeoutError'
          ? 'Attendance report timed out. Please retry.'
          : error.error?.message || 'Unable to load attendance report.';
      }
    });
  }

  changeAttendancePeriod(): void {
    if (this.attendancePerson) this.loadAttendance();
  }

  get attendanceCalendar(): Array<any | null> {
    if (!this.attendanceReport?.daily?.length) return [];
    const first = new Date(Date.UTC(this.attendanceYear, this.attendanceMonth - 1, 1));
    const mondayOffset = (first.getUTCDay() + 6) % 7;
    const cells: Array<any | null> = Array.from({ length: mondayOffset }, () => null);
    for (const record of this.attendanceReport.daily) {
      cells.push(record);
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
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
      const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long' }).format(new Date(this.attendanceYear, this.attendanceMonth - 1, 1));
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
        pdf.text(record.checkIn ? new Date(record.checkIn).toLocaleTimeString('en-IN') : '-', 48, y);
        pdf.text(record.checkOut ? new Date(record.checkOut).toLocaleTimeString('en-IN') : '-', 78, y);
        pdf.text(record.status, 112, y);
        pdf.text(record.workingMinutes ? `${record.workingMinutes} min` : '-', 150, y);
        y += 5;
      }
      pdf.save(`Attendance-${this.attendanceReport.person.publicId}-${this.attendanceYear}-${String(this.attendanceMonth).padStart(2, '0')}.pdf`);
    } catch {
      this.attendanceError = 'Unable to load the PDF generator. Please retry.';
    } finally {
      this.attendancePdfLoading = false;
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
      `<tr><td>${record.date}</td><td>${record.checkIn ? new Date(record.checkIn).toLocaleTimeString('en-IN') : '-'}</td><td>${record.checkOut ? new Date(record.checkOut).toLocaleTimeString('en-IN') : '-'}</td><td>${record.status}</td><td>${record.workingMinutes ? record.workingMinutes + ' min' : '-'}</td></tr>`
    ).join('');
    popup.document.write(`<!doctype html><html><head><title>Attendance Report</title><style>body{font-family:Arial;padding:24px}h1{color:#172554}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:8px;text-align:left}.summary{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}.summary div{border:1px solid #ddd;padding:12px}@media print{.no-print{display:none}@page{margin:14mm}}</style></head><body><h1>SS FITNESS MANAGER</h1><h2>Member Attendance Report</h2><p>${this.attendanceReport.person.name} · ${this.attendanceReport.person.publicId} · ${this.attendanceReport.person.contactNumber}</p><p>${this.attendanceMonth}/${this.attendanceYear}</p><div class="summary"><div>Present<br><strong>${this.attendanceReport.summary.presentDays}</strong></div><div>Absent<br><strong>${this.attendanceReport.summary.absentDays}</strong></div><div>Total<br><strong>${this.attendanceReport.summary.totalAttendanceRecords}</strong></div><div>Percentage<br><strong>${this.attendanceReport.summary.attendancePercentage}%</strong></div></div><table><thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th><th>Status</th><th>Duration</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
    popup.document.close();
    popup.focus();
    popup.print();
  }

  sendAttendanceReportWhatsApp(): void {
    if (!this.attendanceReport) return;
    const person = this.attendanceReport.person;
    const message = `Hello ${person.name},\n\nPlease find your attendance summary for ${this.attendanceMonth}/${this.attendanceYear}.\n\nPresent Days: ${this.attendanceReport.summary.presentDays}\nAbsent Days: ${this.attendanceReport.summary.absentDays}\nAttendance Percentage: ${this.attendanceReport.summary.attendancePercentage}%\n\nBest wishes,\n${this.trainerName || 'Your Personal Trainer'}\n\nPlease download your report separately if needed.`;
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

  remainingLabel(days: number): string {
    return days <= 0 ? 'Expires Today' : `${days} ${days === 1 ? 'Day' : 'Days'} Left`;
  }
}
