import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { DashboardService } from '../../services/dashboard';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerReminders } from '../../services/personal-trainer-reminders';
import { PersonalTrainerDashboard } from './personal-trainer-dashboard';

describe('PersonalTrainerDashboard overview', () => {
  let fixture: ComponentFixture<PersonalTrainerDashboard>;
  let component: PersonalTrainerDashboard;
  let summaryResponse: Subject<any>;
  let financialResponse: Subject<any>;
  let pendingResponse: Subject<any>;
  let attendanceReportResponse: Subject<any>;
  let financialRequest: ReturnType<typeof vi.fn>;
  let attendanceReportRequest: ReturnType<typeof vi.fn>;
  let dashboardSummaryRequest: ReturnType<typeof vi.fn>;
  let attendanceSummaryRequest: ReturnType<typeof vi.fn>;
  let sessionsRequest: ReturnType<typeof vi.fn>;
  let expiringPlansRequest: ReturnType<typeof vi.fn>;
  let birthdaysRequest: ReturnType<typeof vi.fn>;
  let pendingDuesRequest: ReturnType<typeof vi.fn>;
  let reminderSnapshot: BehaviorSubject<any>;
  let openReminderRequest: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    summaryResponse = new Subject<any>();
    financialResponse = new Subject<any>();
    pendingResponse = new Subject<any>();
    attendanceReportResponse = new Subject<any>();
    financialRequest = vi.fn().mockReturnValue(financialResponse);
    attendanceReportRequest = vi.fn().mockReturnValue(attendanceReportResponse);
    dashboardSummaryRequest = vi.fn().mockReturnValue(summaryResponse);
    attendanceSummaryRequest = vi.fn().mockReturnValue(of({ success: true, todayAttendance: 0 }));
    sessionsRequest = vi.fn().mockReturnValue(of({ success: true, todayCount: 2, upcomingSessions: [] }));
    expiringPlansRequest = vi.fn().mockReturnValue(of({ success: true, expiringPlans: [] }));
    birthdaysRequest = vi.fn().mockReturnValue(of({ success: true, members: [] }));
    pendingDuesRequest = vi.fn().mockReturnValue(pendingResponse);
    reminderSnapshot = new BehaviorSubject({ reminders: [], error: '' });
    openReminderRequest = vi.fn().mockReturnValue(of({ success: true }));
    const reminderService = {
      snapshot$: reminderSnapshot.asObservable(),
      refresh: vi.fn(),
      openWhatsAppReminder: openReminderRequest
    };
    const service = {
      getDashboardSummary: dashboardSummaryRequest,
      getDashboardAttendanceSummary: attendanceSummaryRequest,
      getDashboardFinancials: financialRequest,
      getDashboardSessions: sessionsRequest,
      getDashboardExpiringPlans: expiringPlansRequest,
      getTodaysBirthdays: birthdaysRequest,
      getPendingDues: pendingDuesRequest,
      searchPTAttendanceMembers: vi.fn().mockReturnValue(of({ success: true, members: [] })),
      getPTMemberAttendance: attendanceReportRequest,
      invalidateDashboardCache: vi.fn()
    };

    await TestBed.configureTestingModule({
      imports: [PersonalTrainerDashboard],
      providers: [
        { provide: PersonalTrainerService, useValue: service },
        { provide: PersonalTrainerReminders, useValue: reminderService },
        { provide: DashboardService, useValue: { refreshRequested$: new Subject<void>() } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(PersonalTrainerDashboard);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders the overview immediately and updates members independently of financial results', () => {
    const initialText = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(initialText).toContain('Your Personal Training Business at a Glance');
    expect(initialText).toContain('Collection period');
    expect(initialText).toContain('Add New Member');
    expect(dashboardSummaryRequest).toHaveBeenCalledTimes(1);
    expect(attendanceSummaryRequest).toHaveBeenCalledTimes(1);
    expect(financialRequest).toHaveBeenCalledWith('month', '', '', false);
    expect(sessionsRequest).toHaveBeenCalledTimes(1);
    expect(expiringPlansRequest).toHaveBeenCalledTimes(1);
    expect(birthdaysRequest).toHaveBeenCalledTimes(1);
    expect(pendingDuesRequest).toHaveBeenCalledWith({ limit: 1 });

    const changeDetector = (component as unknown as {
      changeDetector: { markForCheck: () => void };
    }).changeDetector;
    const markForCheck = vi.spyOn(changeDetector, 'markForCheck');
    summaryResponse.next({ success: true, summary: { totalMembers: 8, activeMembers: 6 } });
    summaryResponse.complete();
    expect(markForCheck).toHaveBeenCalled();
    fixture.detectChanges();

    const updatedText = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(updatedText).toContain('Total Members');
    expect(updatedText).toContain('8');
    expect(updatedText).toContain('Active Members');
    expect(component.financialLoading).toBe(true);
    expect(updatedText).not.toContain('₹0.00');
  });

  it('masks Personal Trainer dashboard amounts by default without changing non-financial KPIs', () => {
    component.summary = { totalMembers: 8, activeMembers: 6 };
    component.summaryLoading = false;
    component.summaryError = '';
    component.financials = {
      monthlyRevenue: 12345.5,
      todayCollection: 1000,
      weeklyCollection: 2500,
      monthlyCollection: 3000,
      monthlyExpenses: 250,
      monthlyProfit: 2750
    };
    component.financialLoading = false;
    component.financialError = '';
    component.pendingSummary = {
      totalOutstanding: 480,
      unpaidCount: 2,
      partialCount: 1,
      overdueCount: 1,
      memberCount: 3
    };
    component.pendingLoading = false;
    component.pendingError = '';
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const amountValues = Array.from(element.querySelectorAll<HTMLElement>('.privacy-amount-value'));
    expect(amountValues).toHaveLength(10);
    expect(amountValues.every(value => value.textContent?.trim().includes('•••'))).toBe(true);
    expect(element.querySelector('.summary-grid')?.textContent).toContain('8');
    expect(element.querySelector('.summary-grid')?.textContent).toContain('6');
    expect(element.querySelector('.premium-status-grid')?.textContent).toContain('2');
    expect(element.querySelector('.premium-status-grid')?.textContent).toContain('3');

    const financialCalls = financialRequest.mock.calls.length;
    const pendingCalls = pendingDuesRequest.mock.calls.length;
    const navigate = vi.spyOn(component.navigate, 'emit');
    const collectedAmountToggle = element.querySelector('.summary-grid .privacy-amount-toggle') as HTMLButtonElement;
    collectedAmountToggle.click();
    fixture.detectChanges();

    expect(amountValues[0].textContent?.trim()).toBe('₹12,345.50');
    expect(amountValues.slice(1).every(value => value.textContent?.trim().includes('•••'))).toBe(true);
    expect(financialRequest).toHaveBeenCalledTimes(financialCalls);
    expect(pendingDuesRequest).toHaveBeenCalledTimes(pendingCalls);
    expect(navigate).not.toHaveBeenCalled();

    collectedAmountToggle.click();
    fixture.detectChanges();
    expect(amountValues[0].textContent?.trim()).toContain('•••');
  });

  it('uses the existing financial response for the Total Expenses card and preserves its route and privacy toggle', () => {
    component.financials = { monthlyExpenses: 12500 };
    component.financialLoading = false;
    component.financialError = '';
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const expensesCard = Array.from(element.querySelectorAll<HTMLElement>('.module-kpi-card'))
      .find(card => card.querySelector('.module-kpi-name')?.textContent?.trim() === 'Total Expenses');
    const amount = expensesCard?.querySelector('.privacy-amount-value');
    const toggle = expensesCard?.querySelector('.privacy-amount-toggle') as HTMLButtonElement;
    const navigate = vi.spyOn(component.navigate, 'emit');
    const financialCalls = financialRequest.mock.calls.length;

    expect(amount?.textContent?.trim()).toBe('₹ ••••••');
    toggle.click();
    fixture.detectChanges();
    expect(expensesCard?.querySelector('.privacy-amount-value')?.textContent?.trim()).toBe('₹12,500.00');
    expect(navigate).not.toHaveBeenCalled();
    expect(financialRequest).toHaveBeenCalledTimes(financialCalls);

    expensesCard?.click();
    expect(navigate).toHaveBeenCalledWith('Expense Tracker');
  });

  it('reveals a real zero expense total as ₹0.00', () => {
    component.financials = { monthlyExpenses: 0 };
    component.financialLoading = false;
    component.financialError = '';
    fixture.detectChanges();

    const card = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.module-kpi-card'))
      .find(item => item.querySelector('.module-kpi-name')?.textContent?.trim() === 'Total Expenses');
    const toggle = card?.querySelector('.privacy-amount-toggle') as HTMLButtonElement;
    expect(card?.querySelector('.privacy-amount-value')?.textContent?.trim()).toBe('₹ ••••••');

    toggle.click();
    fixture.detectChanges();
    expect(card?.querySelector('.privacy-amount-value')?.textContent?.trim()).toBe('₹0.00');
  });

  it('shows Collect Payment below Add New Member and emits its navigation label', () => {
    const buttons = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.pt-dashboard-actions button')
    );
    const navigate = vi.spyOn(component.navigate, 'emit');

    expect(buttons.map(button => button.textContent?.trim())).toEqual([
      '+ Add New Member',
      '₹ Collect Payment'
    ]);

    buttons[0].click();
    buttons[1].click();
    expect(navigate).toHaveBeenNthCalledWith(1, 'Members');
    expect(navigate).toHaveBeenNthCalledWith(2, 'Collect Payment');
  });

  it('keeps the four summary cards first and places the six financial cards at the start of Module Overview', () => {
    const element = fixture.nativeElement as HTMLElement;
    const summaryGrid = element.querySelector('.pt-dashboard > .summary-grid');
    const moduleOverview = element.querySelector('.pt-dashboard > .module-overview');
    const financialGrid = moduleOverview?.querySelector('.financial-grid');
    const summaryLabels = Array.from(element.querySelectorAll('.summary-grid article > span'))
      .map(label => label.textContent?.trim());
    const financialLabels = Array.from(element.querySelectorAll('.financial-grid .financial-kpi-card > span:nth-of-type(2)'))
      .map(label => label.textContent?.trim());

    expect(summaryLabels).toEqual(['Total Members', 'Active Members', 'Total Collected', 'Pending Fees']);
    expect(financialLabels).toEqual([
      'Today Collection',
      'Weekly Collection',
      'Monthly Collection',
      'Monthly Expenses',
      'Monthly Profit',
      'Pending Amount'
    ]);
    expect(summaryGrid?.nextElementSibling).toBe(moduleOverview);
    expect(moduleOverview?.querySelector('.module-overview-heading h3')?.textContent?.trim()).toBe('Module Overview');
    expect(moduleOverview?.firstElementChild?.nextElementSibling).toBe(financialGrid);
    expect(element.querySelectorAll('.summary-grid article')).toHaveLength(4);
    expect(element.querySelectorAll('.financial-grid article')).toHaveLength(6);
  });

  it('builds role-specific KPI cards from live dashboard data and routes them through existing module labels', () => {
    component.moduleItems = [
      { label: 'Dashboard', path: 'dashboard', icon: '⌂' },
      { label: 'Members', path: 'members', icon: '♙' },
      { label: 'Attendance', path: 'attendance', icon: '◷' },
      { label: 'Collect Payment', path: 'payments', icon: '₹' },
      { label: 'Pending Payments', path: 'pending-payments', icon: '!' },
      { label: 'Expense Tracker', path: 'expenses', icon: '₹' },
      { label: 'Enquiry Management', path: 'enquiries', icon: '◎' },
      { label: 'Upcoming Sessions', path: 'sessions', icon: '◷' },
      { label: 'Expiring Training Plans', path: 'expiring-plans', icon: '!' },
      { label: 'Feedback Receive', path: 'feedback', icon: '★' },
      { label: 'Notes', path: 'notes', icon: '▤' },
      { label: 'Reports & Analytics', path: 'reports', icon: '▥' },
      { label: 'Settings', path: 'settings', icon: '⚙' }
    ];
    summaryResponse.next({
      success: true,
      summary: { totalMembers: 8, activeMembers: 6 },
      moduleOverview: {
        activeEnquiries: 4,
        totalNotes: 9,
        totalFeedback: 3,
        settings: { businessName: 'Trainer Studio', status: 'Active' }
      }
    });
    summaryResponse.complete();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const cards = Array.from(element.querySelectorAll<HTMLElement>('.module-kpi-card'));
    expect(cards.map(card => card.querySelector('.module-kpi-name')?.textContent?.trim())).toEqual([
      'Total Expenses',
      'Attendance',
      'Enquiry Management',
      'Upcoming Sessions',
      'Feedback Receive',
      'Notes',
      'Settings'
    ]);
    expect(cards.map(card => card.querySelector('strong')?.textContent?.trim())).toEqual([
      undefined,
      '0',
      '4',
      '2',
      '3',
      '9',
      'Active'
    ]);

    const navigate = vi.spyOn(component.navigate, 'emit');
    Array.from(element.querySelectorAll<HTMLElement>('.summary-grid .summary-kpi-card')).forEach(card => card.click());
    cards.forEach(card => card.click());
    Array.from(element.querySelectorAll<HTMLElement>('.financial-grid .financial-kpi-card')).forEach(card => card.click());
    Array.from(element.querySelectorAll<HTMLElement>('.pt-action-grid .premium-dashboard-card')).forEach(card => card.click());
    expect(navigate.mock.calls.map(([label]) => label)).toEqual([
      'Members',
      'Members',
      'Collect Payment',
      'Pending Payments',
      'Expense Tracker',
      'Attendance',
      'Enquiry Management',
      'Upcoming Sessions',
      'Feedback Receive',
      'Notes',
      'Settings',
      'Collect Payment',
      'Collect Payment',
      'Collect Payment',
      'Expense Tracker',
      'Reports & Analytics',
      'Pending Payments',
      'Pending Payments',
      'Expiring Training Plans'
    ]);
  });

  it('cancels the obsolete period request and requests financials without blocking on dues', () => {
    const obsoleteRequest = financialResponse;
    const nextRequest = new Subject<any>();
    financialRequest.mockReturnValueOnce(obsoleteRequest).mockReturnValueOnce(nextRequest);
    component.loadFinancials();
    component.period = 'lastMonth';
    component.loadFinancials();

    expect(obsoleteRequest.observers.length).toBe(0);
    expect(financialRequest).toHaveBeenLastCalledWith('lastMonth', '', '', false);
    expect(component.financialLoading).toBe(true);
    expect(component.financials).toBeNull();
  });

  it('finishes a failed card independently while other dashboard requests remain active', () => {
    pendingDuesRequest.mockReturnValueOnce(throwError(() => ({
      error: { message: 'Pending dues unavailable' }
    })));
    component.loadPendingPayments();

    expect(component.pendingLoading).toBe(false);
    expect(component.pendingError).toBe('Pending dues unavailable');
    expect(component.summaryLoading).toBe(true);
    expect(component.financialLoading).toBe(true);
  });

  it('renders actual attendance statuses and neutral cells for dates without records', () => {
    component.selectAttendanceMember({
      id: 'member-1',
      name: 'Test Member',
      publicId: 'PT-001',
      contactNumber: '9876543210'
    });
    component.attendanceMonth = 1;
    component.attendanceYear = 2020;
    component.searchAttendance();

    expect(attendanceReportRequest).toHaveBeenCalledWith('member-1', 1, 2020);
    attendanceReportResponse.next({
      success: true,
      month: 1,
      year: 2020,
      timeZone: 'Asia/Kolkata',
      person: { name: 'Test Member', gender: 'Female', publicId: 'PT-001', contactNumber: '9876543210' },
      summary: {
        presentDays: 1,
        absentDays: 1,
        totalAttendanceRecords: 2,
        attendancePercentage: 50,
        totalWorkingHours: 1
      },
      daily: [
        { date: '2020-01-03', status: 'Present', checkIn: '2020-01-03T03:30:00Z', checkOut: null, workingMinutes: 0 },
        { date: '2020-01-05', status: 'Absent', checkIn: '2020-01-05T03:30:00Z', checkOut: null, workingMinutes: 0 }
      ]
    });
    attendanceReportResponse.complete();
    fixture.detectChanges();

    const openWhatsApp = vi.spyOn(window, 'open').mockReturnValue(null);
    component.sendAttendanceReportWhatsApp();
    const attendanceMessage = decodeURIComponent(
      String(openWhatsApp.mock.calls[0][0]).split('?text=')[1]
    );
    expect(attendanceMessage).toContain('Hello Test Member Mam,');
    openWhatsApp.mockRestore();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.attendance-day.present')).not.toBeNull();
    expect(root.querySelector('.attendance-day.absent')).not.toBeNull();
    expect(root.querySelector('.attendance-day.no-record')).not.toBeNull();
    expect(root.querySelector('.attendance-day.present small')?.textContent?.trim()).toBe('P');
    expect(root.querySelector('.attendance-day.absent small')?.textContent?.trim()).toBe('A');
    expect(root.querySelector('.attendance-status.present')?.textContent?.trim()).toBe('Present');
    expect(root.querySelector('.attendance-status.absent')?.textContent?.trim()).toBe('Absent');
    expect(root.textContent).not.toContain('Not Scheduled/Future');
  });

  it('shows each due client independently and opens that occurrence in WhatsApp', () => {
    const reminder = {
      _id: 'session-one',
      startAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      client: { fullName: 'Praveen', phone: '9876543210' }
    };
    reminderSnapshot.next({ reminders: [reminder], error: '' });
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Session Reminder');
    expect(root.textContent).toContain('Praveen');
    expect(root.textContent).toContain('Open WhatsApp');

    component.openSessionReminder(reminder);

    expect(openReminderRequest).toHaveBeenCalledWith(reminder, 'Asia/Kolkata');
    expect(component.reminderActionMessage).toContain('press Send');
  });

  it('shows the empty-month message without fabricating attendance records', () => {
    component.selectAttendanceMember({
      id: 'member-2',
      name: 'No Attendance',
      publicId: 'PT-002',
      contactNumber: ''
    });
    component.attendanceMonth = 2;
    component.attendanceYear = 2020;
    component.searchAttendance();
    attendanceReportResponse.next({
      success: true,
      month: 2,
      year: 2020,
      timeZone: 'Asia/Kolkata',
      person: { name: 'No Attendance', publicId: 'PT-002', contactNumber: '' },
      summary: {
        presentDays: 0,
        absentDays: 0,
        totalAttendanceRecords: 0,
        attendancePercentage: 0,
        totalWorkingHours: null
      },
      daily: []
    });
    attendanceReportResponse.complete();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('No attendance records found for this month.');
    expect(root.querySelectorAll('.attendance-day.present, .attendance-day.absent')).toHaveLength(0);
    expect(root.querySelectorAll('.attendance-day.no-record')).toHaveLength(29);
  });

  it('uses the member gender when generating a Personal Trainer birthday message', () => {
    const url = new URL(component.birthdayWhatsApp({
      fullName: 'Reena',
      gender: 'Female',
      phone: '9876543210'
    }));

    expect(url.searchParams.get('text')).toContain('Happy Birthday Reena Mam!');
  });
});
