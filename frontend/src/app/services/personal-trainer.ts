import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { environment } from '../../environments/environment';
import { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class PersonalTrainerService {
  private readonly apiUrl = `${environment.apiUrl}/personal-trainer`;

  constructor(private readonly http: HttpClient) {}

  getDashboard(period = 'month', from = '', to = ''): Observable<any> {
    let params = new HttpParams().set('period', period);
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    return this.http.get(`${this.apiUrl}/dashboard`, { params });
  }

  getDashboardSummary(period = 'month', from = '', to = ''): Observable<any> {
    let params = new HttpParams().set('period', period);
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    return this.http.get(`${this.apiUrl}/dashboard/summary`, { params });
  }

  getDashboardFinancials(period = 'month', from = '', to = ''): Observable<any> {
    let params = new HttpParams().set('period', period);
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    return this.http.get(`${this.apiUrl}/dashboard/financials`, { params });
  }

  getDashboardSessions(): Observable<any> {
    return this.http.get(`${this.apiUrl}/dashboard/sessions`);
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
    return this.http.get(`${this.apiUrl}/members/${encodeURIComponent(memberId)}/history`);
  }

  renewMemberPlan(memberId: string, data: object): Observable<any> {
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
    return this.http.get(`${this.apiUrl}/dashboard/birthdays`);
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
