import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { App, isPublicAuthUrl, isPublicFeedbackUrl } from './app';
import { AuthService } from './services/auth';
import { DashboardService } from './services/dashboard';
import { SessionActivityService } from './services/session-activity';
import { MembershipPlanService } from './services/membership-plan';
import { ownerPreloadProgress$, trainerPreloadProgress$ } from './services/feature-preloader';

describe('App', () => {
  it('bypasses session checks for Gym Owner and Personal Trainer public feedback links', () => {
    expect(isPublicFeedbackUrl('/public/feedback/gym-token')).toBe(true);
    expect(isPublicFeedbackUrl('/public/trainer-feedback/trainer-token')).toBe(true);
    expect(isPublicFeedbackUrl('/feedback/legacy-token')).toBe(true);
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

  it('does not request authentication for a direct public trainer feedback URL', () => {
    const originalUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/public/trainer-feedback/opaque-token');
    const fixture = TestBed.createComponent(App);
    const auth = TestBed.inject(AuthService);

    fixture.detectChanges();

    expect(fixture.componentInstance.isAuthRoute).toBe(true);
    expect(auth.getProfile).not.toHaveBeenCalled();

    fixture.destroy();
    window.history.replaceState({}, '', originalUrl || '/');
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
        'owner:Feedback Receive',
        'owner:Reports & Analytics',
        'owner:Settings',
        'owner:Membership Expiry'
      ]));
    }, { timeout: 15000 });

    let trainerProgress = { total: 0 };
    trainerPreloadProgress$.subscribe(state => trainerProgress = state).unsubscribe();
    expect(trainerProgress.total).toBe(0);
    fixture.destroy();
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
      'Feedback Receive',
      'Trainers',
      'Staff',
      'Reports & Analytics'
    ]);
  });

  it('routes Gym Owner Notes navigation to the shared Notes module', () => {
    const fixture = TestBed.createComponent(App);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    fixture.componentInstance.selectMenu('Notes');

    expect(fixture.componentInstance.selectedMenu).toBe('Notes');
    expect(navigate).toHaveBeenCalledWith(['/notes']);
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
