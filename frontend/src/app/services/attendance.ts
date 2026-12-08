import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import { PersonalTrainerService } from './personal-trainer';

@Injectable({
  providedIn: 'root'
})
export class AttendanceService {

  private apiUrl = `${environment.apiUrl}/attendance`;

  constructor(
    private http: HttpClient,
    private readonly personalTrainerService: PersonalTrainerService
  ) {}

  // Mark Check-in
  checkIn(data: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/check-in`, data)
      .pipe(tap(() => {
        this.personalTrainerService.invalidateAttendanceReportCache();
        this.personalTrainerService.invalidateDashboardCache();
      }));
  }

  // Mark Check-out
  checkOut(memberId: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/check-out`, { memberId })
      .pipe(tap(() => {
        this.personalTrainerService.invalidateAttendanceReportCache();
        this.personalTrainerService.invalidateDashboardCache();
      }));
  }

  // Get Daily Attendance
  getDailyAttendance(date?: string): Observable<any> {
    let params = new HttpParams();

    if (date) {
      params = params.set('date', date);
    }

    return this.http.get(
      `${this.apiUrl}/daily`,
      { params }
    );
  }

  // Get Member Attendance History
  getMemberAttendance(memberId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/member/${memberId}`);
  }

  searchPerson(type: 'Member' | 'Staff' | 'Trainer', query: string): Observable<any> {
    let params = new HttpParams()
      .set('type', type)
      .set('query', query.trim());
    return this.http.get(`${this.apiUrl}/search-person`, { params });
  }

  getMonthlyReport(type: 'Member' | 'Staff' | 'Trainer', personId: string, month: number, year: number): Observable<any> {
    const params = new HttpParams()
      .set('type', type)
      .set('personId', personId)
      .set('month', month)
      .set('year', year);
    return this.http.get(`${this.apiUrl}/monthly-report`, { params });
  }

  getMonthlyReportDownload(type: 'Member' | 'Staff' | 'Trainer', personId: string, month: number, year: number, format: 'pdf' | 'xlsx' | 'csv'): Observable<Blob> {
    const params = new HttpParams()
      .set('type', type)
      .set('personId', personId)
      .set('month', month)
      .set('year', year);
    return this.http.get(`${this.apiUrl}/monthly-report/${format}`, {
      params,
      responseType: 'blob'
    });
  }

  checkInWithQR(qrToken: string): Observable<any> {
  return this.http.post(
    `${this.apiUrl}/qr-check-in`,
    { qrToken }
  ).pipe(tap(() => {
    this.personalTrainerService.invalidateAttendanceReportCache();
    this.personalTrainerService.invalidateDashboardCache();
  }));
}
}