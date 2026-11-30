import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { createWhatsAppUrl } from '../../utils/global-message';

@Component({
  selector: 'app-personal-trainer-pending-payments',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-pending-payments.html',
  styleUrl: './personal-trainer-pending-payments.scss'
})
export class PersonalTrainerPendingPayments implements OnInit {
  dues: any[] = [];
  summary: any = null;
  loading = false;
  error = '';
  success = '';
  search = '';
  month = '';
  year = '';
  status = '';
  overdue = false;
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

  constructor(private readonly service: PersonalTrainerService) {}

  ngOnInit(): void {
    this.generateAndLoad();
  }

  generateAndLoad(): void {
    this.loading = true;
    this.error = '';
    this.service.generateMonthlyDues().subscribe({
      next: () => this.load(),
      error: () => this.load()
    });
  }

  load(): void {
    this.loading = true;
    this.service.getPendingDues({
      page: this.page,
      limit: this.limit,
      search: this.search,
      month: this.month,
      year: this.year,
      status: this.status,
      overdue: this.overdue
    }).subscribe({
      next: response => {
        this.loading = false;
        this.dues = response.dues || [];
        this.summary = response.summary || null;
        this.totalPages = response.pagination?.totalPages || 1;
      },
      error: error => {
        this.loading = false;
        this.error = error.error?.message || 'Unable to load pending payments';
      }
    });
  }

  onFilterChange(): void {
    this.page = 1;
    this.load();
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.page = page;
    this.load();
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
    this.load();
  }

  confirmPayment(): void {
    if (!this.selectedDue) return;
    this.error = '';
    this.success = '';
    this.loading = true;
    this.service.collectDuePayment({
      memberId: this.selectedDue.memberId?._id || this.selectedDue.memberId,
      paymentMethod: this.paymentMethod,
      paymentDate: this.paymentDate,
      transactionReference: this.transactionReference,
      requestId: this.requestId,
      allocations: [{
        dueId: this.selectedDue._id,
        amount: Number(this.paymentAmount)
      }]
    }).subscribe({
      next: response => {
        this.loading = false;
        this.success = response.message || 'Payment confirmed';
        this.selectedDue = null;
        this.load();
      },
      error: error => {
        this.loading = false;
        this.error = error.error?.message || 'Unable to confirm payment';
      }
    });
  }

  whatsapp(due: any): string {
    const phone = String(due.memberId?.phone || '').replace(/\D/g, '');
    const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(due.billingYear, due.billingMonth - 1, 1)));
    const message = `Hello ${due.memberId?.fullName || 'Client'},\n\nThis is a friendly reminder that your Personal Training fee for ${monthName} ${due.billingYear} is still pending.\n\nPending Amount: ${this.currency(due.remainingMinor)}.\n\nPlease let me know when you would be able to complete the payment.\n\nThank you.\n\nSS Fitness Manager`;
    return createWhatsAppUrl(phone, message);
  }

  currency(minor: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    }).format((Number(minor) || 0) / 100);
  }
}
