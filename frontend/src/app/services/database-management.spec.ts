import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import { DatabaseManagementService } from './database-management';

describe('DatabaseManagementService Recycle Bin API', () => {
  let service: DatabaseManagementService;
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    service = TestBed.inject(DatabaseManagementService);
    httpTestingController = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTestingController.verify());

  it('requests filtered Recycle Bin records with server-side pagination', () => {
    service.getTrashRecords(2, {
      search: 'Asha',
      type: 'Enquiry',
      from: '2026-01-01',
      to: '2026-01-31'
    }).subscribe();
    const request = httpTestingController.expectOne(value =>
      value.url === `${environment.apiUrl}/system/trash`
    );

    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('page')).toBe('2');
    expect(request.request.params.get('search')).toBe('Asha');
    expect(request.request.params.get('type')).toBe('Enquiry');
    expect(request.request.params.get('from')).toBe('2026-01-01');
    expect(request.request.params.get('to')).toBe('2026-01-31');
    request.flush({ success: true, page: 2, limit: 20, total: 0, permanentDeleteCount: 0, records: [] });
  });

  it('uses separate restore and confirmed permanent-delete requests', () => {
    service.restoreTrashRecord('trash/id').subscribe();
    const restore = httpTestingController.expectOne(
      `${environment.apiUrl}/system/trash/trash%2Fid/restore`
    );
    expect(restore.request.method).toBe('POST');
    restore.flush({ success: true, message: 'Restored' });

    service.permanentlyDeleteTrashRecord('trash-id', 'Retention period elapsed', 'DELETE').subscribe();
    const deletion = httpTestingController.expectOne(
      `${environment.apiUrl}/system/trash/trash-id`
    );
    expect(deletion.request.method).toBe('DELETE');
    expect(deletion.request.body).toEqual({
      reason: 'Retention period elapsed',
      confirmationText: 'DELETE'
    });
    deletion.flush({ success: true, deletedCount: 1, failedCount: 0, results: [] });
  });
});
