import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { App, isPublicAuthUrl } from './app';
import { routes } from './app.routes';
import { AuthService } from './services/auth';
import { DashboardService } from './services/dashboard';
import { SessionActivityService } from './services/session-activity';
import { MembershipPlanService } from './services/membership-plan';
import { ownerPreloadProgress$, trainerPreloadProgress$ } from './services/feature-preloader';

describe('App', () => {
  it('does not expose feedback routes or Owner/PT navigation entries', () => {
    const trainerRoutes = routes.find(route => route.path === 'trainer')?.children || [];
    expect(routes.some(route => /feedback/i.test(route.path || ''))).toBe(false);
    expect(trainerRoutes.some(route => /feedback/i.test(route.path || ''))).toBe(false);

    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance.menuGroups.flatMap(group => group.items.map(item => item.name)))
      .not.toContain('Feedback Receive');
    fixture.componentInstance.configureNavigation('Personal Trainer');
    expect(fixture.componentInstance.menuGroups.flatMap(group => group.items.map(item => item.name)))
      .not.toContain('Feedback Receive');
  });

  it('recognizes public auth routes with query strings without matching protected path prefixes', () => {
    expect(isPublicAuthUrl('/reset-password?token=secure-token')).toBe(true);
    expect(isPublicAuthUrl('/forgot-password')).toBe(true);
    expect(isPublicAuthUrl('/login-help')).toBe(false);
  });

  let windowOpen: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            getSessionReference: () => '',
            getProfile: vi.fn(() => of({
              success: true,
              owner: { name: 'Owner' },
              business: { businessName: 'Test Gym' },
              session: {
                id: 'session-1',
                lastActivityAt: new Date().toISOString(),
                expiresAt: new Date(Date.now() + 60_000).toISOString()
              }
            }))
          }
        },
        {
          provide: DashboardService,
          useValue: {
            refreshRequested$: new Subject<void>(),
            getDashboardStats: () => of({ success: true, stats: {} }),
            getTodaysBirthdays: () => of({ success: true, count: 0, members: [] }),
            getMembershipExpiry: () => of({
              success: true,
              expiringNext7DaysCount: 0,
              expiringTodayCount: 0,
              expiredCount: 0,
              upcomingMembers: [],
              members: [],
              pagination: { total: 0, totalPages: 0 },
              plans: []
            })
          }
        },
        {
          provide: MembershipPlanService,
          useValue: {
            getPlans: () => of({ plans: [] }),
            assignMembership: () => of({ success: true })
          }
        },
        {
          provide: SessionActivityService,
          useValue: {
            warning$: new BehaviorSubject(false),
            remainingMs$: new BehaviorSubject(30 * 60 * 1000),
            sessionExpired$: new Subject(),
            start: vi.fn(),
            stop: vi.fn(),
            stayLoggedIn: vi.fn()
          }
        }
      ]
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('does not check or redirect the session on a direct reset link before router initialization', () => {
    const originalUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', `/reset-password?token=${'a'.repeat(64)}`);
    const fixture = TestBed.createComponent(App);
    const auth = TestBed.inject(AuthService);

    fixture.detectChanges();

    expect(fixture.componentInstance.isAuthRoute).toBe(true);
    expect(fixture.componentInstance.sessionChecking).toBe(false);
    expect(auth.getProfile).not.toHaveBeenCalled();

    fixture.destroy();
    window.history.replaceState({}, '', originalUrl || '/');
  });

  it('ignores a late session failure after navigation to a public reset link', () => {
    const originalUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/');
    const profileResponse = new Subject<any>();
    const fixture = TestBed.createComponent(App);
    const auth = TestBed.inject(AuthService);
    vi.spyOn(auth, 'getProfile').mockReturnValue(profileResponse);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

    fixture.detectChanges();
    window.history.replaceState({}, '', `/reset-password?token=${'a'.repeat(64)}`);
    profileResponse.error({
      status: 401,
      error: { code: 'SESSION_REQUIRED' }
    });

    expect(navigate).not.toHaveBeenCalled();

    fixture.destroy();
    window.history.replaceState({}, '', originalUrl || '/');
  });

  it('should show the dashboard after verifying the session', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('h1')?.textContent).toContain('Dashboard');
  });

  it('preloads the Gym Owner feature modules without starting Personal Trainer preloads', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();

    await vi.waitFor(() => {
      let ownerFeatures: string[] = [];
      ownerPreloadProgress$.subscribe(state => ownerFeatures = state.completedFeatures).unsubscribe();
      expect(ownerFeatures).toEqual(expect.arrayContaining([
        'owner:Members',
        'owner:Membership Plans',
        'owner:Attendance',
        'owner:Payments & Fees',
        'owner:Trainers',
        'owner:Staff',
        'owner:Expense Tracker',
        'owner:Enquiry Management',
        'owner:Notes',
        'owner:Reports & Analytics',
        'owner:Settings',
        'owner:Membership Expiry'
      ]));
      expect(fixture.componentInstance.roleModulesReady).toBe(true);
    }, { timeout: 15000 });

    let trainerProgress = { total: 0 };
    trainerPreloadProgress$.subscribe(state => trainerProgress = state).unsubscribe();
    expect(trainerProgress.total).toBe(0);
    fixture.destroy();
  });

  it('blocks Owner module navigation until role code is ready', () => {
    const fixture = TestBed.createComponent(App);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    fixture.componentInstance.selectMenu('Members');
    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.componentInstance.selectedMenu).toBe('Dashboard');

    fixture.componentInstance.roleModulesReady = true;
    fixture.componentInstance.selectMenu('Members');
    expect(navigate).toHaveBeenCalledWith(['/members']);
  });

  it('keeps Settings in System navigation without a Recycle Bin entry', () => {
    const fixture = TestBed.createComponent(App);
    const systemGroup = fixture.componentInstance.menuGroups.find(group => group.title === 'SYSTEM');

    expect(systemGroup?.items.map(item => item.name)).toEqual(['Settings']);
    expect(fixture.componentInstance.menuGroups.flatMap(group => group.items.map(item => item.name)))
      .not.toContain('Recycle Bin');
  });

  it('includes Notes and separate Trainer and Staff entries in Management navigation', () => {
    const fixture = TestBed.createComponent(App);
    const managementGroup = fixture.componentInstance.menuGroups.find(group => group.title === 'MANAGEMENT');

    expect(managementGroup?.items.map(item => item.name)).toEqual([
      'Expense Tracker',
      'Enquiry Management',
      'Notes',
      'Trainers',
      'Staff',
      'Reports & Analytics'
    ]);
  });

  it('routes Gym Owner Notes navigation to the shared Notes module', () => {
    const fixture = TestBed.createComponent(App);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.componentInstance.roleModulesReady = true;

    fixture.componentInstance.selectMenu('Notes');

    expect(fixture.componentInstance.selectedMenu).toBe('Notes');
    expect(navigate).toHaveBeenCalledWith(['/notes']);
  });

  it('displays Collect Payment and reuses the Owner payments route', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();

    const app = fixture.componentInstance;
    expect(app.displayMenuName('Payments & Fees')).toBe('Collect Payment');
    app.selectedMenu = 'Payments & Fees';
    expect(app.selectedMenuLabel).toBe('Collect Payment');

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    app.selectMenu('Payments & Fees');
    expect(navigate).toHaveBeenCalledWith(['/payments']);
    fixture.destroy();
  });

  it('places the four Owner summary cards before existing collection cards and keeps the PT-expiry action', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();

    const app = fixture.componentInstance;
    app.isAuthenticated = true;
    app.sessionChecking = false;
    app.selectedMenu = 'Dashboard';
    app.businessType = 'Gym';
    app.dashboardLoading = false;
    app.dashboardError = '';
    app.stats = [
      { title: 'Total Members', value: '10', description: 'All registered members', icon: '♙', color: 'blue' },
      { title: 'Active Members', value: '8', description: 'Currently active', icon: '✓', color: 'green' },
      { title: 'Total Collected', value: '₹100', description: 'Membership collection', icon: '₹', color: 'orange' },
      { title: 'Pending Fees', value: '₹20', description: 'Remaining membership fees', icon: '◷', color: 'red' },
      { title: 'Expiring Personal Training Clients', value: '1', description: 'Next 5 Days', icon: '⚠', color: 'red', action: 'expiringPT' }
    ];
    app.collections = { today: 10, week: 20, month: 30, monthlyRevenue: [] };
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const summaryLabels = Array.from(element.querySelectorAll('.dashboard-content .stats-grid .stat-top > span'))
      .map(label => label.textContent?.trim());
    const collectionLabels = Array.from(element.querySelectorAll('.dashboard-content .collection-grid .stat-top > span'))
      .map(label => label.textContent?.trim());
    const summaryGrid = element.querySelector('.dashboard-content .stats-grid');
    const collectionSection = element.querySelector('.dashboard-content .collection-section');

    expect(summaryLabels).toEqual(['Total Members', 'Active Members', 'Total Collected', 'Pending Fees']);
    expect(collectionLabels).toEqual(["Today's Collection", "This Week's Collection", "This Month's Collection"]);
    expect(summaryGrid?.nextElementSibling).toBe(collectionSection);
    expect(element.querySelectorAll('.dashboard-content .stats-grid .stat-card')).toHaveLength(4);
    expect(element.querySelectorAll('.dashboard-content .collection-grid .stat-card')).toHaveLength(3);

    element.querySelector<HTMLButtonElement>('.owner-extra-stat-grid .stat-card')?.click();
    expect(app.expiringPTPanelOpen).toBe(true);
    fixture.destroy();
  });

  it('creates live KPI cards for every Gym Owner sidebar module and reuses their routes', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    const dashboardService = TestBed.inject(DashboardService);
    const dashboardResponse = {
      success: true,
      stats: { totalMembers: 8, activeMembers: 6, totalCollected: 100, totalPending: 20 },
      collections: { today: 10, week: 20, month: 30, monthlyRevenue: [] },
      moduleOverview: {
        membershipPlans: { activeCount: 3 },
        attendance: { todayCount: 5 },
        expenses: { monthTotal: 125, monthCount: 2 },
        enquiries: { activeCount: 4 },
        notes: { totalCount: 7 },
        trainers: { activeCount: 2 },
        staff: { activeCount: 3 },
        reports: { monthlyRevenue: 30, monthPaymentCount: 2 },
        settings: { businessName: 'Test Gym', status: 'Active' }
      }
    };
    const dashboardStatsRequest = vi.spyOn(dashboardService, 'getDashboardStats')
      .mockReturnValue(of(dashboardResponse));

    const app = fixture.componentInstance;
    app.configureNavigation('Gym');
    app.loadDashboardData(true);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const cards = Array.from(element.querySelectorAll<HTMLElement>('.module-overview .module-kpi-card'));
    const cardNames = cards.map(card => card.querySelector('.module-kpi-heading strong')?.textContent?.trim());
    const expectedNames = app.menuGroups.flatMap(group => group.items)
      .map(item => item.name)
      .filter(name => !['Dashboard', 'Members', 'Payments & Fees'].includes(name));
    expectedNames.splice(expectedNames.indexOf('Expense Tracker') + 1, 0, 'Total Expenses');
    expect(cardNames).toEqual(expectedNames);
    expect(cards.every(card => card.querySelector('.module-kpi-value')?.textContent?.trim() !== '—')).toBe(true);

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const expenseModuleCard = cards.find(card => card.textContent?.includes('Expense Tracker'));
    const totalExpensesCard = cards.find(card =>
      card.querySelector('.module-kpi-heading strong')?.textContent?.trim() === 'Total Expenses'
    );
    expect(totalExpensesCard?.querySelector('.privacy-amount-value')?.textContent?.trim()).toBe('₹ ••••••');
    const revealAmount = totalExpensesCard?.querySelector('.privacy-amount-toggle') as HTMLButtonElement;
    revealAmount.click();
    fixture.detectChanges();
    expect(totalExpensesCard?.querySelector('.privacy-amount-value')?.textContent?.trim()).toBe('₹125.00');
    expect(navigate).not.toHaveBeenCalled();

    expenseModuleCard?.click();
    totalExpensesCard?.click();
    expect(navigate).toHaveBeenNthCalledWith(1, ['/expenses']);
    expect(navigate).toHaveBeenNthCalledWith(2, ['/expenses']);

    dashboardStatsRequest.mockReturnValue(of({
      ...dashboardResponse,
      moduleOverview: {
        ...dashboardResponse.moduleOverview,
        expenses: { monthTotal: 0, monthCount: 0 }
      }
    }));
    app.selectedMenu = 'Dashboard';
    app.loadDashboardData(true);
    fixture.detectChanges();
    const updatedTotalExpenses = Array.from(element.querySelectorAll<HTMLElement>('.module-kpi-card'))
      .find(card => card.querySelector('.module-kpi-heading strong')?.textContent?.trim() === 'Total Expenses');
    const updatedToggle = updatedTotalExpenses?.querySelector('.privacy-amount-toggle') as HTMLButtonElement;
    updatedToggle.click();
    fixture.detectChanges();
    expect(updatedTotalExpenses?.querySelector('.privacy-amount-value')?.textContent?.trim()).toBe('₹0.00');
    fixture.destroy();
  });

  it('masks every Owner dashboard amount by default and toggles values independently', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();

    const app = fixture.componentInstance;
    app.isAuthenticated = true;
    app.sessionChecking = false;
    app.selectedMenu = 'Dashboard';
    app.businessType = 'Gym';
    app.dashboardLoading = false;
    app.dashboardError = '';
    app.stats = [
      { title: 'Total Members', value: '12', description: 'All registered members', icon: '♙', color: 'blue' },
      { title: 'Active Members', value: '9', description: 'Currently active', icon: '✓', color: 'green' },
      { title: 'Total Collected', value: '₹1,20,000.00', description: 'Membership collection', icon: '₹', color: 'orange' },
      { title: 'Pending Fees', value: '₹500.00', description: 'Remaining membership fees', icon: '◷', color: 'red' }
    ];
    app.collections = {
      today: 1234.5,
      week: 2500,
      month: 3000,
      monthlyRevenue: [
        { key: '2026-11', month: 'Nov 2026', revenue: 120000 },
        { key: '2026-12', month: 'Dec 2026', revenue: 3000 }
      ]
    };
    app.ownerModuleCards = [
      { name: 'Expense Tracker', label: 'Expense Tracker', icon: '₹', value: '₹2,000.00', description: 'Expenses this month', financial: true },
      { name: 'Expense Tracker', label: 'Total Expenses', icon: '▤', value: '₹2,000.00', description: 'Current month expenses', financial: true },
      { name: 'Reports & Analytics', label: 'Reports & Analytics', icon: '▥', value: '₹3,000.00', description: 'Revenue this month', financial: true }
    ];
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const amountValues = Array.from(element.querySelectorAll<HTMLElement>('.privacy-amount-value'));
    expect(amountValues).toHaveLength(10);
    expect(amountValues.every(value => value.textContent?.trim().includes('•'))).toBe(true);
    expect(element.querySelector('.stats-grid')?.textContent).toContain('12');
    expect(element.querySelector('.stats-grid')?.textContent).toContain('9');

    const totalCollectedCard = Array.from(element.querySelectorAll<HTMLElement>('.stats-grid .stat-card'))
      .find(card => card.textContent?.includes('Total Collected')) as HTMLElement;
    const totalCollected = totalCollectedCard.querySelector('.privacy-amount-toggle') as HTMLButtonElement;
    const collectedValue = totalCollectedCard.querySelector('.privacy-amount-value') as HTMLElement;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    totalCollected.click();
    fixture.detectChanges();

    expect(collectedValue.textContent?.trim()).toBe('₹1,20,000.00');
    expect(amountValues.filter(value => value !== collectedValue).every(value =>
      value.textContent?.trim().includes('•')
    )).toBe(true);
    expect(navigate).not.toHaveBeenCalled();

    totalCollected.click();
    fixture.detectChanges();
    expect(collectedValue.textContent?.trim()).toContain('•••');
    expect(element.querySelector('.revenue-amount .privacy-amount-value')?.getAttribute('title')).toBeNull();
    fixture.destroy();
  });

  it('does not render owner subscription status or view-subscription links', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Subscription Status');
    expect(fixture.nativeElement.textContent).not.toContain('View Subscription');
  });

  it('routes Gym Owner member-card renewal requests to the existing Dashboard renewal flow', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    app.selectedMenu = 'Members';

    const member = { _id: 'member-1', fullName: 'Alex Member' };
    app.handleLazyOwnerEvent({ name: 'membershipRenewalRequested', value: member });

    expect(app.membershipRenewalRequest?.member).toBe(member);
    expect(app.membershipRenewalRequest?.requestId).toBeTruthy();
    expect(app.selectedMenu).toBe('Dashboard');
  });

  it('opens WhatsApp with a personalized message for a valid Indian number', () => {
    const fixture = TestBed.createComponent(App);
    const member = { fullName: "Asha O'Neil & Co.", phone: '98765-43210', gender: 'Female' };

    fixture.componentInstance.sendBirthdayWhatsApp(member);

    const [url, target] = windowOpen.mock.calls[0];
    expect(target).toBe('_blank');
    expect(url).toContain('https://wa.me/919876543210?text=');
    const message = decodeURIComponent(String(url).split('?text=')[1]);
    expect(message).toContain("Happy Birthday, Asha O'Neil & Co. Mam!");
    expect(message).toContain('Stay Fit. Stay Strong.');
  });

  it('normalizes +91 and 91 phone formats without duplicating the country code', () => {
    const fixture = TestBed.createComponent(App);

    fixture.componentInstance.sendBirthdayWhatsApp({ fullName: 'Member One', phone: '+91 (98765) 43210' });
    fixture.componentInstance.sendBirthdayWhatsApp({ fullName: 'Member Two', phone: '91-98765-43210' });

    expect(windowOpen.mock.calls[0][0]).toContain('https://wa.me/919876543210?');
    expect(windowOpen.mock.calls[1][0]).toContain('https://wa.me/919876543210?');
  });

  it('does not open WhatsApp for missing or invalid mobile numbers', () => {
    const fixture = TestBed.createComponent(App);
    windowOpen.mockClear();

    fixture.componentInstance.sendBirthdayWhatsApp({ fullName: 'Member One', phone: '' });
    expect(fixture.componentInstance.birthdayActionError)
      .toBe('This member does not have a valid WhatsApp mobile number.');
    fixture.componentInstance.sendBirthdayWhatsApp({ fullName: 'Member Two', phone: '12345' });

    expect(windowOpen).not.toHaveBeenCalled();
    expect(fixture.componentInstance.birthdayActionError)
      .toBe('This member does not have a valid WhatsApp mobile number.');
  });
});
