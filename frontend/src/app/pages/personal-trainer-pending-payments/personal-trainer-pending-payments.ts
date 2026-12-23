import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { finalize, Subscription } from 'rxjs';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { createWhatsAppUrl, normalizeIndianMobile } from '../../utils/whatsapp';
import { formatMemberGreeting } from '../../utils/member-greeting';

@Component({
  selector: 'app-personal-trainer-pending-payments',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-pending-payments.html',
  styleUrl: './personal-trainer-pending-payments.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PersonalTrainerPendingPayments implements OnInit, OnDestroy {
  dues: any[] = [];
  summary: any = null;
  loading = false;
  summaryLoading = true;
  savingPayment = false;
  error = '';
  summaryError = '';
  success = '';
  search = '';
  month = '';
  year = '';
  status = '';
  overdue = false;
  filtersOpen = true;
  page = 1;
  limit = 25;
  totalPages = 1;
  selectedDue: any = null;
  paymentAmount = '';
  paymentMethod = 'Cash';
  paymentDate = new Date().toISOString().slice(0, 10);
  transactionReference = '';
  requestId = '';
  viewOnly = false;

  private listRequest?: Subscription;
  private summaryRequest?: Subscription;
  private paymentRequest?: Subscription;
  private searchDebounce?: ReturnType<typeof setTimeout>;
  private listRequestSequence = 0;
  private summaryRequestSequence = 0;
  private readonly currencyFormatter = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  });

  constructor(
    private readonly service: PersonalTrainerService,
    private readonly router: Router,
    private readonly changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.load(false, true);
  }

  ngOnDestroy(): void {
    this.clearSearchDebounce();
    this.listRequest?.unsubscribe();
    this.summaryRequest?.unsubscribe();
    this.paymentRequest?.unsubscribe();
  }

  load(sync = false, loadSummary = this.summary === null): void {
    this.clearSearchDebounce();
    if (loadSummary && this.summary === null && !this.summaryRequest) {
      this.loadSummary();
    }
    const requestSequence = ++this.listRequestSequence;
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.error = '';
    this.dues = [];
    this.changeDetector.markForCheck();

    this.listRequest = this.service.getPendingDues({
      page: this.page,
      limit: this.limit,
      search: this.search,
      month: this.month,
      year: this.year,
      status: this.status,
      overdue: this.overdue,
      sync,
      includeSummary: false
    }).pipe(finalize(() => {
      if (requestSequence === this.listRequestSequence) {
        this.loading = false;
        this.listRequest = undefined;
        this.changeDetector.markForCheck();
      }
    })).subscribe({
      next: response => {
        if (requestSequence !== this.listRequestSequence) return;
        this.dues = (response.dues || []).map((due: any) => ({
          ...due,
          agreedFeeDisplay: this.currency(due.agreedFeeMinor),
          confirmedPaidDisplay: this.currency(due.confirmedPaidMinor),
          remainingDisplay: this.currency(due.remainingMinor),
          paymentProgress: this.paymentProgress(due),
          statusLabel: this.statusLabel(due.status),
          statusClass: this.statusClass(due.status),
          whatsappUrl: this.whatsapp(due)
        }));
        this.totalPages = response.pagination?.totalPages || 1;
        this.changeDetector.markForCheck();
      },
      error: error => {
        if (requestSequence !== this.listRequestSequence) return;
        this.error = error.error?.message || 'Unable to load pending payments';
        this.changeDetector.markForCheck();
      }
    });
  }

  private loadSummary(): void {
    const requestSequence = ++this.summaryRequestSequence;
    this.summaryRequest?.unsubscribe();
    this.summaryLoading = true;
    this.summaryError = '';
    this.changeDetector.markForCheck();
    this.summaryRequest = this.service.getPendingDueSummary().pipe(finalize(() => {
      if (requestSequence === this.summaryRequestSequence) {
        this.summaryLoading = false;
        this.summaryRequest = undefined;
        this.changeDetector.markForCheck();
      }
    })).subscribe({
      next: response => {
        if (requestSequence !== this.summaryRequestSequence) return;
        this.summary = response.summary || null;
        this.changeDetector.markForCheck();
      },
      error: error => {
        if (requestSequence !== this.summaryRequestSequence) return;
        this.summaryError = error.error?.message || 'Unable to load payment summary';
        this.changeDetector.markForCheck();
      }
    });
  }

  onSearchChange(): void {
    this.page = 1;
    ++this.listRequestSequence;
    this.listRequest?.unsubscribe();
    this.listRequest = undefined;
    this.loading = true;
    this.error = '';
    this.dues = [];
    this.clearSearchDebounce();
    this.searchDebounce = setTimeout(() => {
      this.searchDebounce = undefined;
      this.load(false, this.summary === null);
    }, 300);
    this.changeDetector.markForCheck();
  }

  onFilterChange(): void {
    this.page = 1;
    this.load(false, this.summary === null);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.page = page;
    this.load(false, false);
  }

  collect(due: any): void {
    this.selectedDue = due;
    this.viewOnly = false;
    this.paymentAmount = (due.remainingMinor / 100).toFixed(2);
    this.transactionReference = '';
    this.requestId = `PT-${Date.now()}-${due._id}`;
  }

  viewDetails(due: any): void {
    this.selectedDue = due;
    this.viewOnly = true;
  }

  clearFilters(): void {
    this.search = '';
    this.month = '';
    this.year = '';
    this.status = '';
    this.overdue = false;
    this.page = 1;
    this.load(false, this.summary === null);
  }

  toggleFilters(): void {
    this.filtersOpen = !this.filtersOpen;
  }

  backToDashboard(): void {
    void this.router.navigate(['/trainer/dashboard']);
  }

  confirmPayment(): void {
    if (!this.selectedDue || this.savingPayment) return;
    this.error = '';
    this.success = '';
    this.savingPayment = true;
    this.paymentRequest = this.service.collectDuePayment({
      memberId: this.selectedDue.memberId?._id || this.selectedDue.memberId,
      paymentMethod: this.paymentMethod,
      paymentDate: this.paymentDate,
      transactionReference: this.transactionReference,
      requestId: this.requestId,
      allocations: [{
        dueId: this.selectedDue._id,
        amount: Number(this.paymentAmount)
      }]
    }).pipe(finalize(() => {
      this.savingPayment = false;
      this.paymentRequest = undefined;
      this.changeDetector.markForCheck();
    })).subscribe({
      next: response => {
        this.success = response.message || 'Payment confirmed';
        this.selectedDue = null;
        this.summary = null;
        this.summaryLoading = true;
        this.load(false, false);
        this.loadSummary();
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.error = error.error?.message || 'Unable to confirm payment';
        this.changeDetector.markForCheck();
      }
    });
  }

  whatsapp(due: any): string {
    const phone = String(due.memberId?.phone || '');
    if (!normalizeIndianMobile(phone)) return '';
    const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(due.billingYear, due.billingMonth - 1, 1)));
    const message = `${formatMemberGreeting(due.memberId?.fullName || 'Client', due.memberId?.gender)}\n\nThis is a friendly reminder that your Personal Training fee for ${monthName} ${due.billingYear} is still pending.\n\nPending Amount: ${this.currency(due.remainingMinor)}.\n\nPlease let me know when you would be able to complete the payment.\n\nThank you.\n\nSS Fitness Manager`;
    return createWhatsAppUrl(phone, message);
  }

  currency(minor: number): string {
    return this.currencyFormatter.format((Number(minor) || 0) / 100);
  }

  currencyRupees(amount: number): string {
    const value = Number(amount);
    return this.currencyFormatter.format(Number.isFinite(value) ? value : 0);
  }

  paymentProgress(due: any): number {
    const agreed = Number(due?.agreedFeeMinor);
    const paid = Number(due?.confirmedPaidMinor);
    if (!Number.isFinite(agreed) || agreed <= 0 || !Number.isFinite(paid) || paid < 0) return 0;
    return Math.max(0, Math.min(100, Math.round((paid / agreed) * 100)));
  }

  statusLabel(status: string): string {
    switch (String(status || '').toUpperCase()) {
      case 'UNPAID': return 'Unpaid';
      case 'PARTIALLY PAID': return 'Partially Paid';
      case 'OVERDUE': return 'Overdue';
      case 'PAID': return 'Paid';
      default: return status || 'Pending';
    }
  }

  statusClass(status: string): string {
    return String(status || 'pending').toLowerCase().replace(/\s+/g, '-');
  }

  trackDue(_index: number, due: any): string {
    return due._id;
  }

  retry(): void {
    this.load(false, this.summary === null);
  }

  retrySummary(): void {
    this.loadSummary();
  }

  private clearSearchDebounce(): void {
    if (this.searchDebounce) {
      clearTimeout(this.searchDebounce);
      this.searchDebounce = undefined;
    }
  }
}
