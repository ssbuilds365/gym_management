import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { Payments } from './payments';
import { PaymentService } from '../../services/payment';
import { DashboardService } from '../../services/dashboard';
import { ManagementService } from '../../services/management';

describe('Payments', () => {
  let component: Payments;
  let fixture: ComponentFixture<Payments>;
  let paymentService: {
    getEligibleMembers: ReturnType<typeof vi.fn>;
    getPayments: ReturnType<typeof vi.fn>;
    getMemberPayments: ReturnType<typeof vi.fn>;
    createPayment: ReturnType<typeof vi.fn>;
    recordPersonalTrainingPayment: ReturnType<typeof vi.fn>;
  };
  let managementService: {
    getSettings: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    paymentService = {
      getEligibleMembers: vi.fn().mockReturnValue(of({
        success: true,
        members: [{
          _id: 'member-1',
          fullName: 'Member 1',
          phone: '5551234',
          totalFee: 100,
          alreadyPaid: 40,
          pendingAmount: 60,
          memberships: [{
            _id: 'membership-1',
            planId: { planName: 'Monthly' },
            planPrice: 100,
            paidAmount: 40,
            pendingAmount: 60,
            status: 'Active'
          }]
        }]
      })),
      getPayments: vi.fn().mockReturnValue(of({
        payments: [],
        summary: {
          totalTransactions: 0,
          totalCollection: 0,
          pendingTransactions: 0,
          totalOutstanding: 0
        },
        pagination: { currentPage: 1, totalPayments: 0, totalPages: 0 }
      })),
      getMemberPayments: vi.fn().mockReturnValue(of({ success: true, payments: [] })),
      createPayment: vi.fn().mockReturnValue(of({ success: true })),
      recordPersonalTrainingPayment: vi.fn().mockReturnValue(of({ success: true }))
    };
    managementService = {
      getSettings: vi.fn().mockReturnValue(of({
        business: { gstEnabled: false, gstPercentage: 0 }
      }))
    };

    await TestBed.configureTestingModule({
      imports: [Payments],
      providers: [
        { provide: PaymentService, useValue: paymentService },
        { provide: ManagementService, useValue: managementService },
        { provide: DashboardService, useValue: { requestRefresh: vi.fn() } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Payments);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders labeled mobile payment cards with role-specific fee fields and actions', async () => {
    const viewReceipt = vi.spyOn(component, 'viewReceipt').mockImplementation(() => {});
    const generateReceipt = vi.spyOn(component, 'generateReceipt').mockImplementation(() => {});
    const printReceipt = vi.spyOn(component, 'printVerifiedReceipt').mockImplementation(() => {});
    const payment = {
      _id: 'payment-1',
      receiptNumber: 'RECEIPT-VERY-LONG-REFERENCE-123456789',
      memberId: {
        _id: 'member-payment-123',
        fullName: 'Alex Member',
        phone: '5551234'
      },
      amount: 1250,
      agreedFee: 5000,
      totalPaid: 3250,
      remainingBalance: 1750,
      paymentMethod: 'Bank Transfer',
      paymentDate: '2026-12-12T00:00:00.000Z',
      status: 'Success',
      paymentStatus: 'PARTIALLY PAID'
    };
    paymentService.getPayments.mockReturnValueOnce(of({
      payments: [payment],
      summary: {
        totalTransactions: 1,
        totalCollection: 1250,
        pendingTransactions: 0,
        totalOutstanding: 1750
      },
      pagination: { currentPage: 1, totalPayments: 1, totalPages: 1 }
    }));
    component.loadPayments();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.payments).toHaveLength(1);
    expect(component.errorMessage).toBe('');
    expect(fixture.nativeElement.querySelector('.payment-history-table')).not.toBeNull();
    let paymentRow = fixture.nativeElement.querySelector(
      '.payment-record-row'
    ) as HTMLElement;
    expect(paymentRow.querySelector('[data-label="Amount"]')?.textContent)
      .toContain('₹1,250.00');
    expect(paymentRow.querySelector('.payment-member-id')?.textContent)
      .toContain('member-payment-123');
    let receiptButtons = Array.from(
      paymentRow.querySelectorAll('.receipt-actions .receipt-btn')
    ) as HTMLButtonElement[];
    expect(receiptButtons).toHaveLength(3);
    receiptButtons[0].click();
    receiptButtons[1].click();
    receiptButtons[2].click();
    expect(viewReceipt).toHaveBeenCalledWith(payment);
    expect(generateReceipt).toHaveBeenCalledWith(payment);
    expect(printReceipt).toHaveBeenCalledWith(payment);
    expect(paymentRow.querySelector('[data-label="Agreed Fee"]')).toBeNull();

    fixture.componentRef.setInput('businessType', 'Personal Trainer');
    fixture.detectChanges();
    paymentRow = fixture.nativeElement.querySelector('.payment-record-row') as HTMLElement;

    expect(paymentRow.querySelector('[data-label="Current Payment"]')).not.toBeNull();
    expect(paymentRow.querySelector('[data-label="Agreed Fee"]')?.textContent)
      .toContain('₹5,000.00');
    expect(paymentRow.querySelector('[data-label="Total Paid"]')?.textContent)
      .toContain('₹3,250.00');
    expect(paymentRow.querySelector('[data-label="Remaining"]')?.textContent)
      .toContain('₹1,750.00');
    receiptButtons = Array.from(
      paymentRow.querySelectorAll('.receipt-actions .receipt-btn')
    ) as HTMLButtonElement[];
    expect(receiptButtons).toHaveLength(3);
    receiptButtons[0].click();
    receiptButtons[1].click();
    receiptButtons[2].click();
    expect(viewReceipt).toHaveBeenCalledTimes(2);
    expect(generateReceipt).toHaveBeenCalledTimes(2);
    expect(printReceipt).toHaveBeenCalledTimes(2);
  });

  it('creates without dereferencing a missing membership GST snapshot', () => {
    component.openPaymentForm();
    expect(() => fixture.detectChanges()).not.toThrow();
    expect(component.selectedMembership).toBeNull();
  });

  it('loads eligible members from the backend for the selected category', () => {
    component.openPaymentForm();
    expect(paymentService.getEligibleMembers).toHaveBeenCalledWith('gym-membership');
    expect(managementService.getSettings).toHaveBeenCalled();
    expect(component.members.map(member => member._id)).toEqual(['member-1']);
    expect(component.members[0].pendingAmount).toBe(60);
  });

  it('shows saved GST values without repricing a membership after settings change', () => {
    managementService.getSettings.mockReturnValue(of({
      business: { gstEnabled: true, gstPercentage: 18 }
    }));
    paymentService.getEligibleMembers.mockReturnValue(of({
      success: true,
      members: [{
        _id: 'member-1',
        fullName: 'Member 1',
        phone: '5551234',
        totalFee: 118,
        alreadyPaid: 0,
        pendingAmount: 118,
        memberships: [{
          _id: 'membership-1',
          planId: { planName: 'Monthly' },
          planPrice: 118,
          paidAmount: 0,
          pendingAmount: 118,
          status: 'Active',
          gstSnapshot: {
            enabled: true,
            taxableAmount: 100,
            gstPercentage: 18,
            totalTax: 18,
            totalAmount: 118,
            taxInclusive: true
          }
        }]
      }]
    }));

    component.openPaymentForm();
    component.selectedMemberId = 'member-1';
    component.onMemberChange();
    component.selectedMembershipId = 'membership-1';
    component.onMembershipChange();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Taxable amount: ₹100.00');
    expect(fixture.nativeElement.textContent).toContain('GST amount: ₹18.00');
    expect(fixture.nativeElement.textContent).toContain('Final amount including GST: ₹118.00');
    expect(fixture.nativeElement.textContent).toContain('payment uses the saved membership tax invoice');
  });

  it('loads separate PT eligible packages after payment category changes', () => {
    paymentService.getEligibleMembers.mockReturnValueOnce(of({
      success: true,
      members: [{
        _id: 'pt-member',
        fullName: 'PT Member',
        phone: '5559876',
        totalFee: 500,
        alreadyPaid: 200,
        pendingAmount: 300,
        ptPackages: [{
          _id: 'pt-package',
          packageName: 'PT Monthly',
          totalFee: 500,
          alreadyPaid: 200,
          pendingAmount: 300
        }]
      }]
    }));

    component.showPaymentForm = true;
    component.paymentCategory = 'personal-training';
    component.onPaymentCategoryChange();
    component.selectedMemberId = 'pt-member';
    component.onMemberChange();
    component.selectedPTPackageId = 'pt-package';
    component.onPTPackageChange();

    expect(paymentService.getEligibleMembers).toHaveBeenCalledWith('personal-training');
    expect(component.selectedPTPackage?._id).toBe('pt-package');
    expect(component.pendingAmount).toBe(300);
  });

  it('uses the PT ledger rather than membership payment API for PT collections', () => {
    component.paymentCategory = 'personal-training';
    component.selectedMemberId = 'pt-member';
    component.selectedPTPackageId = 'pt-package';
    component.ptPackages = [{
      _id: 'pt-package',
      pendingAmount: 100
    }];
    component.paymentForm.amount = 100;

    component.submitPayment();

    expect(paymentService.recordPersonalTrainingPayment).toHaveBeenCalledWith(
      'pt-package',
      expect.objectContaining({ amount: 100, paymentMethod: 'Cash' })
    );
    expect(paymentService.createPayment).not.toHaveBeenCalled();
  });

  it('defaults the PT payment amount and enables collection for a valid package', () => {
    component.paymentCategory = 'personal-training';
    component.selectedMemberId = 'pt-member';
    component.ptPackages = [{
      _id: 'pt-package',
      pendingAmount: 6000
    }];
    component.selectedPTPackageId = 'pt-package';
    component.onPTPackageChange();
    component.openPaymentForm();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Payment Amount');
    const amountInput = fixture.nativeElement.querySelector('input[name="amount"]') as HTMLInputElement;
    const submitButton = fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;

    expect(component.paymentForm.amount).toBe(6000);
    expect(amountInput).not.toBeNull();
    expect(submitButton.disabled).toBe(false);
  });

  it('blocks PT amounts above the outstanding balance', () => {
    component.paymentCategory = 'personal-training';
    component.selectedMemberId = 'pt-member';
    component.ptPackages = [{ _id: 'pt-package', pendingAmount: 2000 }];
    component.selectedPTPackageId = 'pt-package';
    component.paymentForm.amount = 2500;
    component.openPaymentForm();
    fixture.detectChanges();

    expect(component.canSubmitPayment).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('no more than the outstanding balance');
  });

  it('reuses the same PT request ID when retrying unchanged payment details', () => {
    component.paymentCategory = 'personal-training';
    component.selectedMemberId = 'pt-member';
    component.ptPackages = [{ _id: 'pt-package', pendingAmount: 6000 }];
    component.selectedPTPackageId = 'pt-package';
    component.paymentForm.amount = 3000;
    paymentService.recordPersonalTrainingPayment
      .mockReturnValueOnce(throwError(() => ({ error: { message: 'Temporary failure' } })))
      .mockReturnValueOnce(of({ success: true }));

    component.submitPayment();
    const firstRequestId = paymentService.recordPersonalTrainingPayment.mock.calls[0][1].requestId;
    component.submitPayment();

    expect(firstRequestId).toBeTruthy();
    expect(paymentService.recordPersonalTrainingPayment.mock.calls[1][1].requestId).toBe(firstRequestId);
  });

  it('shows grouped Owner balances and preserves member, collect and WhatsApp actions', () => {
    const member = {
      _id: 'member-balance-123456789',
      fullName: 'Alex Balance',
      phone: '9876543210',
      gender: 'Female',
      totalFee: 5000,
      alreadyPaid: 1500,
      pendingAmount: 3500,
      memberships: [
        {
          _id: 'membership-1',
          planId: { planName: 'Annual Fitness' },
          planPrice: 2500,
          alreadyPaid: 1000,
          pendingAmount: 1500
        },
        {
          _id: 'membership-2',
          planId: { planName: 'Strength Add-on' },
          planPrice: 1500,
          alreadyPaid: 500,
          pendingAmount: 1000
        },
        {
          _id: 'membership-3',
          planId: { planName: 'Locker Access' },
          planPrice: 1000,
          alreadyPaid: 0,
          pendingAmount: 1000
        }
      ]
    };
    paymentService.getEligibleMembers.mockReturnValueOnce(of({
      success: true,
      category: 'gym-membership',
      members: [member]
    }));
    const memberSelected = vi.spyOn(component.memberSelected, 'emit');

    component.togglePendingBalances();
    fixture.detectChanges();

    expect(component.pendingBalanceTotal).toBe(3500);
    expect(component.filteredBalanceMembers).toHaveLength(1);
    expect(component.partialBalanceCount).toBe(2);
    expect(component.unpaidBalanceCount).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('₹3,500.00');
    expect(fixture.nativeElement.textContent).toContain('Annual Fitness');
    expect(fixture.nativeElement.textContent).toContain('Unpaid');
    expect(fixture.nativeElement.textContent).toContain('30% paid');
    expect(fixture.nativeElement.querySelector('.balance-whatsapp-button')?.href)
      .toContain('https://wa.me/919876543210?text=');
    expect(decodeURIComponent(
      fixture.nativeElement.querySelector('.balance-whatsapp-button')?.href.split('?text=')[1] || ''
    )).toContain('Hello Alex Balance Mam,');

    component.balanceStatus = 'UNPAID';
    expect(component.filteredBalanceMembers).toHaveLength(1);
    expect(component.pendingBalanceTotal).toBe(1000);
    component.balanceSearch = 'no matching member';
    expect(component.filteredBalanceMembers).toHaveLength(0);
    component.clearBalanceFilters();
    expect(component.pendingBalanceTotal).toBe(3500);

    component.viewMemberFromBalance(member);
    expect(memberSelected).toHaveBeenCalledWith(member);

    paymentService.getMemberPayments.mockReturnValueOnce(of({
      success: true,
      payments: [{
        _id: 'payment-history-1',
        amount: 1250,
        paymentDate: '2026-12-21T00:00:00.000Z',
        paymentMethod: 'UPI',
        receiptNumber: 'RCPT-001',
        status: 'Success'
      }]
    }));
    const historyButton = fixture.nativeElement.querySelector('.balance-history-button') as HTMLButtonElement;
    historyButton.click();
    fixture.detectChanges();
    expect(paymentService.getMemberPayments).toHaveBeenCalledWith(member._id);
    expect(fixture.nativeElement.textContent).toContain('₹1,250.00');
    expect(fixture.nativeElement.textContent).toContain('RCPT-001');
    component.closeBalancePaymentHistory();

    component.collectFromBalance(member);
    fixture.detectChanges();
    expect(component.showPaymentForm).toBe(true);
    expect(component.selectedMemberId).toBe(member._id);
    expect(component.memberships).toHaveLength(3);
    expect(paymentService.getEligibleMembers).toHaveBeenCalledOnce();
  });
});
