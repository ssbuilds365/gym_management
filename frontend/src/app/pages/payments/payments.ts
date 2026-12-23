
import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { finalize, Subscription } from 'rxjs';

import { PaymentService } from '../../services/payment';
import { DashboardService } from '../../services/dashboard';
import { ManagementService } from '../../services/management';
import { environment } from '../../../environments/environment';
import { GST_STATES } from '../../utils/gst-states';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { createWhatsAppUrl, normalizeIndianMobile } from '../../utils/whatsapp';
import { formatMemberGreeting } from '../../utils/member-greeting';

type PaymentCategory = 'gym-membership' | 'personal-training';

interface EligibleMember {
  _id: string;
  fullName: string;
  phone: string;
  gender?: string | null;
  totalFee: number;
  alreadyPaid: number;
  pendingAmount: number;
  memberships?: any[];
  ptPackages?: any[];
}

@Component({
  selector: 'app-payments',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './payments.html',
  styleUrl: './payments.scss'
})
export class Payments implements OnInit, OnChanges, OnDestroy {
  readonly appName = environment.appName;
  @Input() active = false;
  @Input() businessType = 'Gym';
  @Output() memberSelected = new EventEmitter<any>();

  payments: any[] = [];
  paymentSearch = '';
  members: EligibleMember[] = [];
  memberSearch = '';
  memberships: any[] = [];
  ptPackages: any[] = [];
  paymentCategory: PaymentCategory = 'gym-membership';
  currentPage = 1;
  readonly pageLimit = 25;
  totalPayments = 0;
  totalPages = 0;
  paymentSummary = {
    totalTransactions: 0,
    totalCollection: 0,
    pendingTransactions: 0,
    totalOutstanding: null as number | null
  };
  paymentSummaryLoaded = false;
  private queuedPaymentPage?: number;
  private lastLoadedAt = 0;
  private eligibleMembersRequest?: Subscription;
  private eligibleMembersRequestSequence = 0;
  private eligibleMembersCategory: PaymentCategory | null = null;
  private pendingCollectionMemberId = '';
  private eligibleMembersCache = new Map<PaymentCategory, {
    members: EligibleMember[];
    loadedAt: number;
  }>();
  private readonly rupeeFormatter = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  });
  private gstSettingsRequest?: Subscription;
  private balanceHistoryRequest?: Subscription;
  private ptPaymentsRequest?: Subscription;
  private ptPaymentRequestId = '';
  private ptPaymentRequestFingerprint = '';

  loading = false;
  membersLoading = false;
  membershipsLoading = false;
  savingPayment = false;
  receiptLoadingId = '';

  errorMessage = '';
  successMessage = '';
  receiptErrorMessage = '';
  readonly gstStates = GST_STATES;
  gstSettingsLoading = false;
  gstSettingsError = '';
  gstSettings: { gstEnabled: boolean; gstPercentage: number } | null = null;

  showPaymentForm = false;
  pendingBalancesOpen = false;
  balanceCategory: PaymentCategory = 'gym-membership';
  balanceSearch = '';
  balanceStatus = '';
  balancesError = '';
  balanceHistoryMember: EligibleMember | null = null;
  balancePaymentHistory: any[] = [];
  balanceHistoryLoading = false;
  balanceHistoryError = '';

  selectedMemberId = '';
  selectedMembershipId = '';
  selectedPTPackageId = '';

  paymentForm: any = {
    amount: null,
    paymentMethod: 'Cash',
    paymentType: 'Membership Fee',
    transactionId: '',
    paymentDate: new Date().toISOString().slice(0, 10),
    notes: '',
    placeOfSupplyStateCode: ''
  };

  constructor(
    private paymentService: PaymentService,
    private dashboardService: DashboardService,
    private managementService: ManagementService,
    private personalTrainerService: PersonalTrainerService,
    private changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    if (this.businessType === 'Personal Trainer') this.paymentCategory = 'personal-training';
    this.loadPayments();
  }

  ngOnDestroy(): void {
    this.eligibleMembersRequest?.unsubscribe();
    this.gstSettingsRequest?.unsubscribe();
    this.balanceHistoryRequest?.unsubscribe();
    this.ptPaymentsRequest?.unsubscribe();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (
      changes['active'] &&
      !changes['active'].firstChange &&
      this.active &&
      (!this.lastLoadedAt || Date.now() - this.lastLoadedAt >= 60_000)
    ) {
      this.loadPayments();
      if (this.showPaymentForm) {
        this.loadEligibleMembers();
        this.loadGSTSettings();
      }
    }
  }

  // Load payment history
  loadPayments(page = this.currentPage): void {
    if (this.businessType === 'Personal Trainer') {
      this.ptPaymentsRequest?.unsubscribe();
      this.currentPage = page;
      this.loading = true;
      this.errorMessage = '';
      this.ptPaymentsRequest = this.personalTrainerService
        .getPTPaymentOverview('all', '', '', page, this.pageLimit, this.paymentSearch)
        .pipe(finalize(() => {
          this.loading = false;
          this.changeDetector.markForCheck();
        }))
        .subscribe({
        next: response => {
          this.payments = response?.payments || [];
          const summary = response?.summary;
          if (summary) {
            this.paymentSummary = {
              totalTransactions: summary.totalTransactions,
              totalCollection: summary.personalTrainingCollection,
              pendingTransactions: summary.pendingTransactions,
              totalOutstanding: summary.outstandingFees
            };
            this.paymentSummaryLoaded = true;
            this.totalPayments = response?.pagination?.total ?? summary.totalTransactions;
            this.totalPages = response?.pagination?.totalPages || 0;
            this.currentPage = response?.pagination?.page || page;
          }
          this.lastLoadedAt = Date.now();
        },
        error: error => {
          this.errorMessage = error.error?.message || 'Unable to load Personal Training payments.';
        }
      });
      return;
    }
    if (this.loading) {
      this.queuedPaymentPage = page;
      return;
    }

    this.currentPage = page;
    this.loading = true;
    this.errorMessage = '';

    this.paymentService.getPayments(page, this.pageLimit)
      .pipe(finalize(() => {
        this.loading = false;
        const queuedPage = this.queuedPaymentPage;
        this.queuedPaymentPage = undefined;

        if (queuedPage !== undefined) {
          this.loadPayments(queuedPage);
        }
        this.changeDetector.markForCheck();
      }))
      .subscribe({
      next: (response) => {
        this.payments = response.payments || [];
        if (response.summary) {
          this.paymentSummary = response.summary;
        } else if (response.pagination) {
          this.errorMessage = 'Payment summary is unavailable. Please retry.';
          return;
        } else {
          this.errorMessage = 'Payment summary is unavailable. Please retry.';
          return;
        }
        this.paymentSummaryLoaded = true;
        this.totalPayments =
          response.pagination?.totalPayments ?? response.count ?? 0;
        this.totalPages = response.pagination?.totalPages ?? 1;
        this.currentPage = response.pagination?.currentPage ?? 1;
        this.lastLoadedAt = Date.now();
      },
      error: (error) => {
        console.error('Payments loading error:', error);
        this.errorMessage = error.error?.message || 'Unable to load payments.';
      }
    });
  }

  loadEligibleMembers(category: PaymentCategory = this.paymentCategory, force = false): void {
    const requestSequence = ++this.eligibleMembersRequestSequence;
    this.eligibleMembersRequest?.unsubscribe();
    this.eligibleMembersRequest = undefined;
    if (this.eligibleMembersCategory !== category) this.members = [];
    this.eligibleMembersCategory = category;

    const cached = this.eligibleMembersCache.get(category);
    if (
      this.businessType !== 'Personal Trainer' &&
      !force &&
      cached &&
      Date.now() - cached.loadedAt < 30_000
    ) {
      this.members = cached.members;
      this.membersLoading = false;
      this.balancesError = '';
      this.selectPendingCollectionMember();
      this.changeDetector.markForCheck();
      return;
    }

    this.membersLoading = true;
    this.balancesError = '';
    if (this.showPaymentForm) this.errorMessage = '';
    this.changeDetector.markForCheck();
    const request = this.businessType === 'Personal Trainer'
      ? this.personalTrainerService.getPTEligibleMembers(this.memberSearch)
      : this.paymentService.getEligibleMembers(category);
    this.eligibleMembersRequest = request
      .pipe(finalize(() => {
        if (requestSequence !== this.eligibleMembersRequestSequence) return;
        this.membersLoading = false;
        this.eligibleMembersRequest = undefined;
        this.changeDetector.markForCheck();
      }))
      .subscribe({
        next: response => {
          if (requestSequence !== this.eligibleMembersRequestSequence) return;
          if (!response?.success || !Array.isArray(response.members)) {
            this.members = [];
            this.balancesError = 'Unable to load members with outstanding balances.';
            if (this.showPaymentForm) this.errorMessage = this.balancesError;
            this.changeDetector.markForCheck();
            return;
          }
          this.members = response.members;
          this.errorMessage = this.showPaymentForm ? '' : this.errorMessage;
          if (this.businessType !== 'Personal Trainer') {
            this.eligibleMembersCache.set(category, {
              members: this.members,
              loadedAt: Date.now()
            });
          }
          this.balancesError = '';
          this.selectPendingCollectionMember();
          this.changeDetector.markForCheck();
        },
        error: error => {
          if (requestSequence !== this.eligibleMembersRequestSequence) return;
          console.error('Eligible payment members loading error:', error);
          this.balancesError = error.error?.message || 'Unable to load members with outstanding balances.';
          if (this.showPaymentForm) this.errorMessage = this.balancesError;
          this.members = [];
          this.changeDetector.markForCheck();
        }
      });
  }

  private loadGSTSettings(): void {
    this.gstSettingsRequest?.unsubscribe();
    this.gstSettingsLoading = true;
    this.gstSettingsError = '';
    this.gstSettingsRequest = this.managementService.getSettings()
      .pipe(finalize(() => {
        this.gstSettingsLoading = false;
        this.changeDetector.markForCheck();
      }))
      .subscribe({
        next: response => {
          const business = response?.business;
          if (!business || typeof business.gstEnabled !== 'boolean') {
            this.gstSettings = null;
            this.gstSettingsError = 'Saved GST settings were not returned.';
            return;
          }
          this.gstSettings = {
            gstEnabled: business.gstEnabled,
            gstPercentage: Number(business.gstPercentage || 0)
          };
        },
        error: error => {
          console.error('Payment GST settings loading error:', error);
          this.gstSettings = null;
          this.gstSettingsError = error.error?.message || 'Unable to load saved GST settings.';
        }
      });
  }

  onPaymentCategoryChange(): void {
    this.selectedMemberId = '';
    this.selectedMembershipId = '';
    this.selectedPTPackageId = '';
    this.pendingCollectionMemberId = '';
    this.memberships = [];
    this.ptPackages = [];
    this.paymentForm.amount = null;
    this.resetPTPaymentRequest();
    this.memberSearch = '';
    this.errorMessage = '';
    if (this.paymentCategory === 'personal-training' && this.paymentForm.paymentMethod === 'Razorpay') {
      this.paymentForm.paymentMethod = 'Cash';
    }
    if (this.showPaymentForm) {
      this.loadEligibleMembers(this.paymentCategory);
      if (this.paymentCategory === 'gym-membership') this.loadGSTSettings();
    }
  }

  // Open payment form
  openPaymentForm(): void {
    this.showPaymentForm = true;
    this.successMessage = '';
    this.errorMessage = '';
    this.loadGSTSettings();
    this.loadEligibleMembers();
  }

  // Close payment form
  closePaymentForm(): void {
    this.eligibleMembersRequest?.unsubscribe();
    this.gstSettingsRequest?.unsubscribe();
    this.membersLoading = false;
    this.gstSettingsLoading = false;
    this.gstSettings = null;
    this.gstSettingsError = '';
    this.showPaymentForm = false;
    this.selectedMemberId = '';
    this.selectedMembershipId = '';
    this.selectedPTPackageId = '';
    this.memberships = [];
    this.ptPackages = [];
    this.resetPaymentForm();
  }

  // When member changes
  onMemberChange(): void {
    this.selectedMembershipId = '';
    this.selectedPTPackageId = '';
    this.memberships = [];
    this.ptPackages = [];
    this.resetPTPaymentRequest();
    this.successMessage = '';
    this.errorMessage = '';
    const member = this.selectedMember;
    this.memberships = member?.memberships || [];
    this.ptPackages = member?.ptPackages || [];
  }

  get filteredMembers(): EligibleMember[] {
    const query = this.memberSearch.trim().toLocaleLowerCase();
    if (!query) return this.members;
    return this.members.filter(member =>
      [member.fullName, member._id, member.phone]
        .some(value => String(value || '').toLocaleLowerCase().includes(query))
    );
  }

  get selectedMember(): EligibleMember | null {
    return this.members.find(member => member._id === this.selectedMemberId) || null;
  }

  // Selected membership
  get selectedMembership(): any {
    return this.memberships.find(
      membership => membership._id === this.selectedMembershipId
    ) || null;
  }

  // Remaining membership fees
  get pendingAmount(): number {
    return this.paymentCategory === 'gym-membership'
      ? Number(this.selectedMembership?.pendingAmount || 0)
      : Number(this.selectedPTPackage?.pendingAmount || 0);
  }

  // Select membership
  onMembershipChange(): void {
    this.paymentForm.amount = this.pendingAmount || null;
    this.paymentForm.placeOfSupplyStateCode =
      this.selectedMembership?.placeOfSupplyStateCode || '';
  }

  get selectedPTPackage(): any {
    return this.ptPackages.find(ptPackage => ptPackage._id === this.selectedPTPackageId) || null;
  }

  onPTPackageChange(): void {
    this.paymentForm.amount = this.pendingAmount || null;
    this.resetPTPaymentRequest();
  }

  get canSubmitPayment(): boolean {
    const amount = Number(this.paymentForm.amount);
    const hasSelectedLedger = this.paymentCategory === 'gym-membership'
      ? !!this.selectedMembership
      : !!this.selectedPTPackage;
    return hasSelectedLedger
      && this.pendingAmount > 0
      && Number.isFinite(amount)
      && amount > 0
      && amount <= this.pendingAmount;
  }

  private resetPTPaymentRequest(): void {
    this.ptPaymentRequestId = '';
    this.ptPaymentRequestFingerprint = '';
  }

  private getPTPaymentRequestId(payload: Record<string, unknown>): string {
    const fingerprint = JSON.stringify(payload);
    if (!this.ptPaymentRequestId || this.ptPaymentRequestFingerprint !== fingerprint) {
      this.ptPaymentRequestId = crypto.randomUUID();
      this.ptPaymentRequestFingerprint = fingerprint;
    }
    return this.ptPaymentRequestId;
  }

  // Save payment
  submitPayment(): void {
    if (this.savingPayment) {
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';

    if (!this.selectedMemberId) {
      this.errorMessage = 'Please select a member with an outstanding balance.';
      return;
    }
    if (this.paymentCategory === 'gym-membership' && !this.selectedMembershipId) {
      this.errorMessage = 'Please select a membership.';
      return;
    }
    if (this.paymentCategory === 'personal-training' && !this.selectedPTPackageId) {
      this.errorMessage = 'Please select a PT package.';
      return;
    }

    const amount = Number(this.paymentForm.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      this.errorMessage = 'Please enter a valid payment amount.';
      return;
    }

    if (amount > this.pendingAmount) {
      this.errorMessage = 'Payment cannot exceed the pending amount.';
      return;
    }

    if (!this.paymentForm.paymentMethod) {
      this.errorMessage = 'Please select a payment method.';
      return;
    }
    if (
      this.paymentCategory === 'gym-membership' &&
      this.selectedMembership?.gstSnapshot?.enabled &&
      !this.selectedMembership.placeOfSupplyStateCode &&
      !this.paymentForm.placeOfSupplyStateCode
    ) {
      this.errorMessage = 'Select the place-of-supply state for the GST invoice.';
      return;
    }

    let request;
    if (this.paymentCategory === 'gym-membership') {
      request = this.paymentService.createPayment({
          memberId: this.selectedMemberId,
          membershipId: this.selectedMembershipId,
          amount,
          paymentMethod: this.paymentForm.paymentMethod,
          paymentType: this.paymentForm.paymentType,
          transactionId: this.paymentForm.transactionId,
          paymentDate: this.paymentForm.paymentDate,
          notes: this.paymentForm.notes,
          placeOfSupplyStateCode: this.paymentForm.placeOfSupplyStateCode
        });
    } else {
      const payload = {
        amount,
        paymentMethod: this.paymentForm.paymentMethod,
        transactionReference: this.paymentForm.transactionId,
        paymentDate: this.paymentForm.paymentDate,
        notes: this.paymentForm.notes,
        dueId: this.selectedPTPackage?.dueId || '',
        billingMonth: this.selectedPTPackage?.billingMonth || null,
        billingYear: this.selectedPTPackage?.billingYear || null
      };
      request = this.paymentService.recordPersonalTrainingPayment(this.selectedPTPackageId, {
        ...payload,
        requestId: this.getPTPaymentRequestId(payload)
      });
    }

    this.savingPayment = true;

    request
      .pipe(finalize(() => {
        this.savingPayment = false;
        this.changeDetector.markForCheck();
      }))
      .subscribe({
      next: (response) => {
        if (response.success) {
          this.successMessage = 'Payment recorded successfully!';
          this.dashboardService.requestRefresh();
          this.eligibleMembersCache.delete(this.paymentCategory);
          this.closePaymentForm();
          this.loadPayments(1);
          if (this.pendingBalancesOpen && this.businessType !== 'Personal Trainer') {
            this.loadEligibleMembers(this.balanceCategory, true);
          }
        }
      },
      error: (error) => {
        console.error('Create payment error:', error);
        this.errorMessage =
          error.error?.message || 'Unable to record payment.';
      }
    });
  }

  // Reset form fields
  resetPaymentForm(): void {
    this.resetPTPaymentRequest();
    this.paymentForm = {
      amount: null,
      paymentMethod: 'Cash',
      paymentType: 'Membership Fee',
      transactionId: '',
      paymentDate: new Date().toISOString().slice(0, 10),
      notes: '',
      placeOfSupplyStateCode: ''
    };
  }

  get totalCollection(): number {
    return this.paymentSummary.totalCollection;
  }

  get totalTransactions(): number {
    return this.paymentSummary.totalTransactions;
  }

  get pendingTransactions(): number {
    return this.paymentSummary.pendingTransactions;
  }

  get hasOutstandingSummary(): boolean {
    const value = this.paymentSummary.totalOutstanding;
    return typeof value === 'number' && Number.isFinite(value);
  }

  get totalOutstanding(): number {
    return Number(this.paymentSummary.totalOutstanding || 0);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || this.loading) {
      return;
    }

    this.loadPayments(page);
  }

  searchPayments(): void {
    if (this.businessType !== 'Personal Trainer') return;
    this.currentPage = 1;
    this.loadPayments(1);
  }

  togglePendingBalances(): void {
    this.pendingBalancesOpen = !this.pendingBalancesOpen;
    if (!this.pendingBalancesOpen) return;
    this.loadEligibleMembers(this.balanceCategory);
  }

  onBalanceCategoryChange(): void {
    this.balanceSearch = '';
    this.balanceStatus = '';
    this.loadEligibleMembers(this.balanceCategory);
  }

  clearBalanceFilters(): void {
    this.balanceSearch = '';
    this.balanceStatus = '';
  }

  get filteredBalanceMembers(): EligibleMember[] {
    if (this.eligibleMembersCategory !== this.balanceCategory) return [];
    const query = this.balanceSearch.trim().toLocaleLowerCase();
    return this.members.filter(member => {
      const matchesSearch = !query ||
        [member.fullName, member._id, member.phone]
          .some(value => String(value || '').toLocaleLowerCase().includes(query));
      if (!matchesSearch) return false;
      if (!this.balanceStatus) return true;
      const plans = this.balancePlans(member);
      return plans.some(plan => this.balancePaymentStatus(plan) === this.balanceStatus);
    });
  }

  get pendingBalancePlanRows(): any[] {
    return this.filteredBalanceMembers.flatMap(member => this.balancePlans(member))
      .filter(plan => Number(plan?.pendingAmount) > 0)
      .filter(plan => !this.balanceStatus || this.balancePaymentStatus(plan) === this.balanceStatus);
  }

  get pendingBalanceTotal(): number {
    const minorTotal = this.pendingBalancePlanRows.reduce((total, plan) => {
      const pending = Number(plan.pendingAmount);
      return total + (Number.isFinite(pending) && pending > 0 ? Math.round(pending * 100) : 0);
    }, 0);
    return minorTotal / 100;
  }

  get partialBalanceCount(): number {
    return this.pendingBalancePlanRows
      .filter(plan => this.balancePaymentStatus(plan) === 'PARTIALLY PAID').length;
  }

  get unpaidBalanceCount(): number {
    return this.pendingBalancePlanRows
      .filter(plan => this.balancePaymentStatus(plan) === 'UNPAID').length;
  }

  formatRupees(amount: unknown): string {
    const value = Number(amount);
    return this.rupeeFormatter.format(Number.isFinite(value) ? value : 0);
  }

  balancePaymentStatus(plan: any): 'PARTIALLY PAID' | 'UNPAID' {
    const paid = Number(plan?.alreadyPaid ?? plan?.paidAmount);
    return Number.isFinite(paid) && paid > 0 ? 'PARTIALLY PAID' : 'UNPAID';
  }

  balanceProgress(total: unknown, paid: unknown): number {
    const agreed = Number(total);
    const received = Number(paid);
    if (!Number.isFinite(agreed) || agreed <= 0 || !Number.isFinite(received) || received < 0) return 0;
    return Math.max(0, Math.min(100, Math.round((received / agreed) * 100)));
  }

  hasBalanceProgress(total: unknown, paid: unknown): boolean {
    const agreed = Number(total);
    const received = Number(paid);
    return Number.isFinite(agreed) && agreed > 0 &&
      Number.isFinite(received) && received >= 0;
  }

  balancePlanName(plan: any): string {
    return plan?.planId?.planName || plan?.packageName || 'Training Plan';
  }

  balancePlanType(plan: any): string {
    return plan?.packageType || (this.balanceCategory === 'gym-membership' ? 'Membership' : 'Personal Training');
  }

  collectFromBalance(member: EligibleMember): void {
    if (this.paymentCategory !== this.balanceCategory) {
      this.paymentCategory = this.balanceCategory;
      this.onPaymentCategoryChange();
    }
    this.pendingCollectionMemberId = member._id;
    this.openPaymentForm();
    this.selectPendingCollectionMember();
  }

  viewMemberFromBalance(member: EligibleMember): void {
    this.memberSelected.emit(member);
  }

  openBalancePaymentHistory(member: EligibleMember): void {
    if (!member?._id) return;
    this.balanceHistoryRequest?.unsubscribe();
    this.balanceHistoryMember = member;
    this.balancePaymentHistory = [];
    this.balanceHistoryError = '';
    this.balanceHistoryLoading = true;
    this.balanceHistoryRequest = this.paymentService.getMemberPayments(member._id)
      .pipe(finalize(() => {
        this.balanceHistoryLoading = false;
        this.balanceHistoryRequest = undefined;
        this.changeDetector.markForCheck();
      }))
      .subscribe({
        next: response => {
          if (!response?.success || !Array.isArray(response.payments)) {
            this.balanceHistoryError = 'Unable to load payment history.';
            return;
          }
          this.balancePaymentHistory = response.payments;
        },
        error: error => {
          this.balanceHistoryError = error.error?.message || 'Unable to load payment history.';
        }
      });
  }

  closeBalancePaymentHistory(): void {
    this.balanceHistoryRequest?.unsubscribe();
    this.balanceHistoryRequest = undefined;
    this.balanceHistoryMember = null;
    this.balancePaymentHistory = [];
    this.balanceHistoryLoading = false;
    this.balanceHistoryError = '';
  }

  whatsappBalanceReminder(member: EligibleMember): string {
    if (!normalizeIndianMobile(member.phone)) return '';
    const message = `${formatMemberGreeting(member.fullName || 'Member', member.gender)} this is a friendly reminder that your outstanding SS Fitness Manager balance is ${this.formatRupees(member.pendingAmount)}. Please contact us when convenient to arrange payment. Thank you.`;
    return createWhatsAppUrl(member.phone, message);
  }

  private balancePlans(member: EligibleMember): any[] {
    return this.balanceCategory === 'gym-membership'
      ? member.memberships || []
      : member.ptPackages || [];
  }

  private selectPendingCollectionMember(): void {
    if (!this.pendingCollectionMemberId) return;
    const member = this.members.find(item => item._id === this.pendingCollectionMemberId);
    if (!member) return;
    this.selectedMemberId = member._id;
    this.onMemberChange();
    this.pendingCollectionMemberId = '';
  }

  formatDate(date: string): string {
    return new Date(date).toLocaleDateString('en-IN');
  }

  generateReceipt(payment: any): void {
    this.loadReceipt(payment, 'download');
  }

  viewReceipt(payment: any): void {
    this.loadReceipt(payment, 'view');
  }

  printVerifiedReceipt(payment: any): void {
    this.loadReceipt(payment, 'print');
  }

  private loadReceipt(payment: any, action: 'view' | 'download' | 'print'): void {
    if (
      !payment?._id ||
      !['Success', 'Refunded'].includes(payment.status) ||
      this.receiptLoadingId
    ) return;

    const popup = action === 'download'
      ? null
      : window.open('', '_blank', 'width=900,height=900');
    if (action !== 'download' && !popup) {
      this.receiptErrorMessage = 'Please allow pop-ups to view or print the receipt.';
      return;
    }

    this.receiptLoadingId = payment._id;
    this.receiptErrorMessage = '';
    const receiptRequest = this.businessType === 'Personal Trainer'
      ? this.personalTrainerService.getPTPaymentReceipt(payment._id)
      : this.paymentService.getPaymentReceipt(payment._id);
    receiptRequest
      .pipe(finalize(() => {
        this.receiptLoadingId = '';
        this.changeDetector.markForCheck();
      }))
      .subscribe({
        next: response => {
          if (!response?.success || !response.receipt) {
            popup?.close();
            this.receiptErrorMessage = 'Verified receipt details were not returned.';
            return;
          }
          if (action === 'download') {
            this.createReceiptPdf(response.receipt);
          } else if (popup) {
            this.writeReceiptWindow(popup, response.receipt, action === 'print');
          }
        },
        error: error => {
          console.error('Verified receipt loading error:', error);
          popup?.close();
          this.receiptErrorMessage =
            error.error?.message || 'Unable to load the verified payment receipt.';
        }
      });
  }

  private money(value: unknown): string {
    return `INR ${Number(value || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }

  private async createReceiptPdf(receipt: any): Promise<void> {
    const { jsPDF } = await import('jspdf');
    if (this.businessType === 'Personal Trainer') {
      const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
      let y = 18;
      pdf.setFillColor(23, 37, 84);
      pdf.rect(0, 0, 210, 36, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFontSize(16);
      pdf.text('SS FITNESS MANAGER', 16, 16);
      pdf.setFontSize(11);
      pdf.text(receipt.business?.businessName || 'Personal Trainer', 16, 27);
      pdf.setFontSize(8);
      pdf.text(
        [receipt.business?.phone, receipt.business?.email].filter(Boolean).join(' · ') || '',
        16,
        33
      );
      pdf.setTextColor(20, 20, 20);
      y = 48;
      pdf.setFontSize(15);
      pdf.text('Personal Training Payment Receipt', 16, y);
      y += 12;
      pdf.setFontSize(10);
      const rows = [
        ['Receipt Number', receipt.receiptNumber || '-'],
        ['Receipt Date', this.formatDate(receipt.receiptDate)],
        ['Payment Transaction ID', receipt.payment?.transactionId || receipt.paymentTransactionId || '-'],
        ['Transaction Reference', receipt.payment?.transactionReference || '-'],
        ['Trainer', receipt.trainerName || '-'],
        ['Client', receipt.member?.fullName || '-'],
        ['Client ID', receipt.member?.memberId || receipt.member?.id || '-'],
        ['Phone', receipt.member?.phone || '-'],
        ['Training Plan', receipt.plan?.name || '-'],
        ['Total Training Fee', this.money(receipt.plan?.agreedFee)],
        ['Previous Paid Amount', this.money(receipt.payment?.previousPaidAmount)],
        ['Current Payment', this.money(receipt.payment?.amountReceived)],
        ['Total Paid', this.money(receipt.payment?.totalCollected)],
        ['Remaining Balance', this.money(receipt.payment?.remainingBalance)],
        ['Payment Method', receipt.payment?.paymentMethod || '-'],
        ['Payment Date', this.formatDate(receipt.payment?.paymentDate)],
        ['Payment Status', receipt.payment?.paymentStatus || '-'],
        ['Notes', receipt.payment?.notes || '-']
      ];
      rows.forEach(([label, value]) => {
        const valueLines = pdf.splitTextToSize(String(value), 112);
        const rowHeight = Math.max(8, valueLines.length * 5);
        if (y + rowHeight > 280) {
          pdf.addPage();
          y = 18;
        }
        pdf.setFont('helvetica', 'bold');
        pdf.text(String(label), 16, y);
        pdf.setFont('helvetica', 'normal');
        if (label === 'Payment Status') {
          const isPartial = String(value) === 'PARTIALLY PAID';
          pdf.setTextColor(isPartial ? 181 : 22, isPartial ? 119 : 131, isPartial ? 8 : 74);
          pdf.setFont('helvetica', 'bold');
        }
        pdf.text(valueLines, 80, y);
        pdf.setTextColor(20, 20, 20);
        y += rowHeight;
      });
      y += 4;
      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(9);
      pdf.text('Thank you for choosing SS Fitness Manager Pro.', 16, y);
      pdf.save(`PT-Receipt-${receipt.receiptNumber || 'payment'}.pdf`);
      return;
    }
    const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
    const margin = 16;
    const pageWidth = pdf.internal.pageSize.getWidth();
    let y = 17;
    const line = (label: string, value: unknown, emphasize = false): void => {
      const labelWidth = 58;
      const valueLines = pdf.splitTextToSize(
        String(value || '-'),
        pageWidth - margin * 2 - labelWidth
      );
      if (y + Math.max(7, valueLines.length * 4) > 280) {
        pdf.addPage();
        y = 18;
      }
      pdf.setFont('helvetica', emphasize ? 'bold' : 'normal');
      pdf.setFontSize(9);
      pdf.setTextColor(95, 95, 95);
      pdf.text(label, margin, y);
      pdf.setTextColor(emphasize ? 181 : 40, emphasize ? 31 : 40, emphasize ? 43 : 40);
      pdf.text(valueLines, margin + labelWidth, y);
      y += Math.max(7, valueLines.length * 4);
    };
    const section = (title: string): void => {
      y += 3;
      pdf.setDrawColor(225, 225, 225);
      pdf.line(margin, y, pageWidth - margin, y);
      y += 7;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11);
      pdf.setTextColor(37, 38, 48);
      pdf.text(title, margin, y);
      y += 7;
    };
    const formatDate = (date: string | Date) =>
      date ? new Date(date).toLocaleDateString('en-IN') : '-';

    pdf.setFillColor(181, 31, 43);
    pdf.roundedRect(margin, y, 14, 14, 2, 2, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(255, 255, 255);
    pdf.text('SS', margin + 3.2, y + 9);
    pdf.setFontSize(16);
    pdf.setTextColor(181, 31, 43);
    pdf.text(
      pdf.splitTextToSize(receipt.business?.businessName || this.appName, pageWidth - margin * 2 - 20),
      margin + 20,
      y + 6
    );
    pdf.setFontSize(8);
    pdf.setTextColor(100, 100, 100);
    pdf.text('PAYMENT RECEIPT', margin + 20, y + 12);
    y += 22;

    line('Business address', receipt.business?.address);
    line('Phone / Email', `${receipt.business?.phone || '-'} / ${receipt.business?.email || '-'}`);
    if (receipt.business?.gstinNumber) line('GSTIN', receipt.business.gstinNumber);
    section('Receipt Details');
    line('Receipt number', receipt.receiptNumber);
    line('Receipt date', formatDate(receipt.receiptDate));
    line('Transaction ID', receipt.payment?.transactionId);
    line('Payment method', receipt.payment?.paymentMethod);
    line('Payment date', formatDate(receipt.paymentDate));
    section('Member Details');
    line('Member name', receipt.member?.fullName);
    line('Member ID', receipt.member?.id);
    line('Phone number', receipt.member?.phone);
    line('Membership plan', receipt.membership?.planName);
    section('Payment Summary');
    line('Total membership fees', this.money(receipt.summary?.totalMembershipFees));
    line('Amount received this transaction', this.money(receipt.payment?.amountReceived), true);
    line('Total amount paid', this.money(receipt.summary?.totalAmountPaid));
    line('Pending amount', this.money(receipt.summary?.pendingAmount), true);
    line('Payment status', receipt.summary?.status, true);

    if (receipt.taxInvoice) {
      section(`GST Tax Invoice · ${receipt.taxInvoice.invoiceNumber}`);
      line('Invoice date', formatDate(receipt.taxInvoice.issueDate));
      line('Legal business name', receipt.taxInvoice.legalBusinessName);
      line('Taxable amount', this.money(receipt.taxInvoice.taxableAmount));
      line('GST rate', `${receipt.taxInvoice.gstPercentage}%`);
      line('Place of supply', `${receipt.taxInvoice.placeOfSupplyStateCode} (${receipt.taxInvoice.componentMode})`);
      if (receipt.taxInvoice.componentMode === 'IGST') {
        line('IGST', this.money(receipt.taxInvoice.igst));
      } else {
        line('CGST', this.money(receipt.taxInvoice.cgst));
        line('SGST', this.money(receipt.taxInvoice.sgst));
      }
      line('Total GST', this.money(receipt.taxInvoice.totalTax));
      line('Tax invoice total', this.money(receipt.taxInvoice.totalAmount), true);
    }

    if (receipt.currentPaymentStatus) {
      y += 2;
      line('Current balance (updated)', this.money(receipt.currentPaymentStatus.pendingAmount));
    }
    y += 7;
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(9);
    pdf.setTextColor(100, 100, 100);
    pdf.text('Thank you for being a member of our gym.', margin, y);
    if (receipt.taxInvoice) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7);
      pdf.text('Payment receipt confirms money received; the GST tax invoice records the taxable supply.', margin, y + 5);
    }
    pdf.save(`receipt-${String(receipt.receiptNumber || 'payment').replace(/[^A-Za-z0-9_-]/g, '')}.pdf`);
  }

  private writeReceiptWindow(popup: Window, receipt: any, autoPrint: boolean): void {
    const escape = (value: unknown) => this.escapeHtml(value);
    if (this.businessType === 'Personal Trainer') {
      const formatDate = (date: string | Date) => date ? new Date(date).toLocaleDateString('en-IN') : '-';
      const payment = receipt.payment || {};
      const business = receipt.business || {};
      const status = payment.paymentStatus || 'STATUS UNAVAILABLE';
      const statusClass = status === 'PARTIALLY PAID'
        ? 'partial'
        : status === 'FULLY PAID'
          ? 'paid'
          : 'unpaid';
      const row = (label: string, value: unknown, highlight = false) =>
        `<div class="row${highlight ? ' highlight' : ''}"><span>${escape(label)}</span><strong>${escape(value ?? '-')}</strong></div>`;
      popup.document.open();
      popup.document.write(`<!doctype html>
        <html><head><meta charset="utf-8"><title>PT Receipt ${escape(receipt.receiptNumber)}</title>
        <style>
          *{box-sizing:border-box}body{margin:0;padding:28px;background:#f4f5f7;color:#202124;font:14px Arial,sans-serif}
          .receipt{max-width:760px;margin:auto;background:#fff;border:1px solid #e3e6eb;padding:36px}
          header{display:flex;gap:14px;align-items:center;border-bottom:3px solid #ef3340;padding-bottom:16px}
          .brand-mark{display:grid;place-items:center;width:48px;height:48px;border-radius:10px;background:#171923;color:#fff;font-size:20px;font-weight:800}
          header h1{margin:0 0 5px;font-size:22px;color:#171923}header small,.muted{color:#667085}
          .receipt-heading{display:flex;justify-content:space-between;align-items:center;margin:24px 0 10px}
          .receipt-heading h2{margin:0;font-size:18px}.badge{border-radius:999px;padding:8px 12px;font-size:11px;font-weight:800}
          .badge.partial{background:#fff4df;color:#a15c00}.badge.paid{background:#e8f7ef;color:#16834b}
          .badge.unpaid{background:#f2f4f7;color:#475467}
          .section{margin-top:22px}.section h3{margin:0 0 7px;font-size:13px;color:#344054}
          .row{display:grid;grid-template-columns:minmax(160px,1fr) 1fr;gap:16px;border-bottom:1px solid #eef0f3;padding:9px 0}
          .row span{color:#667085}.row strong{text-align:right;overflow-wrap:anywhere}
          .row.highlight{background:#fff7f6;color:#b42318;padding:11px}.row.highlight span{color:#b42318}
          .footer{text-align:center;margin-top:28px;padding-top:14px;border-top:1px solid #eef0f3;color:#667085;font-size:12px}
          .actions{text-align:center;margin-top:20px}.actions button{padding:10px 18px;border:0;border-radius:7px;background:#ef3340;color:#fff;font-weight:700;cursor:pointer}
          @media(max-width:600px){body{padding:10px}.receipt{padding:20px}.receipt-heading{align-items:flex-start;gap:10px;flex-direction:column}.row{grid-template-columns:1fr;gap:4px}.row strong{text-align:left}}
          @media print{body{padding:0;background:#fff}.receipt{max-width:none;border:0;padding:0}.actions{display:none}@page{size:A4;margin:14mm}}
        </style></head><body><main class="receipt">
          <header><div class="brand-mark">SS</div><div>
            <h1>${escape(business.businessName || 'Personal Trainer')}</h1>
            <small>SS Fitness Manager Pro · Personal Training Receipt</small>
            <div class="muted">${escape(business.phone || '')}${business.email ? ` · ${escape(business.email)}` : ''}</div>
          </div></header>
          <div class="receipt-heading"><h2>Receipt ${escape(receipt.receiptNumber)}</h2><span class="badge ${statusClass}">${escape(status)}</span></div>
          <div class="section"><h3>Client &amp; transaction</h3>
            ${row('Payment Transaction ID', payment.transactionId || receipt.paymentTransactionId)}
            ${payment.transactionReference ? row('Transaction Reference', payment.transactionReference) : ''}
            ${row('Trainer', receipt.trainerName)}
            ${row('Client', receipt.member?.fullName)}
            ${row('Client ID', receipt.member?.memberId || receipt.member?.id)}
            ${row('Phone', receipt.member?.phone)}
            ${row('Training Plan', receipt.plan?.name)}
            ${row('Payment Date', formatDate(payment.paymentDate))}
            ${row('Payment Method', payment.paymentMethod)}
          </div>
          <div class="section"><h3>Payment summary</h3>
            ${row('Total Training Fee', this.money(receipt.plan?.agreedFee))}
            ${row('Previous Paid Amount', this.money(payment.previousPaidAmount))}
            ${row('Current Payment', this.money(payment.amountReceived), true)}
            ${row('Total Paid', this.money(payment.totalCollected), true)}
            ${row('Remaining Balance', this.money(payment.remainingBalance), true)}
            ${payment.notes ? row('Notes', payment.notes) : ''}
          </div>
          <footer class="footer">Thank you for choosing SS Fitness Manager Pro.</footer>
          <div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>
        </main></body></html>`);
      popup.document.close();
      if (autoPrint) { popup.focus(); popup.print(); }
      return;
    }
    const business = receipt.business || {};
    const payment = receipt.payment || {};
    const member = receipt.member || {};
    const summary = receipt.summary || {};
    const invoice = receipt.taxInvoice;
    const safeLogoUrl = /^https:\/\//i.test(String(business.logoUrl || ''))
      ? business.logoUrl
      : '';
    const row = (label: string, value: unknown, highlight = false) =>
      `<div class="row ${highlight ? 'highlight' : ''}"><span>${escape(label)}</span><strong>${escape(value || '-')}</strong></div>`;
    const formatDate = (date: string | Date) =>
      date ? new Date(date).toLocaleDateString('en-IN') : '-';
    const invoiceRows = invoice
      ? [
          row('Invoice number', invoice.invoiceNumber),
          row('Invoice date', formatDate(invoice.issueDate)),
          row('Legal business name', invoice.legalBusinessName),
          row('GSTIN', invoice.gstinNumber),
          row('Taxable amount', this.money(invoice.taxableAmount)),
          row('GST rate', `${invoice.gstPercentage}%`),
          row('Place of supply', `${invoice.placeOfSupplyStateCode} · ${invoice.componentMode}`),
          invoice.componentMode === 'IGST'
            ? row('IGST', this.money(invoice.igst))
            : `${row('CGST', this.money(invoice.cgst))}${row('SGST', this.money(invoice.sgst))}`,
          row('Total GST', this.money(invoice.totalTax)),
          row('Tax invoice total', this.money(invoice.totalAmount), true)
        ].join('')
      : '';

    popup.document.open();
    popup.document.write(`<!doctype html><html><head><meta charset="utf-8">
      <title>Payment Receipt ${escape(receipt.receiptNumber)}</title>
      <style>
        *{box-sizing:border-box}body{margin:0;padding:28px;background:#f4f5f7;color:#252525;font:14px Arial,sans-serif}
        .receipt{max-width:760px;margin:auto;background:#fff;padding:36px;border:1px solid #e6e6e6}
        header{display:flex;align-items:center;gap:15px;border-bottom:3px solid #b51f2b;padding-bottom:18px}
        header img{max-width:70px;max-height:60px;object-fit:contain}header h1{margin:0 0 5px;color:#b51f2b;font-size:23px}
        .subtitle{font-size:11px;color:#777;letter-spacing:1px}.section{margin-top:22px}
        .section h2{margin:0 0 8px;padding-bottom:8px;border-bottom:1px solid #e7e7e7;font-size:14px}
        .row{display:flex;justify-content:space-between;gap:18px;padding:8px 0;border-bottom:1px solid #f0f0f0}
        .row span{color:#777}.row strong{text-align:right;overflow-wrap:anywhere}.highlight{color:#b51f2b;background:#fff7f6;padding:10px}
        .footer{text-align:center;margin-top:30px;color:#777;font-size:12px}.actions{text-align:center;margin:20px auto}
        .actions button{padding:10px 18px;border:0;border-radius:6px;background:#b51f2b;color:#fff;cursor:pointer}
        .notice{font-size:11px;color:#777}@media print{body{padding:0;background:#fff}.receipt{border:0}.actions{display:none}@page{size:A4;margin:14mm}}
      </style></head><body><main class="receipt">
      <header>${safeLogoUrl ? `<img src="${escape(safeLogoUrl)}" alt="Business logo">` : '<div style="background:#b51f2b;color:#fff;padding:12px 15px;border-radius:8px;font-weight:bold">SS</div>'}
        <div><h1>${escape(business.businessName || this.appName)}</h1>
        <div class="subtitle">PAYMENT RECEIPT · ${escape(business.address || '')}</div>
        <div class="subtitle">${escape(business.phone || '')} ${escape(business.email || '')}</div>
        ${business.gstinNumber ? `<div class="subtitle">GSTIN: ${escape(business.gstinNumber)}</div>` : ''}</div>
      </header>
      <section class="section"><h2>Receipt details</h2>
        ${row('Receipt number', receipt.receiptNumber)}
        ${row('Receipt date', formatDate(receipt.receiptDate))}
        ${row('Transaction ID', payment.transactionId)}
        ${row('Payment method', payment.paymentMethod)}
        ${row('Payment date', formatDate(receipt.paymentDate))}
      </section>
      <section class="section"><h2>Member details</h2>
        ${row('Member name', member.fullName)}${row('Member ID', member.id)}
        ${row('Phone number', member.phone)}${row('Membership plan', receipt.membership?.planName)}
      </section>
      <section class="section"><h2>Payment summary</h2>
        ${row('Total membership fees', this.money(summary.totalMembershipFees))}
        ${row('Amount received this transaction', this.money(payment.amountReceived), true)}
        ${row('Total amount paid', this.money(summary.totalAmountPaid))}
        ${row('Pending amount', this.money(summary.pendingAmount), true)}
        ${row('Payment status', summary.status, true)}
      </section>
      ${invoice ? `<section class="section"><h2>GST Tax Invoice</h2>${invoiceRows}</section>` : ''}
      <footer class="footer"><p>Thank you for being a member of our gym.</p>
        <p class="notice">Payment receipt confirms money received${invoice ? '; the GST tax invoice records the taxable supply.' : '.'}</p></footer>
      </main><div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>
      </body></html>`);
    popup.document.close();
    if (autoPrint) {
      popup.focus();
      popup.print();
    }
  }

  // Escape dynamic values before inserting them into receipt HTML
  escapeHtml(value: any): string {
    return String(value ?? '').replace(/[&<>"']/g, (char) => {
      const entities: { [key: string]: string } = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      };

      return entities[char];
    });
  }

  // Print Payment Receipt
  printReceipt(payment: any): void {
    this.printVerifiedReceipt(payment);
    return;

    if (!payment || payment.status !== 'Success') {
      return;
    }

    const business = JSON.parse(
      localStorage.getItem('business') || '{}'
    );

    const businessName = this.escapeHtml(
      business.businessName || 'SS FITNESS'
    );

    const memberName = this.escapeHtml(
      payment.memberId?.fullName || 'Member'
    );

    const memberPhone = this.escapeHtml(
      payment.memberId?.phone || '-'
    );

    const receiptNumber = this.escapeHtml(
      payment.receiptNumber || '-'
    );

    const paymentMethod = this.escapeHtml(
      payment.paymentMethod || '-'
    );

    const paymentType = this.escapeHtml(
      payment.paymentType || 'Membership Fee'
    );

    const transactionId = this.escapeHtml(
      payment.transactionId || '-'
    );

    const notes = this.escapeHtml(payment.notes || '-');

    const amount = Number(payment.amount || 0);

    const formattedAmount = amount.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

    const formattedDate = this.escapeHtml(
      this.formatDate(payment.paymentDate)
    );

    const popup = window.open('', '_blank', 'width=800,height=900');

    if (!popup) {
      alert('Please allow pop-ups to print your receipt.');
      return;
    }
    const receiptPopup = popup!;

    const receiptHTML = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Payment Receipt - ${receiptNumber}</title>

        <style>
          * {
            box-sizing: border-box;
          }

          body {
            font-family: Arial, sans-serif;
            background: #f4f4f4;
            padding: 30px;
            color: #222;
          }

          .receipt {
            max-width: 650px;
            margin: auto;
            background: #fff;
            padding: 40px;
            border: 1px solid #ddd;
          }

          .header {
            text-align: center;
            border-bottom: 3px solid #e53935;
            padding-bottom: 20px;
          }

          .logo {
            display: inline-block;
            background: #e53935;
            color: #fff;
            font-size: 25px;
            font-weight: bold;
            padding: 12px 18px;
            border-radius: 10px;
          }

          h1 {
            margin: 12px 0 5px;
            font-size: 25px;
          }

          .subtitle {
            color: #777;
            font-size: 12px;
          }

          .paid {
            display: inline-block;
            background: #e8f7ef;
            color: #16834b;
            padding: 7px 18px;
            border-radius: 20px;
            font-weight: bold;
            margin-top: 15px;
          }

          .section {
            margin-top: 25px;
          }

          .section h3 {
            font-size: 14px;
            border-bottom: 1px solid #ddd;
            padding-bottom: 10px;
          }

          .row {
            display: flex;
            justify-content: space-between;
            gap: 15px;
            padding: 11px 0;
            border-bottom: 1px solid #eee;
            font-size: 13px;
          }

          .row span:first-child {
            color: #777;
          }

          .amount {
            margin-top: 25px;
            background: #fff5f5;
            padding: 20px;
            text-align: center;
            border-radius: 8px;
          }

          .amount strong {
            display: block;
            font-size: 30px;
            color: #e53935;
            margin-top: 8px;
          }

          .footer {
            text-align: center;
            margin-top: 35px;
            color: #777;
            font-size: 12px;
          }

          .print-btn {
            display: block;
            margin: 25px auto;
            background: #e53935;
            color: white;
            padding: 12px 25px;
            border: none;
            border-radius: 7px;
            cursor: pointer;
          }

          @media print {
            body {
              background: #fff;
              padding: 0;
            }

            .receipt {
              border: none;
            }

            .print-btn {
              display: none;
            }

            @page {
              size: A4;
              margin: 15mm;
            }
          }
        </style>
      </head>

      <body>

        <div class="receipt">

          <div class="header">
            <div class="logo">SS</div>
            <h1>${businessName}</h1>
            <div class="subtitle">
              ${this.appName.toUpperCase()} · PAYMENT RECEIPT
            </div>
            <span class="paid">PAYMENT SUCCESSFUL</span>
          </div>

          <div class="section">
            <h3>Receipt Details</h3>

            <div class="row">
              <span>Receipt Number</span>
              <strong>${receiptNumber}</strong>
            </div>

            <div class="row">
              <span>Payment Date</span>
              <strong>${formattedDate}</strong>
            </div>
          </div>

          <div class="section">
            <h3>Member Details</h3>

            <div class="row">
              <span>Member Name</span>
              <strong>${memberName}</strong>
            </div>

            <div class="row">
              <span>Phone Number</span>
              <strong>${memberPhone}</strong>
            </div>
          </div>

          <div class="section">
            <h3>Payment Details</h3>

            <div class="row">
              <span>Payment Type</span>
              <strong>${paymentType}</strong>
            </div>

            <div class="row">
              <span>Payment Method</span>
              <strong>${paymentMethod}</strong>
            </div>

            <div class="row">
              <span>Transaction ID</span>
              <strong>${transactionId}</strong>
            </div>

            <div class="row">
              <span>Notes</span>
              <strong>${notes}</strong>
            </div>
          </div>

          <div class="amount">
            Amount Received
            <strong>₹${formattedAmount}</strong>
          </div>

          <div class="footer">
            <h3>Thank You!</h3>
            <p>Thank you for choosing ${businessName}.</p>
            <p>Computer generated payment receipt.</p>
            <p>Powered by SS Builds365</p>
          </div>

        </div>

        <button class="print-btn" onclick="window.print()">
          Print / Save as PDF
        </button>

      </body>
      </html>
    `;

    receiptPopup.document.open();
    receiptPopup.document.write(receiptHTML);
    receiptPopup.document.close();
  }

}
