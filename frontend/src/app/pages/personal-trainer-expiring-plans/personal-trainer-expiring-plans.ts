import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { catchError, map, of, Subject, switchMap, takeUntil, timeout, timer } from 'rxjs';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { formatMemberGreeting } from '../../utils/member-greeting';
import { createWhatsAppUrl, normalizeIndianMobile } from '../../utils/whatsapp';

@Component({
  selector: 'app-personal-trainer-expiring-plans',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-expiring-plans.html',
  styleUrl: './personal-trainer-expiring-plans.scss'
})
export class PersonalTrainerExpiringPlans implements OnInit, OnDestroy {
  plans: any[] = [];
  search = '';
  status = '';
  expiry = '';
  filtersOpen = true;
  page = 1;
  limit = 10;
  totalPages = 1;
  summary: any = null;
  timeZone = 'Asia/Kolkata';
  loading = false;
  error = '';

  private readonly requests = new Subject<{
    options: {
      viewAll: boolean;
      status: string;
      expiry: string;
      search: string;
      page: number;
      limit: number;
    };
    debounce: boolean;
  }>();
  private readonly destroy$ = new Subject<void>();

  constructor(
    private readonly service: PersonalTrainerService,
    private readonly router: Router,
    private readonly changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.requests.pipe(
      switchMap(({ options, debounce }) => {
        const delay = debounce ? timer(250) : of(0);
        return delay.pipe(
          switchMap(() => {
            this.loading = true;
            this.changeDetector.markForCheck();
            return this.service.getDashboardExpiringPlans(options).pipe(
              timeout(12000),
              map(response => ({ response })),
              catchError(error => of({ error }))
            );
          })
        );
      }),
      takeUntil(this.destroy$)
    ).subscribe(result => {
      this.loading = false;
      if ('error' in result) {
        this.plans = [];
        this.totalPages = 1;
        this.error = result.error?.name === 'TimeoutError'
          ? 'Expiring plans timed out. Please retry.'
          : result.error?.error?.message || 'Unable to load expiring plans.';
      } else if (!result.response?.success) {
        this.plans = [];
        this.totalPages = 1;
        this.error = result.response?.message || 'Unable to load expiring plans.';
      } else {
        this.error = '';
        this.plans = (result.response.expiringPlans || []).map((plan: any) => this.preparePlan(plan));
        this.summary = result.response.summary || null;
        this.timeZone = result.response.timeZone || 'Asia/Kolkata';
        this.totalPages = result.response.pagination?.totalPages || 1;
      }
      this.changeDetector.markForCheck();
    });

    this.load();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  load(): void {
    this.requestPlans(false);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.page = page;
    this.requestPlans(false);
  }

  onFilterChange(): void {
    this.page = 1;
    this.requestPlans(false);
  }

  onSearchChange(): void {
    this.page = 1;
    this.requestPlans(true);
  }

  clearFilters(): void {
    this.search = '';
    this.status = '';
    this.expiry = '';
    this.page = 1;
    this.load();
  }

  toggleFilters(): void {
    this.filtersOpen = !this.filtersOpen;
  }

  backToDashboard(): void {
    void this.router.navigate(['/trainer/dashboard']);
  }

  trackByPlan(_index: number, plan: any): string {
    return String(plan.packageId || plan._id || `${plan.member?._id}:${plan.expiryDate}`);
  }

  viewMember(memberId: string): void {
    if (!memberId) return;
    void this.router.navigate(['/trainer/members'], { queryParams: { memberId } });
  }

  renewPlan(memberId: string): void {
    void this.router.navigate(['/trainer/members'], { queryParams: { renewMember: memberId } });
  }

  private requestPlans(debounce: boolean): void {
    this.loading = false;
    this.error = '';
    this.plans = [];
    this.totalPages = 1;
    this.changeDetector.markForCheck();
    this.requests.next({
      options: {
        viewAll: true,
        status: this.status,
        expiry: this.expiry,
        search: this.search.trim(),
        page: this.page,
        limit: this.limit
      },
      debounce
    });
  }

  private preparePlan(plan: any): any {
    const remainingDays = plan.remainingDays === null || plan.remainingDays === undefined
      ? null
      : Number(plan.remainingDays);
    const validRemainingDays = remainingDays !== null && Number.isFinite(remainingDays)
      ? remainingDays
      : null;
    const alreadyExpired = validRemainingDays !== null &&
      (plan.status === 'Expired' || validRemainingDays < 0);
    let expiryLabel = '—';
    let expiryCategory = 'No Expiry Date';
    let expiryClass = 'unknown';
    if (validRemainingDays !== null) {
      if (alreadyExpired) {
        const overdueDays = Math.abs(validRemainingDays);
        expiryLabel = validRemainingDays < 0
          ? `${overdueDays} Day${overdueDays === 1 ? '' : 's'} Overdue`
          : 'Expired';
        expiryCategory = 'Already Expired';
        expiryClass = 'expired';
      } else if (validRemainingDays === 0) {
        expiryLabel = 'Expires Today';
        expiryCategory = 'Expiring Today';
        expiryClass = 'today';
      } else if (validRemainingDays <= 5) {
        expiryLabel = `${validRemainingDays} Day${validRemainingDays === 1 ? '' : 's'} Left`;
        expiryCategory = 'Expiring Soon';
        expiryClass = 'soon';
      } else {
        expiryLabel = `${validRemainingDays} Day${validRemainingDays === 1 ? '' : 's'} Left`;
        expiryCategory = 'Active / Valid';
        expiryClass = 'active';
      }
    }

    const whatsappReminder = this.whatsAppReminder(plan);
    return {
      ...plan,
      remainingDays: validRemainingDays,
      expiryLabel,
      expiryCategory,
      expiryClass,
      whatsappUrl: whatsappReminder.url,
      whatsappError: whatsappReminder.error
    };
  }

  private whatsAppReminder(plan: any): { url: string; error: string } {
    const member = [plan?.member, plan?.memberId]
      .find(candidate => candidate && typeof candidate === 'object' && !Array.isArray(candidate));
    const phone = String(member?.phone ?? '').trim();
    if (!phone) {
      return { url: '', error: 'WhatsApp unavailable: this member has no mobile number.' };
    }
    if (!normalizeIndianMobile(phone)) {
      return { url: '', error: 'WhatsApp unavailable: this member has an invalid Indian mobile number.' };
    }
    if (!plan?.expiryDate) {
      return { url: '', error: 'WhatsApp unavailable: the plan expiry date is missing.' };
    }
    const expiryDate = new Date(plan.expiryDate);
    if (!Number.isFinite(expiryDate.getTime())) {
      return { url: '', error: 'WhatsApp unavailable: the plan expiry date is invalid.' };
    }
    const dateLabel = new Intl.DateTimeFormat('en-IN', {
      timeZone: this.timeZone
    }).format(expiryDate);
    const message = `${formatMemberGreeting(member?.fullName || 'Client', member?.gender)} this is a reminder that your ${plan.packageName || 'personal training'} plan expires on ${dateLabel}. Please renew it at your convenience.`;
    return { url: createWhatsAppUrl(phone, message), error: '' };
  }
}
