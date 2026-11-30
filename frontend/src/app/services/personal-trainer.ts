import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { environment } from '../../environments/environment';
import { finalize, Observable, shareReplay, tap } from 'rxjs';
import { AuthService } from './auth';

@Injectable({ providedIn: 'root' })
export class PersonalTrainerService {
  private readonly apiUrl = `${environment.apiUrl}/personal-trainer`;
  private readonly dashboardCache = new Map<string, Observable<any>>();
  private readonly summaryCache = new Map<string, { request: Observable<any>; expiresAt: number }>();
  private readonly financialRequests = new Map<string, Observable<any>>();
  private readonly planHistoryCache = new Map<string, Observable<any>>();

  constructor(
    private readonly http: HttpClient,
    private readonly authService: AuthService
  ) {}

  invalidateDashboardCache(): void {
    this.dashboardCache.clear();
    this.summaryCache.clear();
    this.financialRequests.clear();
  }

  generateMonthlyDues(): Observable<any> {
    return this.http.post(`${this.apiUrl}/dues/generate`, {});
  }

  getPendingDues(filters: {
    page?: number;
    limit?: number;
    search?: string;
    month?: number | string;
    year?: number | string;
    status?: string;
    overdue?: boolean;
    sync?: boolean;
    includeSummary?: boolean;
  } = {}): Observable<any> {
    let params = new HttpParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && (value !== false || key === 'sync' || key === 'includeSummary')) {
        params = params.set(key, String(value));
      }
    });
    return this.http.get(`${this.apiUrl}/dues/pending`, { params });
  }

  getPendingDueSummary(): Observable<any> {
    return this.http.get(`${this.apiUrl}/dues/pending/summary`);
  }

  collectDuePayment(data: object): Observable<any> {
    return this.http.post(`${this.apiUrl}/dues/collect`, data)
      .pipe(tap(() => this.invalidateDashboardCache()));
  }

  getDashboard(period = 'month', from = '', to = ''): Observable<any> {
    let params = new HttpParams().set('period', period);
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    return this.http.get(`${this.apiUrl}/dashboard`, { params });
  }

  getDashboardSummary(period = 'month', from = '', to = ''): Observable<any> {
    const key = `${this.authService.getSessionReference()}:summary:${period}:${from}:${to}`;
    const cached = this.summaryCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.request;
    if (cached) this.summaryCache.delete(key);
    let params = new HttpParams().set('period', period);
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    const request = this.http.get(`${this.apiUrl}/dashboard/summary`, { params })
      .pipe(
        tap({ error: () => this.summaryCache.delete(key) }),
        shareReplay({ bufferSize: 1, refCount: true })
      );
    this.summaryCache.set(key, { request, expiresAt: Date.now() + 15000 });
    return request;
  }

  getDashboardAttendanceSummary(): Observable<any> {
    return this.http.get(`${this.apiUrl}/dashboard/attendance-summary`);
  }

  getDashboardFinancials(period = 'month', from = '', to = '', includePending = true): Observable<any> {
    const key = `${this.authService.getSessionReference()}:financials:${period}:${from}:${to}:${includePending}`;
    const cached = this.financialRequests.get(key);
    if (cached) return cached;
    let params = new HttpParams().set('period', period);
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    if (!includePending) params = params.set('includePending', 'false');
    const request = this.http.get(`${this.apiUrl}/dashboard/financials`, { params })
      .pipe(
        finalize(() => {
          if (this.financialRequests.get(key) === request) this.financialRequests.delete(key);
        }),
        shareReplay({ bufferSize: 1, refCount: true })
      );
    this.financialRequests.set(key, request);
    return request;
  }

  getDashboardSessions(): Observable<any> {
    const key = 'sessions';
    const cached = this.dashboardCache.get(key);
    if (cached) return cached;
    const request = this.http.get(`${this.apiUrl}/dashboard/sessions`)
      .pipe(shareReplay({ bufferSize: 1, refCount: false }));
    this.dashboardCache.set(key, request);
    return request;
  }

  getDashboardExpiringPlans(options: {
    viewAll?: boolean;
    status?: string;
    expiry?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}): Observable<any> {
    let params = new HttpParams();
    if (options.viewAll) params = params.set('viewAll', 'true');
    if (options.status) params = params.set('status', options.status);
    if (options.expiry) params = params.set('expiry', options.expiry);
    if (options.search) params = params.set('search', options.search);
    if (options.page) params = params.set('page', options.page);
    if (options.limit) params = params.set('limit', options.limit);
    return this.http.get(`${this.apiUrl}/dashboard/expiring-plans`, { params });
  }

  listSessions(date = '', status = '', search = ''): Observable<any> {
    let params = new HttpParams();
    if (date) params = params.set('date', date);
    if (status) params = params.set('status', status);
    if (search) params = params.set('search', search);
    return this.http.get(`${this.apiUrl}/sessions`, { params });
  }

  createSession(data: object): Observable<any> {
    return this.http.post(`${this.apiUrl}/sessions`, data);
  }

  updateSession(id: string, data: object): Observable<any> {
    return this.http.put(`${this.apiUrl}/sessions/${id}`, data);
  }

  deleteSession(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/sessions/${id}`);
  }

  pauseSessionSchedule(id: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/schedules/${id}/pause`, {});
  }

  resumeSessionSchedule(id: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/schedules/${id}/resume`, {});
  }

  deleteSessionSchedule(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/schedules/${id}`);
  }

  listNotes(search = ''): Observable<any> {
    let params = new HttpParams();
    if (search) params = params.set('search', search);
    return this.http.get(`${this.apiUrl}/notes`, { params });
  }

  createNote(data: object): Observable<any> {
    return this.http.post(`${this.apiUrl}/notes`, data);
  }

  updateNote(id: string, data: object): Observable<any> {
    return this.http.put(`${this.apiUrl}/notes/${id}`, data);
  }

  deleteNote(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/notes/${id}`);
  }

  getFeedbackSettings(): Observable<any> {
    return this.http.get(`${this.apiUrl}/feedback/settings`);
  }

  regenerateFeedbackToken(): Observable<any> {
    return this.http.post(`${this.apiUrl}/feedback/regenerate`, {});
  }

  listFeedback(search = ''): Observable<any> {
    let params = new HttpParams();
    if (search) params = params.set('search', search);
    return this.http.get(`${this.apiUrl}/feedback`, { params });
  }

  deleteFeedback(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/feedback/${id}`);
  }

  getPublicFeedback(token: string): Observable<any> {
    return this.http.get(`${environment.apiUrl}/feedback/${encodeURIComponent(token)}`);
  }

  submitPublicFeedback(token: string, data: object): Observable<any> {
    return this.http.post(`${environment.apiUrl}/feedback/${encodeURIComponent(token)}`, data);
  }

  getMemberPlanHistory(memberId: string): Observable<any> {
    const key = memberId;
    const cached = this.planHistoryCache.get(key);
    if (cached) return cached;
    const request = this.http.get(`${this.apiUrl}/members/${encodeURIComponent(memberId)}/history`)
      .pipe(shareReplay({ bufferSize: 1, refCount: false }));
    this.planHistoryCache.set(key, request);
    return request;
  }

  renewMemberPlan(memberId: string, data: object): Observable<any> {
    this.planHistoryCache.delete(memberId);
    this.invalidateDashboardCache();
    return this.http.post(`${this.apiUrl}/members/${encodeURIComponent(memberId)}/renew`, data);
  }

  getPTPaymentOverview(
    period = 'month',
    from = '',
    to = '',
    page = 1,
    limit = 25,
    search = ''
  ): Observable<any> {
    let params = new HttpParams().set('period', period);
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    params = params.set('page', page).set('limit', limit);
    if (search.trim()) params = params.set('search', search.trim());
    return this.http.get(`${this.apiUrl}/payments/overview`, { params });
  }

  getPTEligibleMembers(search = ''): Observable<any> {
    let params = new HttpParams();
    if (search) params = params.set('search', search);
    return this.http.get(`${this.apiUrl}/payments/eligible-members`, { params });
  }

  getTodaysBirthdays(): Observable<any> {
    const key = 'birthdays';
    const cached = this.dashboardCache.get(key);
    if (cached) return cached;
    const request = this.http.get(`${this.apiUrl}/dashboard/birthdays`)
      .pipe(shareReplay({ bufferSize: 1, refCount: false }));
    this.dashboardCache.set(key, request);
    return request;
  }

  getPTPaymentReceipt(paymentId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/payments/${encodeURIComponent(paymentId)}/receipt`);
  }

  getReports(period = 'month', from = '', to = ''): Observable<any> {
    let params = new HttpParams().set('period', period);
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    return this.http.get(`${this.apiUrl}/reports`, { params });
  }

  searchPTAttendanceMembers(query: string): Observable<any> {
    const params = new HttpParams().set('query', query);
    return this.http.get(`${this.apiUrl}/attendance/search`, { params });
  }

  getPTMemberAttendance(memberId: string, month: number, year: number): Observable<any> {
    const params = new HttpParams()
      .set('memberId', memberId)
      .set('month', month)
      .set('year', year);
    return this.http.get(`${this.apiUrl}/attendance/report`, { params });
  }
}
