import {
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
    case 'Global Message':
      return import('./pages/global-message/global-message').then(module => module.GlobalMessage);
    case 'Feedback Receive':
      return import('./pages/personal-trainer-feedback/personal-trainer-feedback')
        .then(module => module.PersonalTrainerFeedback);
    case 'Reports & Analytics':
      return import('./pages/reports/reports').then(module => module.Reports);
    case 'Settings':
      return import('./pages/settings/settings').then(module => module.BusinessSettings);
    case 'Database Storage':
      return import('./pages/database-storage/database-storage').then(module => module.DatabaseStorage);
    case 'Membership Expiry':
      return import('./pages/membership-expiry/membership-expiry').then(module => module.MembershipExpiry);
    default:
      return Promise.reject(new Error(`Unknown lazy owner feature: ${featureName}`));
  }
};

const featureLoaders = new Map<string, Promise<Type<unknown>>>();

export const preloadLazyOwnerFeature = (featureName: string): Promise<Type<unknown>> => {
  let loader = featureLoaders.get(featureName);
  if (!loader) {
    loader = loadFeature(featureName);
    featureLoaders.set(featureName, loader);
  }
  return loader;
};

@Component({
  selector: 'app-lazy-owner-feature',
  standalone: true,
  template: '<ng-template #host></ng-template>'
})
export class LazyOwnerFeature implements OnChanges, OnDestroy {
  @Input({ required: true }) featureName = '';
  @Input() active = false;
  @Input() inputs: Record<string, unknown> = {};
  @Output() events = new EventEmitter<LazyFeatureEvent>();

  @ViewChild('host', { read: ViewContainerRef, static: true })
  host?: ViewContainerRef;

  private componentRef?: ComponentRef<any>;
  private outputSubscriptions: Array<{ unsubscribe: () => void }> = [];
  private destroyed = false;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['active'] || changes['featureName'] || changes['inputs']) {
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

    let loader = featureLoaders.get(this.featureName);
    if (!loader) {
      loader = loadFeature(this.featureName);
      featureLoaders.set(this.featureName, loader);
    }

    try {
      const componentType = await loader;
      if (this.destroyed || this.componentRef || !this.host) return;
      this.host.clear();
      this.componentRef = this.host.createComponent(componentType as Type<any>);
      this.applyInputs();
      this.bindOutputs();
    } catch (error) {
      console.error(`Unable to load ${this.featureName}:`, error);
    }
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
        'memberRegistrationRequested',
        'memberConversionCompleted',
        'businessUpdated',
        'businessLogoUpdated',
        'loggedOut',
        'passwordChanged',
        'navigateToMenu',
        'memberSelected'
      ].includes(name)) continue;

      const subscription = (emitter as any).subscribe((value: unknown) =>
        this.events.emit({ name, value })
      );
      this.outputSubscriptions.push(subscription);
    }
  }
}
