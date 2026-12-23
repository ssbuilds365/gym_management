import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerExpiringPlans } from './personal-trainer-expiring-plans';

describe('PersonalTrainerExpiringPlans', () => {
  let fixture: ComponentFixture<PersonalTrainerExpiringPlans>;
  let component: PersonalTrainerExpiringPlans;
  let getPlans: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;
  let responses: Subject<any>[];

  beforeEach(async () => {
    responses = [];
    navigate = vi.fn();
    getPlans = vi.fn().mockImplementation(() => {
      const response = new Subject<any>();
      responses.push(response);
      return response;
    });

    await TestBed.configureTestingModule({
      imports: [PersonalTrainerExpiringPlans],
      providers: [
        { provide: PersonalTrainerService, useValue: { getDashboardExpiringPlans: getPlans } },
        { provide: Router, useValue: { navigate } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(PersonalTrainerExpiringPlans);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('fetches immediately on first activation and renders the real plan response', () => {
    expect(getPlans).toHaveBeenCalledTimes(1);
    expect(getPlans).toHaveBeenCalledWith({
      viewAll: true,
      status: '',
      expiry: '',
      search: '',
      page: 1,
      limit: 10
    });
    expect(component.loading).toBe(true);
    const changeDetector = (component as unknown as {
      changeDetector: { markForCheck: () => void };
    }).changeDetector;
    const markForCheck = vi.spyOn(changeDetector, 'markForCheck');

    responses[0].next({
      success: true,
      timeZone: 'Asia/Kolkata',
      expiringPlans: [{
        packageId: 'plan-1',
        member: { _id: 'member-1', fullName: 'Test Member', memberId: 'PT-001', phone: '9876543210' },
        packageName: 'Quarterly Training',
        expiryDate: '2026-11-30T00:00:00.000Z',
        remainingDays: 0,
        agreedFee: 500,
        paidAmount: 200,
        pendingAmount: 300,
        paymentStatus: 'Partially Paid',
        status: 'Active'
      }],
      summary: { totalTrainingPlans: 8, expiringToday: 1 },
      pagination: { totalPages: 1 }
    });
    expect(markForCheck).toHaveBeenCalled();
    responses[0].complete();
    fixture.detectChanges();

    expect(component.loading).toBe(false);
    expect(component.plans[0].expiryCategory).toBe('Expiring Today');
    expect(component.plans[0].paymentStatus).toBe('Partially Paid');
    expect(component.summary.totalTrainingPlans).toBe(8);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Test Member');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Expires Today');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Total Training Plans');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Partially Paid');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('₹500');
  });

  it('distinguishes expired, expiring soon and active plans by remaining days', () => {
    responses[0].next({
      success: true,
      timeZone: 'Asia/Kolkata',
      expiringPlans: [
        { packageId: 'expired', status: 'Active', remainingDays: -2, expiryDate: '2026-11-28' },
        { packageId: 'soon', status: 'Active', remainingDays: 4, expiryDate: '2026-12-04' },
        { packageId: 'active', status: 'Active', remainingDays: 20, expiryDate: '2026-12-20' }
      ],
      summary: { alreadyExpired: 1, expiringInNext5Days: 1 },
      pagination: { totalPages: 1 }
    });

    expect(component.plans.map(plan => plan.expiryCategory)).toEqual([
      'Already Expired',
      'Expiring Soon',
      'Active / Valid'
    ]);
    expect(component.plans.map(plan => plan.expiryLabel)).toEqual([
      '2 Days Overdue',
      '4 Days Left',
      '20 Days Left'
    ]);
  });

  it('preserves member, renewal and WhatsApp actions on the redesigned cards', () => {
    responses[0].next({
      success: true,
      timeZone: 'Asia/Kolkata',
      expiringPlans: [{
        packageId: 'plan-actions',
        member: { _id: 'member-actions', fullName: 'Action Member', phone: '9876543210', gender: 'Male' },
        packageName: 'Strength Training',
        expiryDate: '2026-11-30T00:00:00.000Z',
        remainingDays: 12,
        agreedFee: 1000,
        paidAmount: 1000,
        pendingAmount: 0,
        paymentStatus: 'Paid',
        status: 'Active'
      }],
      summary: { totalTrainingPlans: 1, expiringInNext5Days: 0, alreadyExpired: 0 },
      pagination: { totalPages: 1 }
    });
    responses[0].complete();
    fixture.detectChanges();

    const buttons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'));
    buttons.find(button => button.textContent?.includes('View Member'))?.click();
    buttons.find(button => button.textContent?.includes('Renew Plan'))?.click();
    fixture.detectChanges();

    expect(navigate).toHaveBeenNthCalledWith(1, ['/trainer/members'], {
      queryParams: { memberId: 'member-actions' }
    });
    expect(navigate).toHaveBeenNthCalledWith(2, ['/trainer/members'], {
      queryParams: { renewMember: 'member-actions' }
    });
    const whatsapp = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.whatsapp-button');
    expect(whatsapp?.href).toContain('https://wa.me/9876543210?text=');
    expect(decodeURIComponent(whatsapp?.href.split('?text=')[1] || ''))
      .toContain('Hello Action Member Sir,');
  });

  it('cancels stale filter requests and shows an API error with retry available', () => {
    component.status = 'Expired';
    component.onFilterChange();

    expect(responses[0].observers).toHaveLength(0);
    expect(getPlans).toHaveBeenCalledTimes(2);
    expect(getPlans).toHaveBeenLastCalledWith({
      viewAll: true,
      status: 'Expired',
      expiry: '',
      search: '',
      page: 1,
      limit: 10
    });

    responses[1].error({ error: { message: 'Plans unavailable' } });
    fixture.detectChanges();
    expect(component.loading).toBe(false);
    expect(component.error).toBe('Plans unavailable');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Retry');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Test Member');
  });

  it('shows the empty state and does not categorize a plan without an expiry date as expired', () => {
    component.status = 'Active';
    component.onFilterChange();
    responses[1].next({
      success: true,
      timeZone: 'Asia/Kolkata',
      expiringPlans: [{
        packageId: 'plan-no-expiry',
        member: { _id: 'member-2', fullName: 'No Expiry', phone: '' },
        packageName: 'Training',
        expiryDate: null,
        remainingDays: null,
        agreedFee: 100,
        paidAmount: 0,
        pendingAmount: 100,
        paymentStatus: 'Unpaid',
        status: 'Expired'
      }],
      summary: { alreadyExpired: 0 },
      pagination: { totalPages: 1 }
    });
    responses[1].complete();
    fixture.detectChanges();

    expect(component.plans[0].expiryCategory).toBe('No Expiry Date');
    expect(component.plans[0].expiryClass).toBe('unknown');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No Expiry Date');

    component.clearFilters();
    responses[2].next({
      success: true,
      expiringPlans: [],
      summary: { expiringToday: 0, alreadyExpired: 0 },
      pagination: { totalPages: 1 }
    });
    responses[2].complete();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No training plans found');
  });
});
