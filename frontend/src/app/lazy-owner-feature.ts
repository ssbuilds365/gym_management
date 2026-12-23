import {
  ChangeDetectorRef,
  Component,
  ComponentRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  Type,
  ViewChild,
  ViewContainerRef
} from '@angular/core';

type LazyFeatureEvent = {
  name: string;
  value: unknown;
};

const loadFeature = (featureName: string): Promise<Type<unknown>> => {
  switch (featureName) {
    case 'Members':
      return import('./pages/members/members').then(module => module.Members);
    case 'Personal Trainer Dashboard':
      return import('./pages/personal-trainer-dashboard/personal-trainer-dashboard')
        .then(module => module.PersonalTrainerDashboard);
    case 'Membership Plans':
      return import('./pages/membership-plans/membership-plans').then(module => module.MembershipPlans);
    case 'Attendance':
      return import('./pages/attendance/attendance').then(module => module.Attendance);
    case 'Payments & Fees':
      return import('./pages/payments/payments').then(module => module.Payments);
    case 'Trainers':
    case 'Staff':
      return import('./pages/trainers-staff/trainers-staff').then(module => module.TrainersStaff);
    case 'Expense Tracker':
      return import('./pages/expenses/expense-tracker').then(module => module.ExpenseTracker);
    case 'Enquiry Management':
      return import('./pages/enquiries/enquiries').then(module => module.Enquiries);
    case 'Feedback Receive':
      return import('./pages/personal-trainer-feedback/personal-trainer-feedback')
        .then(module => module.PersonalTrainerFeedback);
    case 'Reports & Analytics':
      return import('./pages/reports/reports').then(module => module.Reports);
    case 'Settings':
      return import('./pages/settings/settings').then(module => module.BusinessSettings);
    case 'Membership Expiry':
      return import('./pages/membership-expiry/membership-expiry').then(module => module.MembershipExpiry);
    case 'Upcoming Sessions':
      return import('./pages/personal-trainer-sessions/personal-trainer-sessions')
        .then(module => module.PersonalTrainerSessions);
    case 'Expiring Training Plans':
      return import('./pages/personal-trainer-expiring-plans/personal-trainer-expiring-plans')
        .then(module => module.PersonalTrainerExpiringPlans);
    case 'Pending Payments':
      return import('./pages/personal-trainer-pending-payments/personal-trainer-pending-payments')
        .then(module => module.PersonalTrainerPendingPayments);
    case 'Notes':
      return import('./pages/personal-trainer-notes/personal-trainer-notes')
        .then(module => module.PersonalTrainerNotes);
    default:
      return Promise.reject(new Error(`Unknown lazy owner feature: ${featureName}`));
  }
};

const featureLoaders = new Map<string, Promise<Type<unknown>>>();

const getFeatureLoader = (featureName: string): Promise<Type<unknown>> => {
  let loader = featureLoaders.get(featureName);
  if (!loader) {
    loader = loadFeature(featureName);
    featureLoaders.set(featureName, loader);
    void loader.catch(() => {
      if (featureLoaders.get(featureName) === loader) featureLoaders.delete(featureName);
    });
  }
  return loader;
};

export const preloadLazyOwnerFeature = (featureName: string): Promise<Type<unknown>> => {
  return getFeatureLoader(featureName);
};

@Component({
  selector: 'app-lazy-owner-feature',
  standalone: true,
  template: `
    <ng-template #host></ng-template>
    <div role="alert" [hidden]="!showLoadError || !loadErrorMessage">
      <span>{{ loadErrorMessage }}</span>
      <button type="button" (click)="retryLoad()">Retry</button>
    </div>
  `
})
export class LazyOwnerFeature implements OnChanges, OnDestroy {
  @Input({ required: true }) featureName = '';
  @Input() active = false;
  @Input() inputs: Record<string, unknown> = {};
  @Input() retryKey = 0;
  @Input() showLoadError = true;
  @Output() events = new EventEmitter<LazyFeatureEvent>();
  @Output() loadingChange = new EventEmitter<boolean>();
  @Output() loadError = new EventEmitter<unknown>();

  @ViewChild('host', { read: ViewContainerRef, static: true })
  host?: ViewContainerRef;

  private componentRef?: ComponentRef<any>;
  private outputSubscriptions: Array<{ unsubscribe: () => void }> = [];
  private destroyed = false;
  loadErrorMessage = '';

  constructor(private readonly changeDetector: ChangeDetectorRef) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['active'] || changes['featureName'] || changes['inputs'] || changes['retryKey']) {
      if (this.active) {
        void this.createFeature();
      } else {
        this.applyInputs();
      }
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.outputSubscriptions.forEach(subscription => subscription.unsubscribe());
  }

  private async createFeature(): Promise<void> {
    if (this.destroyed || this.componentRef) {
      this.applyInputs();
      return;
    }

    this.loadingChange.emit(true);
    this.loadErrorMessage = '';
    try {
      const componentType = await getFeatureLoader(this.featureName);
      if (this.destroyed || this.componentRef || !this.host || !this.active) return;
      this.host.clear();
      this.componentRef = this.host.createComponent(componentType as Type<any>);
      this.applyInputs();
      this.bindOutputs();
    } catch (error) {
      this.loadErrorMessage = 'Unable to load this section. Check your connection and retry.';
      this.loadError.emit(error);
      this.changeDetector.markForCheck();
    } finally {
      this.loadingChange.emit(false);
      this.changeDetector.markForCheck();
    }
  }

  retryLoad(): void {
    this.loadErrorMessage = '';
    this.changeDetector.markForCheck();
    void this.createFeature();
  }

  private applyInputs(): void {
    if (!this.componentRef) return;
    for (const [name, value] of Object.entries(this.inputs)) {
      this.componentRef.setInput(name, value);
    }
  }

  private bindOutputs(): void {
    if (!this.componentRef) return;
    for (const [name, emitter] of Object.entries(this.componentRef.instance)) {
      if (!emitter || typeof (emitter as any).subscribe !== 'function') continue;
      if (![
        'conversionSubmitted',
        'membershipRenewalRequested',
        'memberRegistrationRequested',
        'memberConversionCompleted',
        'businessUpdated',
        'businessLogoUpdated',
        'loggedOut',
        'passwordChanged',
        'navigateToMenu',
        'memberSelected',
        'navigate'
      ].includes(name)) continue;

      const subscription = (emitter as any).subscribe((value: unknown) =>
        this.events.emit({ name, value })
      );
      this.outputSubscriptions.push(subscription);
    }
  }
}
