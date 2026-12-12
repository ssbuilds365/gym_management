import { ComponentFixture, TestBed } from '@angular/core/testing';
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

  beforeEach(async () => {
    listRequests = [];
    getPendingDues = vi.fn().mockImplementation(() => {
      const request = new Subject<any>();
      listRequests.push(request);
      return request;
    });
    getPendingDueSummary = vi.fn().mockReturnValue(new Subject<any>());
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
      }]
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
});
