import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { DashboardService } from '../../services/dashboard';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerDashboard } from './personal-trainer-dashboard';

describe('PersonalTrainerDashboard overview', () => {
  let fixture: ComponentFixture<PersonalTrainerDashboard>;
  let component: PersonalTrainerDashboard;
  let summaryResponse: Subject<any>;
  let financialResponse: Subject<any>;
  let pendingResponse: Subject<any>;
  let financialRequest: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    summaryResponse = new Subject<any>();
    financialResponse = new Subject<any>();
    pendingResponse = new Subject<any>();
    financialRequest = vi.fn().mockReturnValue(financialResponse);
    const service = {
      getDashboardSummary: vi.fn().mockReturnValue(summaryResponse),
      getDashboardAttendanceSummary: vi.fn().mockReturnValue(of({ success: true, todayAttendance: 0 })),
      getDashboardFinancials: financialRequest,
      getDashboardSessions: vi.fn().mockReturnValue(of({ success: true, upcomingSessions: [] })),
      getDashboardExpiringPlans: vi.fn().mockReturnValue(of({ success: true, expiringPlans: [] })),
      getTodaysBirthdays: vi.fn().mockReturnValue(of({ success: true, members: [] })),
      getPendingDues: vi.fn().mockReturnValue(pendingResponse),
      invalidateDashboardCache: vi.fn()
    };

    await TestBed.configureTestingModule({
      imports: [PersonalTrainerDashboard],
      providers: [
        { provide: PersonalTrainerService, useValue: service },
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

    summaryResponse.next({ success: true, summary: { totalMembers: 8, activeMembers: 6 } });
    summaryResponse.complete();
    fixture.detectChanges();

    const updatedText = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(updatedText).toContain('Total Members');
    expect(updatedText).toContain('8');
    expect(updatedText).toContain('Active Members');
    expect(component.financialLoading).toBe(true);
    expect(updatedText).not.toContain('₹0.00');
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
});
