import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { Reports } from './reports';
import { ManagementService } from '../../services/management';
import { MembershipPlanService } from '../../services/membership-plan';
import { PersonalTrainerService } from '../../services/personal-trainer';

describe('Reports', () => {
  let fixture: ComponentFixture<Reports>;
  let component: Reports;
  let management: {
    getReport: ReturnType<typeof vi.fn>;
    getStaff: ReturnType<typeof vi.fn>;
  };
  let personalTrainer: {
    getReports: ReturnType<typeof vi.fn>;
    getReportDetails: ReturnType<typeof vi.fn>;
  };

  const overview = {
    success: true,
    business: { businessName: 'Test Gym', logoUrl: '' },
    period: { from: '2026-11-01', to: '2026-11-04', timezone: 'Asia/Kolkata' },
    summary: {
      totalRevenue: 1200,
      netCollection: 1100,
      pendingFees: 800,
      totalActiveMembers: 20,
      totalMembers: 25,
      newMembers: 3,
      retentionRate: 75,
      retentionCohort: 8,
      retainedMembers: 6,
      averageAttendancePercentage: 30,
      totalTrainers: 2,
      activeTrainers: 1,
      assignedTrainerMembers: 4,
      totalStaff: 3,
      activeStaff: 2,
      gst: { invoices: 0, taxableAmount: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 },
      comparison: { changePercentage: 12.5 }
    },
    charts: {
      monthlyRevenue: [],
      memberGrowth: [],
      attendanceTrend: [],
      membershipPlanDistribution: [],
      paymentStatusDistribution: [],
      paymentMethodCollection: [],
      planWiseRevenue: [],
      dailyCollection: [],
      weekdayAttendance: [],
      peakAttendanceHours: [],
      attendanceSources: {}
    },
    insights: {
      revenueChange: 12.5,
      mostPopularPlan: null,
      upcomingRenewals: 0,
      upcomingRenewalRecords: [],
      expiredMemberships: 0,
      highestRegistrationMonth: null,
      lowAttendanceMembers: [],
      highestAttendanceMembers: [],
      trainerWorkload: []
    },
    capabilities: {
      trainerAttendance: false,
      staffAttendance: false,
      salaryTransactions: false,
      cancellationHistory: false
    }
  };
  const personalTrainerOverview = {
    success: true,
    business: { businessName: 'Trainer Studio' },
    trainer: { name: 'Trainer One' },
    period: { from: '2026-12-01', to: '2026-12-31', timezone: 'Asia/Kolkata', period: 'month' },
    summary: {
      totalRevenue: 500,
      netCollection: 450,
      pendingFees: 125,
      totalExpenses: 120,
      netProfit: 330,
      todayCollection: 50,
      weeklyCollection: 100,
      monthlyCollection: 400,
      totalMembers: 3,
      activeMembers: 2,
      inactiveMembers: 1,
      newMembers: 1,
      retentionCohort: 2,
      retainedMembers: 1,
      retentionRate: 50,
      expiringPlans: 1,
      expiredPlans: 1,
      pendingPaymentMembers: 1,
      totalAttendance: 4,
      averageAttendance: 2,
      presentDays: 3,
      absentDays: 1,
      attendancePercentage: 75,
      totalSessions: 4,
      completedSessions: 1,
      pendingSessions: 2,
      cancelledSessions: 1,
      upcomingSessions: 2
    },
    charts: { dailyCollections: [], expenseCategories: [], attendanceTrend: [] }
  };

  beforeEach(async () => {
    management = {
      getReport: vi.fn((filters: Record<string, any>) => of(filters['detailsOnly']
        ? {
          success: true,
          detail: {
            records: [{ _id: 'payment-1', amount: 1200 }],
            total: 1,
            page: 1,
            totalPages: 1,
            summary: { recordCount: 1, amount: 1200 }
          }
        }
        : overview)),
      getStaff: vi.fn().mockReturnValue(of({ staff: [] }))
    };
    personalTrainer = {
      getReports: vi.fn().mockReturnValue(of(personalTrainerOverview)),
      getReportDetails: vi.fn().mockReturnValue(of({
        success: true,
        records: [{ clientName: 'Client One', amount: 500 }],
        total: 1,
        page: 1,
        pages: 1
      }))
    };

    await TestBed.configureTestingModule({
      imports: [Reports],
      providers: [
        { provide: ManagementService, useValue: management },
        { provide: MembershipPlanService, useValue: { getPlans: vi.fn().mockReturnValue(of({ plans: [] })) } },
        { provide: PersonalTrainerService, useValue: personalTrainer }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(Reports);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads the overview and paginated detail records for the selected period', () => {
    expect(management.getReport).toHaveBeenCalledWith(
      expect.objectContaining({ period: 'month', timezone: expect.any(String) })
    );
    expect(component.report.business.businessName).toBe('Test Gym');
    expect(component.detailTotal).toBe(1);
    expect(component.detailRecords[0]['amount']).toBe(1200);
    expect(component.summaryCards[0].value).toBe('₹1,200.00');
  });

  it('loads Personal Trainer metrics automatically for the full Asia/Kolkata calendar month', () => {
    const gymReportCalls = management.getReport.mock.calls.length;
    fixture.destroy();
    fixture = TestBed.createComponent(Reports);
    component = fixture.componentInstance;
    component.businessType = 'Personal Trainer';
    fixture.detectChanges();

    expect(personalTrainer.getReports).toHaveBeenCalledWith(
      'month',
      expect.stringMatching(/^\d{4}-\d{2}-01$/),
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)
    );
    const [period, from, to] = personalTrainer.getReports.mock.calls.at(-1) as [string, string, string];
    expect(period).toBe('month');
    expect(from.slice(0, 7)).toBe(to.slice(0, 7));
    expect(Number(to.slice(-2))).toBe(new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0)).getUTCDate());
    expect(component.timezone).toBe('Asia/Kolkata');
    expect(component.report?.summary.totalRevenue).toBe(500);
    expect(component.personalTrainerSummaryGroups[0].cards[0].value).toBe('₹500.00');
    component.period = 'custom';
    component.from = '2026-12-10';
    component.to = '2026-12-20';
    component.load();
    expect(personalTrainer.getReports).toHaveBeenLastCalledWith('custom', '2026-12-10', '2026-12-20');
    expect(management.getReport).toHaveBeenCalledTimes(gymReportCalls);
  });

  it('uses the PT report details API instead of the Gym Owner reports service', () => {
    fixture.destroy();
    fixture = TestBed.createComponent(Reports);
    component = fixture.componentInstance;
    component.businessType = 'Personal Trainer';
    fixture.detectChanges();
    const gymReportCalls = management.getReport.mock.calls.length;

    component.reportType = 'pt-payments';
    component.loadDetails();

    expect(personalTrainer.getReportDetails).toHaveBeenCalledWith(
      'month',
      expect.stringMatching(/^\d{4}-\d{2}-01$/),
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      'pt-payments',
      1,
      25,
      ''
    );
    expect(management.getReport).toHaveBeenCalledTimes(gymReportCalls);
    expect(component.detailRecords[0]['clientName']).toBe('Client One');
  });

  it('does not show stale PT cards when the backend report request fails', () => {
    fixture.destroy();
    personalTrainer.getReports.mockReturnValueOnce(throwError(() => ({
      error: { message: 'Reports unavailable' }
    })));
    fixture = TestBed.createComponent(Reports);
    component = fixture.componentInstance;
    component.businessType = 'Personal Trainer';
    fixture.detectChanges();

    expect(component.report).toBeNull();
    expect(component.errorMessage).toBe('Reports unavailable');
    expect(component.personalTrainerSummaryGroups).toEqual([]);
  });

  it('keeps report options free of removed batch reporting', () => {
    const optionLabels = component.reportOptions.map(option => option.label).join(' ');
    expect(optionLabels.toLowerCase()).not.toContain('batch');
    expect(component.reportOptions.some(option => option.value === 'attendance')).toBe(true);
    expect(component.reportOptions.some(option => option.value === 'gst')).toBe(true);
  });

  it('requests tenant-scoped filters and all-record exports through service query options', () => {
    component.reportType = 'attendance';
    component.attendanceSource = 'QR';
    component.trainerId = 'trainer-1';
    component.loadDetails();

    expect(management.getReport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'attendance',
        attendanceSource: 'QR',
        trainerId: 'trainer-1',
        detailsOnly: true
      })
    );
  });

  it('debounces detail searches and requests the latest search term', async () => {
    component.search = 'kim';
    component.onDetailSearchChange();

    await new Promise(resolve => setTimeout(resolve, 350));

    expect(management.getReport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        detailsOnly: true,
        search: 'kim',
        page: 1
      })
    );
  });
});
