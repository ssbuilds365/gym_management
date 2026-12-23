import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerPendingPayments } from './personal-trainer-pending-payments';

describe('PersonalTrainerPendingPayments', () => {
  let fixture: ComponentFixture<PersonalTrainerPendingPayments>;
  let listRequests: Subject<any>[];
  let getPendingDues: ReturnType<typeof vi.fn>;
  let getPendingDueSummary: ReturnType<typeof vi.fn>;
  let collectDuePayment: ReturnType<typeof vi.fn>;
  let summaryRequests: Subject<any>[];
  let navigate: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    listRequests = [];
    summaryRequests = [];
    navigate = vi.fn();
    getPendingDues = vi.fn().mockImplementation(() => {
      const request = new Subject<any>();
      listRequests.push(request);
      return request;
    });
    getPendingDueSummary = vi.fn().mockImplementation(() => {
      const request = new Subject<any>();
      summaryRequests.push(request);
      return request;
    });
    collectDuePayment = vi.fn().mockReturnValue(of({ message: 'Payment confirmed' }));

    await TestBed.configureTestingModule({
      imports: [PersonalTrainerPendingPayments],
      providers: [{
        provide: PersonalTrainerService,
        useValue: {
          getPendingDues,
          getPendingDueSummary,
          collectDuePayment
        }
      }, { provide: Router, useValue: { navigate } }]
    }).compileComponents();

    fixture = TestBed.createComponent(PersonalTrainerPendingPayments);
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.useRealTimers();
    fixture.destroy();
  });

  it('renders the page and table headers before pending data returns', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent || '';

    expect(text).toContain('Pending Payments');
    expect(text).toContain('Clear Filters');
    expect(text).toContain('Billing Month');
    expect(text).toContain('Loading pending payments');
    expect(getPendingDues).toHaveBeenCalledWith(expect.objectContaining({
      sync: false,
      includeSummary: false
    }));
    expect(getPendingDueSummary).toHaveBeenCalledOnce();
  });

  it('debounces search and unsubscribes the obsolete list request', () => {
    vi.useFakeTimers();
    const originalRequest = listRequests[0];
    const component = fixture.componentInstance;

    component.search = 'sam';
    component.onSearchChange();
    component.search = 'sameer';
    component.onSearchChange();
    vi.advanceTimersByTime(300);

    expect(originalRequest.observers.length).toBe(0);
    expect(getPendingDues).toHaveBeenCalledTimes(2);
    expect(getPendingDues).toHaveBeenLastCalledWith(expect.objectContaining({
      search: 'sameer',
      sync: false,
      includeSummary: false
    }));
  });

  it('refreshes only pending rows and summary after payment succeeds', () => {
    const component = fixture.componentInstance;
    component.collect({
      _id: 'due-1',
      memberId: { _id: 'member-1' },
      remainingMinor: 12500
    });
    component.confirmPayment();

    expect(collectDuePayment).toHaveBeenCalledOnce();
    expect(getPendingDues).toHaveBeenCalledTimes(2);
    expect(getPendingDues).toHaveBeenLastCalledWith(expect.objectContaining({ sync: false }));
    expect(getPendingDueSummary).toHaveBeenCalledTimes(2);
    expect(component.success).toBe('Payment confirmed');
  });

  it('renders actual ledger values, progress, expiry details and existing payment actions', () => {
    const component = fixture.componentInstance;
    summaryRequests[0].next({
      summary: {
        totalOutstanding: 125.5,
        memberCount: 2,
        partialCount: 1,
        unpaidCount: 2,
        dueTodayCount: 1,
        overdueCount: 1
      }
    });
    listRequests[0].next({
      dues: [{
        _id: 'due-1',
        memberId: {
          _id: 'member-1',
          fullName: 'Alex Member',
          legacyMemberId: 'PT-001',
          phone: '9876543210',
          gender: 'Female'
        },
        packageName: 'Strength Plan',
        packageType: 'Monthly',
        billingMonth: 12,
        billingYear: 2026,
        dueDate: '2026-12-20T00:00:00.000Z',
        packageExpiryDate: '2027-01-15T00:00:00.000Z',
        agreedFeeMinor: 50000,
        confirmedPaidMinor: 20000,
        remainingMinor: 30000,
        status: 'OVERDUE'
      }],
      pagination: { totalPages: 1 }
    });
    listRequests[0].complete();
    summaryRequests[0].complete();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('₹125.50');
    expect(text).toContain('Alex Member');
    expect(text).toContain('PT-001');
    expect(text).toContain('Strength Plan');
    expect(text).toContain('Payment due date');
    expect(text).toContain('Training plan expiry');
    expect(text).toContain('₹500.00');
    expect(text).toContain('₹200.00');
    expect(text).toContain('₹300.00');
    expect(text).toContain('40% paid');
    expect(text).toContain('Overdue');

    const whatsapp = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.whatsapp-button');
    expect(whatsapp?.href).toContain('https://wa.me/919876543210?text=');
    expect(decodeURIComponent(whatsapp?.href.split('?text=')[1] || ''))
      .toContain('Hello Alex Member Mam,');

    const collectButton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
      .find(button => button.textContent?.includes('Collect Payment'));
    collectButton?.click();
    fixture.detectChanges();
    expect(component.selectedDue?._id).toBe('due-1');
    expect(component.paymentAmount).toBe('300.00');
  });

  it('clamps progress safely and keeps dashboard navigation available', () => {
    const component = fixture.componentInstance;

    expect(component.paymentProgress({ agreedFeeMinor: 0, confirmedPaidMinor: 0 })).toBe(0);
    expect(component.paymentProgress({ agreedFeeMinor: 100, confirmedPaidMinor: 250 })).toBe(100);
    component.backToDashboard();
    expect(navigate).toHaveBeenCalledWith(['/trainer/dashboard']);
  });
});
