import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  OnDestroy,
  Output
} from '@angular/core';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
  RouterLink,
  RouterLinkActive
} from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PersonalTrainerReminders, SessionReminderSnapshot } from '../../services/personal-trainer-reminders';
import { LazyOwnerFeature, preloadLazyOwnerFeature } from '../../lazy-owner-feature';
import {
  drainTrainerPreloads,
  preloadTrainerFeature
} from '../../services/feature-preloader';

interface PersonalTrainerNavItem {
  label: string;
  path: string;
  icon: string;
}

const TRAINER_PRELOAD_PATHS = [
  'dashboard',
  'members',
  'attendance',
  'payments',
  'pending-payments',
  'expenses',
  'enquiries',
  'sessions',
  'expiring-plans',
  'notes',
  'reports',
  'settings'
];

@Component({
  selector: 'app-personal-trainer-shell',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterLink, RouterLinkActive, LazyOwnerFeature],
  templateUrl: './personal-trainer-shell.html',
  styleUrl: './personal-trainer-shell.scss'
})
export class PersonalTrainerShell implements OnDestroy {
  @Output() loggedOut = new EventEmitter<void>();
  readonly appVersion = environment.appVersion;
  readonly items: PersonalTrainerNavItem[] = [
    { label: 'Dashboard', path: 'dashboard', icon: '⌂' },
    { label: 'Members', path: 'members', icon: '♙' },
    { label: 'Attendance', path: 'attendance', icon: '◷' },
    { label: 'Collect Payment', path: 'payments', icon: '₹' },
    { label: 'Pending Payments', path: 'pending-payments', icon: '!' },
    { label: 'Expense Tracker', path: 'expenses', icon: '₹' },
    { label: 'Enquiry Management', path: 'enquiries', icon: '◎' },
    { label: 'Upcoming Sessions', path: 'sessions', icon: '◷' },
    { label: 'Expiring Training Plans', path: 'expiring-plans', icon: '!' },
    { label: 'Notes', path: 'notes', icon: '▤' },
    { label: 'Reports & Analytics', path: 'reports', icon: '▥' },
    { label: 'Settings', path: 'settings', icon: '⚙' }
  ];

  ownerName = 'Personal Trainer';
  businessName = environment.appName;
  businessLogoUrl = '';
  businessTimeZone = 'Asia/Kolkata';
  mobileMenuOpen = false;
  routeLoading = true;
  modulesReady = false;
  modulesLoading = true;
  modulesError = '';
  featureError = '';
  featureErrors: Record<string, string> = {};
  featureLoadingPaths = new Set<string>();
  retryCounts: Record<string, number> = {};
  private readonly featureInputState: Record<string, Record<string, unknown>> = {
    dashboard: { trainerName: 'Personal Trainer', moduleItems: this.items },
    members: { active: false, businessType: 'Personal Trainer', focusMember: null, registrationRequest: null, conversionResult: null },
    attendance: { active: false },
    payments: { active: false, businessType: 'Personal Trainer' },
    enquiries: { active: false, memberConversionSubmission: null },
    reports: { businessType: 'Personal Trainer' }
  };
  private readonly routeErrorSubscription: Subscription;
  private failedFeatureUrl = '';
  private pendingPath = 'dashboard';
  private memberRegistrationRequest: any = null;
  private memberConversionSubmission: any = null;
  private memberConversionResult: any = null;
  private destroyed = false;
  private modulePreloadRun = 0;
  readonly reminderSnapshot$: Observable<SessionReminderSnapshot>;

  constructor(
    private readonly router: Router,
    private readonly reminders: PersonalTrainerReminders,
    private readonly changeDetector: ChangeDetectorRef
  ) {
    this.reminderSnapshot$ = this.reminders.snapshot$;
    this.reminders.startPolling();
    this.preloadTrainerModules();
    this.routeErrorSubscription = this.router.events.subscribe(event => {
      if (event instanceof NavigationStart && event.url.startsWith('/trainer/')) {
        this.setFeatureActive(this.activePath, false);
        this.routeLoading = true;
        this.pendingPath = event.url.split('?')[0].split('/').pop() || 'dashboard';
        this.featureError = '';
        this.changeDetector.markForCheck();
      } else if (event instanceof NavigationEnd && event.urlAfterRedirects.startsWith('/trainer/')) {
        this.setFeatureActive(this.activePath, true);
        this.routeLoading = false;
        this.failedFeatureUrl = '';
        this.featureError = '';
        this.featureErrors = { ...this.featureErrors, [this.activePath]: '' };
        this.changeDetector.markForCheck();
      } else if (event instanceof NavigationCancel && event.url.startsWith('/trainer/')) {
        this.setFeatureActive(this.activePath, true);
        this.routeLoading = false;
        this.changeDetector.markForCheck();
      } else if (event instanceof NavigationError && event.url.startsWith('/trainer/')) {
        this.setFeatureActive(this.activePath, true);
        this.routeLoading = false;
        this.failedFeatureUrl = event.url;
        this.featureError = 'Unable to load this section. Check your connection and retry.';
        this.changeDetector.markForCheck();
      }
    });
    try {
      const owner = JSON.parse(localStorage.getItem('owner') || '{}');
      const business = JSON.parse(localStorage.getItem('business') || '{}');
      this.ownerName = owner.name || 'Personal Trainer';
      this.businessName = business.businessName || environment.appName;
      this.businessLogoUrl = business.logoUrl || '';
      this.businessTimeZone = business.timeZone || 'Asia/Kolkata';
      this.featureInputState['dashboard'] = {
        trainerName: this.ownerName,
        moduleItems: this.items
      };
    } catch {
      this.ownerName = 'Personal Trainer';
      this.businessName = environment.appName;
      this.businessLogoUrl = '';
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.modulePreloadRun++;
    this.routeErrorSubscription.unsubscribe();
    this.reminders.stopPolling();
  }

  private preloadTrainerModules(): void {
    const run = ++this.modulePreloadRun;
    this.modulesReady = false;
    this.modulesLoading = true;
    this.modulesError = '';
    for (const path of TRAINER_PRELOAD_PATHS) {
      preloadTrainerFeature(path, () => this.loadTrainerFeature(path), 'idle');
    }
    this.changeDetector.markForCheck();
    void drainTrainerPreloads().then(() => {
      if (this.destroyed || run !== this.modulePreloadRun) return;
      this.modulesReady = true;
      this.modulesLoading = false;
      this.changeDetector.markForCheck();
    }, error => {
      if (this.destroyed || run !== this.modulePreloadRun) return;
      console.error('Unable to prepare Personal Trainer modules.', error);
      this.modulesLoading = false;
      this.modulesError = 'Some modules could not be prepared. Check your connection and retry.';
      this.changeDetector.markForCheck();
    });
  }

  retryModulePreload(): void {
    if (!this.destroyed) this.preloadTrainerModules();
  }

  private loadTrainerFeature(path: string): Promise<unknown> {
    const featureName = this.featureNameForPath(path);
    return preloadLazyOwnerFeature(featureName);
  }

  get activePath(): string {
    return this.router.url.split('?')[0].split('/').pop() || 'dashboard';
  }

  get currentTitle(): string {
    const path = this.routeLoading ? this.pendingPath : this.activePath;
    return this.items.find(item => item.path === path)?.label || 'Dashboard';
  }

  get loadingTitle(): string {
    return this.currentTitle.toLowerCase();
  }

  toggleMenu(): void {
    this.mobileMenuOpen = !this.mobileMenuOpen;
  }

  trackNavItem(_: number, item: PersonalTrainerNavItem): string {
    return item.path;
  }

  navigateFromSidebar(path: string, event: Event): void {
    event.preventDefault();
    this.mobileMenuOpen = false;
    if (!this.modulesReady) return;
    if (this.activePath === path) return;
    void this.navigateTo(path);
  }

  featureNameForPath(path: string): string {
    return ({
      dashboard: 'Personal Trainer Dashboard',
      members: 'Members',
      attendance: 'Attendance',
      payments: 'Payments & Fees',
      expenses: 'Expense Tracker',
      enquiries: 'Enquiry Management',
      sessions: 'Upcoming Sessions',
      'expiring-plans': 'Expiring Training Plans',
      'pending-payments': 'Pending Payments',
      notes: 'Notes',
      reports: 'Reports & Analytics',
      settings: 'Settings'
    } as Record<string, string>)[path] || '';
  }

  featureInputsFor(path: string): Record<string, unknown> {
    return this.featureInputState[path] || EMPTY_FEATURE_INPUTS;
  }

  handleLazyFeatureEvent(event: { name: string; value: unknown }): void {
    switch (event.name) {
      case 'navigate':
      case 'navigateToMenu':
        this.navigateToLabel(String(event.value || ''));
        break;
      case 'memberRegistrationRequested':
        this.memberRegistrationRequest = event.value;
        this.memberConversionResult = null;
        this.updateFeatureInput('members', 'registrationRequest', event.value);
        this.updateFeatureInput('members', 'conversionResult', null);
        void this.navigateTo('members');
        break;
      case 'memberConversionCompleted':
        this.memberConversionSubmission = null;
        this.memberConversionResult = event.value;
        const conversionFailed = typeof event.value === 'object' &&
          event.value !== null &&
          'error' in event.value &&
          Boolean(event.value.error);
        if (!conversionFailed) this.memberRegistrationRequest = null;
        this.updateFeatureInput('enquiries', 'memberConversionSubmission', null);
        this.updateFeatureInput('members', 'registrationRequest', this.memberRegistrationRequest);
        this.updateFeatureInput('members', 'conversionResult', event.value);
        void this.navigateTo('members');
        break;
      case 'conversionSubmitted':
        this.memberConversionResult = null;
        this.memberConversionSubmission = event.value;
        this.updateFeatureInput('members', 'conversionResult', null);
        this.updateFeatureInput('enquiries', 'memberConversionSubmission', event.value);
        void this.navigateTo('enquiries');
        break;
      case 'memberSelected':
        this.updateFeatureInput('members', 'focusMember', event.value);
        void this.navigateTo('members');
        break;
      case 'businessUpdated':
        this.businessName = String(event.value || this.businessName);
        break;
      case 'loggedOut':
      case 'passwordChanged':
        this.logout();
        return;
    }
    this.changeDetector.markForCheck();
  }

  onFeatureLoading(path: string, loading: boolean): void {
    const paths = new Set(this.featureLoadingPaths);
    if (loading) paths.add(path);
    else paths.delete(path);
    this.featureLoadingPaths = paths;
    this.changeDetector.markForCheck();
  }

  onFeatureLoadError(path: string, error: unknown): void {
    console.error(`Unable to load Personal Trainer feature "${path}".`, error);
    this.featureErrors = {
      ...this.featureErrors,
      [path]: 'Unable to load this section. Check your connection and retry.'
    };
    this.changeDetector.markForCheck();
  }

  retryFeature(): void {
    const path = this.activePath;
    if (!this.modulesReady) {
      this.featureErrors = { ...this.featureErrors, [path]: '' };
      this.featureError = '';
      this.retryCounts = { ...this.retryCounts, [path]: (this.retryCounts[path] || 0) + 1 };
      this.retryModulePreload();
      return;
    }
    if (this.featureError && this.failedFeatureUrl) {
      this.featureError = '';
      void this.router.navigateByUrl(`${this.failedFeatureUrl.split('?')[0]}?retry=${Date.now()}`);
      return;
    }
    this.featureErrors = { ...this.featureErrors, [path]: '' };
    this.retryCounts = { ...this.retryCounts, [path]: (this.retryCounts[path] || 0) + 1 };
  }

  logout(): void {
    this.reminders.stopPolling();
    this.loggedOut.emit();
  }

  openReminderDashboard(): void {
    void this.router.navigate(['/trainer', 'dashboard']);
  }

  private navigateToLabel(label: string): void {
    const path = this.items.find(item => item.label === label)?.path;
    if (path) void this.navigateTo(path);
  }

  private updateFeatureInput(path: string, name: string, value: unknown): void {
    this.featureInputState[path] = { ...this.featureInputState[path], [name]: value };
  }

  private setFeatureActive(path: string, active: boolean): void {
    if (['members', 'attendance', 'payments', 'enquiries'].includes(path)) {
      this.updateFeatureInput(path, 'active', active);
    }
  }

  private navigateTo(path: string): Promise<boolean> {
    this.mobileMenuOpen = false;
    if (!this.modulesReady) return Promise.resolve(false);
    return this.router.navigate(['/trainer', path]);
  }
}

const EMPTY_FEATURE_INPUTS: Record<string, unknown> = {};
