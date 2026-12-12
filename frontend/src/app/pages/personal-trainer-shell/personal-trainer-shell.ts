import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  OnDestroy,
  Output,
  SimpleChange,
  SimpleChanges
} from '@angular/core';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet
} from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PersonalTrainerReminders, SessionReminderSnapshot } from '../../services/personal-trainer-reminders';
import {
  drainTrainerPreloads,
  preloadTrainerFeature,
  scheduleIdlePreloads
} from '../../services/feature-preloader';

interface PersonalTrainerNavItem {
  label: string;
  path: string;
  icon: string;
}

@Component({
  selector: 'app-personal-trainer-shell',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterLink, RouterLinkActive, RouterOutlet],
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
    { label: 'Payments & Fees', path: 'payments', icon: '₹' },
    { label: 'Pending Payments', path: 'pending-payments', icon: '!' },
    { label: 'Expense Tracker', path: 'expenses', icon: '₹' },
    { label: 'Enquiry Management', path: 'enquiries', icon: '◎' },
    { label: 'Global Message', path: 'messages', icon: '◉' },
    { label: 'Upcoming Sessions', path: 'sessions', icon: '◷' },
    { label: 'Expiring Training Plans', path: 'expiring-plans', icon: '!' },
    { label: 'Feedback Receive', path: 'feedback', icon: '★' },
    { label: 'Notes', path: 'notes', icon: '▤' },
    { label: 'Reports & Analytics', path: 'reports', icon: '▥' },
    { label: 'Settings', path: 'settings', icon: '⚙' },
    { label: 'Database Storage', path: 'database-storage', icon: '▦' }
  ];

  ownerName = 'Personal Trainer';
  businessName = environment.appName;
  businessLogoUrl = '';
  businessTimeZone = 'Asia/Kolkata';
  mobileMenuOpen = false;
  routeLoading = true;
  featureError = '';
  private featureSubscriptions = new Subscription();
  private readonly routeErrorSubscription: Subscription;
  private failedFeatureUrl = '';
  private pendingPath = 'dashboard';
  private memberRegistrationRequest: any = null;
  private memberConversionSubmission: any = null;
  private memberConversionResult: any = null;
  private enquiryComponent: any = null;
  private memberComponent: any = null;
  private destroyed = false;
  readonly reminderSnapshot$: Observable<SessionReminderSnapshot>;

  constructor(
    private readonly router: Router,
    private readonly reminders: PersonalTrainerReminders,
    private readonly changeDetector: ChangeDetectorRef
  ) {
    this.reminderSnapshot$ = this.reminders.snapshot$;
    this.reminders.startPolling();
    this.scheduleIdlePreloads();
    this.routeErrorSubscription = this.router.events.subscribe(event => {
      if (event instanceof NavigationStart && event.url.startsWith('/trainer/')) {
        this.routeLoading = true;
        this.pendingPath = event.url.split('?')[0].split('/').pop() || 'dashboard';
        this.featureError = '';
        this.changeDetector.markForCheck();
      } else if (event instanceof NavigationEnd && event.urlAfterRedirects.startsWith('/trainer/')) {
        this.routeLoading = false;
        this.failedFeatureUrl = '';
        this.featureError = '';
        this.changeDetector.markForCheck();
      } else if (event instanceof NavigationCancel && event.url.startsWith('/trainer/')) {
        this.routeLoading = false;
        this.changeDetector.markForCheck();
      } else if (event instanceof NavigationError && event.url.startsWith('/trainer/')) {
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
    } catch {
      this.ownerName = 'Personal Trainer';
      this.businessName = environment.appName;
      this.businessLogoUrl = '';
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.featureSubscriptions.unsubscribe();
    this.routeErrorSubscription.unsubscribe();
    this.reminders.stopPolling();
  }

  preloadFeature(path: string, priority: 'intent' | 'idle' = 'intent'): void {
    if (this.destroyed) return;
    preloadTrainerFeature(path, () => this.loadTrainerFeature(path), priority);
    drainTrainerPreloads();
  }

  private scheduleIdlePreloads(): void {
    scheduleIdlePreloads([
      () => this.preloadFeature('members', 'idle'),
      () => this.preloadFeature('attendance', 'idle'),
      () => this.preloadFeature('payments', 'idle')
    ]);
  }

  private loadTrainerFeature(path: string): Promise<unknown> {
    switch (path) {
      case 'dashboard':
        return import('../personal-trainer-dashboard/personal-trainer-dashboard');
      case 'members':
        return import('../members/members');
      case 'attendance':
        return import('../attendance/attendance');
      case 'payments':
        return import('../payments/payments');
      case 'expenses':
        return import('../expenses/expense-tracker');
      case 'enquiries':
        return import('../enquiries/enquiries');
      case 'messages':
        return import('../global-message/global-message');
      case 'sessions':
        return import('../personal-trainer-sessions/personal-trainer-sessions');
      case 'expiring-plans':
        return import('../personal-trainer-expiring-plans/personal-trainer-expiring-plans');
      case 'pending-payments':
        return import('../personal-trainer-pending-payments/personal-trainer-pending-payments');
      case 'feedback':
        return import('../personal-trainer-feedback/personal-trainer-feedback');
      case 'notes':
        return import('../personal-trainer-notes/personal-trainer-notes');
      case 'reports':
        return import('../reports/reports');
      case 'settings':
        return import('../settings/settings');
      case 'database-storage':
        return import('../database-storage/database-storage');
      default:
        return Promise.resolve();
    }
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
    if (this.activePath === path) return;
    void this.navigateTo(path);
  }

  onFeatureActivate(component: any): void {
    this.featureSubscriptions.unsubscribe();
    this.featureSubscriptions = new Subscription();
    this.featureError = '';

    if (component?.navigate instanceof EventEmitter) {
      component.trainerName = this.ownerName;
      this.featureSubscriptions.add(component.navigate.subscribe((label: string) => {
        this.navigateToLabel(label);
        this.changeDetector.markForCheck();
      }));
    }
    if (component?.memberRegistrationRequested?.subscribe) {
      component.active = true;
      component.businessName = this.businessName;
      component.memberConversionSubmission = this.memberConversionSubmission;
      if (this.memberConversionSubmission) {
        this.callInputChanges(component, {
          memberConversionSubmission: this.memberConversionSubmission
        });
      }
      this.featureSubscriptions.add(component.memberRegistrationRequested.subscribe((request: any) => {
        this.memberRegistrationRequest = request;
        this.memberConversionResult = null;
        void this.navigateTo('members');
        this.changeDetector.markForCheck();
      }));
      this.featureSubscriptions.add(component.memberConversionCompleted.subscribe((result: any) => {
        this.memberConversionSubmission = null;
        this.memberConversionResult = result;
        if (!result?.error) this.memberRegistrationRequest = null;
        void this.navigateTo('members');
        this.changeDetector.markForCheck();
      }));
    }
    if (component?.conversionSubmitted?.subscribe) {
      component.active = true;
      component.businessType = 'Personal Trainer';
      const changes: Record<string, unknown> = {};
      if (this.memberRegistrationRequest) changes['registrationRequest'] = this.memberRegistrationRequest;
      if (this.memberConversionResult) changes['conversionResult'] = this.memberConversionResult;
      this.callInputChanges(component, changes);
      this.featureSubscriptions.add(component.conversionSubmitted.subscribe((submission: any) => {
        this.memberConversionResult = null;
        this.memberConversionSubmission = submission;
        void this.navigateTo('enquiries');
        this.changeDetector.markForCheck();
      }));
    }
    if ('businessName' in (component || {})) component.businessName = this.businessName;
    if ('timeZone' in (component || {})) component.timeZone = this.businessTimeZone;
    if (component?.businessUpdated?.subscribe) {
      this.featureSubscriptions.add(component.businessUpdated.subscribe((name: string) => {
        this.businessName = name;
        this.changeDetector.markForCheck();
      }));
      this.featureSubscriptions.add(component.businessLogoUpdated.subscribe(() => undefined));
      this.featureSubscriptions.add(component.loggedOut.subscribe(() => this.logout()));
      this.featureSubscriptions.add(component.passwordChanged.subscribe(() => this.logout()));
    }
    if (component?.navigateToMenu?.subscribe) {
      this.featureSubscriptions.add(component.navigateToMenu.subscribe((label: string) => {
        this.navigateToLabel(label);
        this.changeDetector.markForCheck();
      }));
    }
    this.changeDetector.markForCheck();
  }

  retryFeature(): void {
    if (!this.failedFeatureUrl) return;
    this.featureError = '';
    void this.router.navigateByUrl(`${this.failedFeatureUrl.split('?')[0]}?retry=${Date.now()}`);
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

  private callInputChanges(component: any, values: Record<string, unknown>): void {
    const changes: SimpleChanges = {};
    for (const [name, value] of Object.entries(values)) {
      const previousValue = component[name] ?? null;
      component[name] = value;
      changes[name] = new SimpleChange(previousValue, value, true);
    }
    if (Object.keys(changes).length && typeof component.ngOnChanges === 'function') {
      component.ngOnChanges(changes);
    }
  }

  private navigateTo(path: string): Promise<boolean> {
    this.mobileMenuOpen = false;
    return this.router.navigate(['/trainer', path]);
  }
}
