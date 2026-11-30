import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { timeout } from 'rxjs';

@Component({
  selector: 'app-personal-trainer-expiring-plans',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-expiring-plans.html',
  styleUrl: './personal-trainer-expiring-plans.scss'
})
export class PersonalTrainerExpiringPlans implements OnInit {
  plans: any[] = [];
  search = '';
  status = '';
  expiry = '';
  page = 1;
  limit = 10;
  totalPages = 1;
  summary: any = null;
  loading = false;
  error = '';

  constructor(private service: PersonalTrainerService, private router: Router) {}

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading = true;
    this.error = '';
    this.service.getDashboardExpiringPlans({
      viewAll: true,
      status: this.status,
      expiry: this.expiry,
      search: this.search,
      page: this.page,
      limit: this.limit
    }).pipe(timeout(12000)).subscribe({
      next: response => {
        this.loading = false;
        this.plans = response.expiringPlans || [];
        this.summary = response.summary || null;
        this.totalPages = response.pagination?.totalPages || 1;
      },
      error: error => {
        this.loading = false;
        this.error = error?.name === 'TimeoutError'
          ? 'Expiring plans timed out. Please retry.'
          : error.error?.message || 'Unable to load expiring plans';
      }
    });
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.page = page;
    this.load();
  }

  onFilterChange(): void {
    this.page = 1;
    this.load();
  }

  clearFilters(): void {
    this.search = '';
    this.status = '';
    this.expiry = '';
    this.page = 1;
    this.load();
  }

  viewMember(memberId: string): void {
    if (!memberId) return;
    void this.router.navigate(['/trainer/members'], { queryParams: { memberId } });
  }

  renewPlan(memberId: string): void {
    void this.router.navigate(['/trainer/members'], { queryParams: { renewMember: memberId } });
  }

  whatsAppUrl(plan: any): string {
    const phone = String(plan.member?.phone || '').replace(/\D/g, '');
    if (!phone) return '';
    const message = `Hello ${plan.member?.fullName || 'Client'}, this is a reminder that your ${plan.packageName || 'personal training'} plan expires on ${new Date(plan.expiryDate).toLocaleDateString('en-IN')}. Please renew it at your convenience.`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  }
}
