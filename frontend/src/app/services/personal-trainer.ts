import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { environment } from '../../environments/environment';
import { finalize, Observable, shareReplay, tap } from 'rxjs';
import { AuthService } from './auth';

@Injectable({ providedIn: 'root' })
export class PersonalTrainerService {
  private readonly apiUrl = `${environment.apiUrl}/personal-trainer`;
  private readonly dashboardCache = new Map<string, Observable<any>>();
  private readonly dashboardCacheExpiresAt = new Map<string, number>();
  private readonly summaryCache = new Map<string, { request: Observable<any>; expiresAt: number }>();
  private readonly moduleListCache = new Map<string, { request: Observable<any>; expiresAt: number }>();
  private readonly financialRequests = new Map<string, Observable<any>>();
  private readonly planHistoryCache = new Map<string, Observable<any>>();
  private readonly attendanceReportCache = new Map<string, { request?: Observable<any>; expiresAt: number }>();

  constructor(
    private readonly http: HttpClient,
    private readonly authService: AuthService
  ) {}

  invalidateDashboardCache(): void {
    this.dashboardCache.clear();
    this.dashboardCacheExpiresAt.clear();
    this.summaryCache.clear();
    this.financialRequests.clear();
  }

  clearSessionCaches(): void {
    this.invalidateDashboardCache();
    this.moduleListCache.clear();
    this.planHistoryCache.clear();
    this.attendanceReportCache.clear();
  }

  invalidateDashboardSessionsCache(): void {
    const key = `${this.authService.getSessionReference()}:sessions`;
    this.dashboardCache.delete(key);
    this.dashboardCacheExpiresAt.delete(key);
  }

  private getCachedDashboardRequest(key: string, requestFactory: () => Observable<any>): Observable<any> {
    const cached = this.dashboardCache.get(key);
    const expiresAt = this.dashboardCacheExpiresAt.get(key) || 0;
    if (cached && expiresAt > Date.now()) return cached;
    this.dashboardCache.delete(key);
    this.dashboardCacheExpiresAt.delete(key);

    let request: Observable<any>;
    request = requestFactory().pipe(
      tap({
        error: () => {
          if (this.dashboardCache.get(key) === request) {
            this.dashboardCache.delete(key);
            this.dashboardCacheExpiresAt.delete(key);
          }
        }
      }),
      shareReplay({ bufferSize: 1, refCount: false })
    );
    this.dashboardCache.set(key, request);
    this.dashboardCacheExpiresAt.set(key, Date.now() + 15000);
    return request;
  }

  private getCachedModuleList(
    key: string,
    ttlMs: number,
    requestFactory: () => Observable<any>
  ): Observable<any> {
    const cached = this.moduleListCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.request;
    this.moduleListCache.delete(key);
    let request: Observable<any>;
    request = requestFactory().pipe(
      tap({
        error: () => {
          if (this.moduleListCache.get(key)?.request === request) {
            this.moduleListCache.delete(key);
          }
        }
      }),
      shareReplay({ bufferSize: 1, refCount: false })
    );
    this.moduleListCache.set(key, { request, expiresAt: Date.now() + ttlMs });
    return request;
  }

  private invalidateModuleListCache(prefix: string): void {
    for (const key of this.moduleListCache.keys()) {
      if (key.startsWith(prefix)) this.moduleListCache.delete(key);
    }
  }

  invalidateAttendanceReportCache(): void {
    this.attendanceReportCache.clear();
  }

  getPTBiometricManagement(search = '', filter = 'all'): Observable<any> {
    let params = new HttpParams();
    if (search) params = params.set('search', search);
    if (filter !== 'all') params = params.set('filter', filter);
    return this.http.get(`${this.apiUrl}/biometric/management`, { params });
  }

  facePTAttendance(action: 'check-in' | 'check-out', image: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/biometric/face/${action}`, { image })
      .pipe(tap(() => {
        this.invalidateAttendanceReportCache();
        this.invalidateDashboardCache();
      }));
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
    const dashboardKey = filters.limit === 1 && Object.keys(filters).length === 1
      ? `${this.authService.getSessionReference()}:pending-dashboard`
      : '';
    if (dashboardKey) {
      return this.getCachedDashboardRequest(dashboardKey, () => {
        const params = new HttpParams().set('limit', 1);
        return this.http.get(`${this.apiUrl}/dues/pending`, { params });
      });
    }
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
    if (cached?.request && cached.expiresAt > Date.now()) return cached.request;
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
    const key = `${this.authService.getSessionReference()}:attendance-summary`;
    return this.getCachedDashboardRequest(
      key,
      () => this.http.get(`${this.apiUrl}/dashboard/attendance-summary`)
    );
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
    const key = `${this.authService.getSessionReference()}:sessions`;
    return this.getCachedDashboardRequest(key, () => this.http.get(`${this.apiUrl}/dashboard/sessions`));
  }

  getDashboardExpiringPlans(options: {
    viewAll?: boolean;
    status?: string;
    expiry?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}): Observable<any> {
    const key = `${this.authService.getSessionReference()}:expiring-plans`;
    if (!Object.keys(options).length) {
      return this.getCachedDashboardRequest(
        key,
        () => this.http.get(`${this.apiUrl}/dashboard/expiring-plans`)
      );
    }
    let params = new HttpParams();
    if (options.viewAll) params = params.set('viewAll', 'true');
    if (options.status) params = params.set('status', options.status);
    if (options.expiry) params = params.set('expiry', options.expiry);
    if (options.search) params = params.set('search', options.search);
    if (options.page) params = params.set('page', options.page);
    if (options.limit) params = params.set('limit', options.limit);
    return this.http.get(`${this.apiUrl}/dashboard/expiring-plans`, { params });
  }

  listSessions(date = '', status = '', search = '', view: 'day' | 'week' = 'day'): Observable<any> {
    let params = new HttpParams();
    if (date) params = params.set('date', date);
    if (status) params = params.set('status', status);
    if (search) params = params.set('search', search);
    if (view === 'week') params = params.set('view', view);
    return this.http.get(`${this.apiUrl}/sessions`, { params });
  }

  listDueSessionReminders(): Observable<any> {
    return this.http.get(`${this.apiUrl}/sessions/reminders`);
  }

  listSessionReminderHistory(): Observable<any> {
    return this.http.get(`${this.apiUrl}/sessions/reminders/history`);
  }

  markSessionReminderOpened(data: {
    sessionId?: string;
    scheduleId?: string;
    occurrenceDate?: string;
  }): Observable<any> {
    return this.http.post(`${this.apiUrl}/sessions/reminders/opened`, data)
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  listSessionHistory(filters: {
    memberId?: string;
    from?: string;
    to?: string;
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}): Observable<any> {
    let params = new HttpParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    });
    return this.http.get(`${this.apiUrl}/sessions/history`, { params });
  }

  createSession(data: object): Observable<any> {
    return this.http.post(`${this.apiUrl}/sessions`, data)
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  updateSession(id: string, data: object): Observable<any> {
    return this.http.put(`${this.apiUrl}/sessions/${id}`, data)
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  deleteSession(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/sessions/${id}`)
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  completeSession(id: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/sessions/${encodeURIComponent(id)}/complete`, {})
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  cancelSession(id: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/sessions/${encodeURIComponent(id)}/cancel`, {})
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  completeSessionOccurrence(scheduleId: string, date: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/sessions/schedules/${encodeURIComponent(scheduleId)}/occurrences/${encodeURIComponent(date)}/complete`, {})
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  cancelSessionOccurrence(scheduleId: string, date: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/sessions/schedules/${encodeURIComponent(scheduleId)}/occurrences/${encodeURIComponent(date)}/cancel`, {})
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  updateSessionOccurrence(scheduleId: string, date: string, data: object): Observable<any> {
    return this.http.put(`${this.apiUrl}/sessions/schedules/${encodeURIComponent(scheduleId)}/occurrences/${encodeURIComponent(date)}`, data)
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  pauseSessionSchedule(id: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/schedules/${id}/pause`, {})
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  resumeSessionSchedule(id: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/schedules/${id}/resume`, {})
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  deleteSessionSchedule(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/schedules/${id}`)
      .pipe(tap(() => this.invalidateDashboardSessionsCache()));
  }

  listNotes(search = '', page = 1, limit = 20): Observable<any> {
    const prefix = `${this.authService.getSessionReference()}:notes:`;
    const key = `${prefix}${JSON.stringify([search, page, limit])}`;
    return this.getCachedModuleList(key, 15000, () => {
      let params = new HttpParams();
      if (search) params = params.set('search', search);
      params = params.set('page', page).set('limit', limit);
      return this.http.get(`${this.apiUrl}/notes`, { params });
    });
  }

  createNote(data: object): Observable<any> {
    return this.http.post(`${this.apiUrl}/notes`, data)
      .pipe(tap(() => this.invalidateModuleListCache(`${this.authService.getSessionReference()}:notes:`)));
  }

  updateNote(id: string, data: object): Observable<any> {
    return this.http.put(`${this.apiUrl}/notes/${id}`, data)
      .pipe(tap(() => this.invalidateModuleListCache(`${this.authService.getSessionReference()}:notes:`)));
  }

  deleteNote(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/notes/${id}`)
      .pipe(tap(() => this.invalidateModuleListCache(`${this.authService.getSessionReference()}:notes:`)));
  }

  getFeedbackSettings(): Observable<any> {
    return this.http.get(`${this.apiUrl}/feedback/settings`);
  }

  regenerateFeedbackToken(): Observable<any> {
    return this.http.post(`${this.apiUrl}/feedback/regenerate`, {});
  }

  createMemberFeedbackLink(memberId: string): Observable<any> {
    return this.http.post(
      `${this.apiUrl}/feedback/members/${encodeURIComponent(memberId)}/link`,
      {}
    );
  }

  listFeedback(search = '', page = 1, limit = 20): Observable<any> {
    const prefix = `${this.authService.getSessionReference()}:feedback:`;
    const key = `${prefix}${JSON.stringify([search, page, limit])}`;
    return this.getCachedModuleList(key, 5000, () => {
      let params = new HttpParams();
      if (search) params = params.set('search', search);
      params = params.set('page', page).set('limit', limit);
      return this.http.get(`${this.apiUrl}/feedback`, { params });
    });
  }

  deleteFeedback(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/feedback/${id}`)
      .pipe(tap(() => this.invalidateModuleListCache(`${this.authService.getSessionReference()}:feedback:`)));
  }

  getPublicFeedback(token: string): Observable<any> {
    return this.http.get(`${environment.apiUrl}/feedback/${encodeURIComponent(token)}`);
  }

  submitPublicFeedback(token: string, data: object): Observable<any> {
    return this.http.post(`${environment.apiUrl}/feedback/${encodeURIComponent(token)}`, data);
  }

  getMemberPlanHistory(memberId: string): Observable<any> {
    const key = `${this.authService.getSessionReference()}:${memberId}`;
    const cached = this.planHistoryCache.get(key);
    if (cached) return cached;
    const request = this.http.get(`${this.apiUrl}/members/${encodeURIComponent(memberId)}/history`)
      .pipe(shareReplay({ bufferSize: 1, refCount: false }));
    this.planHistoryCache.set(key, request);
    return request;
  }

  renewMemberPlan(memberId: string, data: object): Observable<any> {
    this.planHistoryCache.delete(`${this.authService.getSessionReference()}:${memberId}`);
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
    const key = `${this.authService.getSessionReference()}:birthdays`;
    return this.getCachedDashboardRequest(key, () => this.http.get(`${this.apiUrl}/dashboard/birthdays`));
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

  getReportDetails(
    period: string,
    from: string,
    to: string,
    type: string,
    page = 1,
    limit = 25,
    search = ''
  ): Observable<any> {
    let params = new HttpParams()
      .set('period', period)
      .set('from', from)
      .set('to', to)
      .set('type', type)
      .set('page', page)
      .set('limit', limit);
    if (search.trim()) params = params.set('search', search.trim());
    return this.http.get(`${this.apiUrl}/reports/details`, { params });
  }

  searchPTAttendanceMembers(query: string): Observable<any> {
    const params = new HttpParams().set('query', query);
    return this.http.get(`${this.apiUrl}/attendance/search`, { params });
  }

  getPTMemberAttendance(memberId: string, month: number, year: number): Observable<any> {
    const key = `${this.authService.getSessionReference()}:${memberId}:${year}-${month}`;
    const cached = this.attendanceReportCache.get(key);
    if (cached?.request && cached.expiresAt > Date.now()) return cached.request;
    if (cached) this.attendanceReportCache.delete(key);
    const params = new HttpParams()
      .set('memberId', memberId)
      .set('month', month)
      .set('year', year);
    const entry: { request?: Observable<any>; expiresAt: number } = {
      expiresAt: Number.MAX_SAFE_INTEGER
    };
    const request = this.http.get<any>(`${this.apiUrl}/attendance/report`, { params }).pipe(
      tap({
        next: response => {
          if (response?.success) entry.expiresAt = Date.now() + 15000;
          else this.attendanceReportCache.delete(key);
        },
        error: () => this.attendanceReportCache.delete(key)
      }),
      finalize(() => {
        if (entry.expiresAt === Number.MAX_SAFE_INTEGER) this.attendanceReportCache.delete(key);
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    entry.request = request;
    this.attendanceReportCache.set(key, entry);
    return request;
  }
}
