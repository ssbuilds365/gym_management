import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface RecycleBinRecord {
  _id: string;
  originalModel: string;
  originalId: string;
  recordName: string;
  deletedByName: string;
  deletedRole: 'Gym Owner' | 'Personal Trainer';
  deletedAt: string;
  restoreMode: 'none' | 'soft' | 'snapshot';
  permanentDeleteAllowed: boolean;
  permanentDeleteRestriction: string;
  reason: string;
}

export interface RecycleBinResponse {
  success: boolean;
  page: number;
  limit: number;
  total: number;
  permanentDeleteCount: number;
  records: RecycleBinRecord[];
}

export interface RecycleBinDeleteResponse {
  success: boolean;
  deletedCount: number;
  failedCount: number;
  retainedCount?: number;
  message?: string;
  results: Array<{
    id: string;
    originalModel?: string;
    success: boolean;
    message?: string;
  }>;
}

@Injectable({ providedIn: 'root' })
export class RecycleBinService {
  private readonly apiUrl = `${environment.apiUrl}/system/trash`;

  constructor(private readonly http: HttpClient) {}

  getRecords(
    page: number,
    filters: { search?: string; type?: string; from?: string; to?: string }
  ): Observable<RecycleBinResponse> {
    let params = new HttpParams().set('page', page);
    for (const [key, value] of Object.entries(filters)) {
      if (value) params = params.set(key, value);
    }
    return this.http.get<RecycleBinResponse>(this.apiUrl, { params });
  }

  restoreRecord(id: string): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(
      `${this.apiUrl}/${encodeURIComponent(id)}/restore`,
      {}
    );
  }

  permanentlyDeleteRecord(
    id: string,
    reason: string,
    confirmationText: string
  ): Observable<RecycleBinDeleteResponse> {
    return this.http.delete<RecycleBinDeleteResponse>(
      `${this.apiUrl}/${encodeURIComponent(id)}`,
      { body: { reason, confirmationText } }
    );
  }

  permanentlyDeleteRecords(
    ids: string[],
    reason: string,
    confirmationText: string
  ): Observable<RecycleBinDeleteResponse> {
    return this.http.post<RecycleBinDeleteResponse>(
      `${this.apiUrl}/permanent-delete`,
      { ids, reason, confirmationText }
    );
  }

  empty(reason: string, confirmationText: string): Observable<RecycleBinDeleteResponse> {
    return this.http.post<RecycleBinDeleteResponse>(
      `${this.apiUrl}/empty`,
      { reason, confirmationText }
    );
  }
}
