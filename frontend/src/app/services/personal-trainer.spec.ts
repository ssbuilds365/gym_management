import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import { PersonalTrainerService } from './personal-trainer';

describe('PersonalTrainerService dashboard cache', () => {
  let service: PersonalTrainerService;
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    service = TestBed.inject(PersonalTrainerService);
    httpTestingController = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTestingController.verify();
    localStorage.clear();
  });

  it('does not reuse cached sessions or birthdays across trainer sessions', () => {
    localStorage.setItem('ssfm_session_reference', 'trainer-session-one');
    let firstSessions: any;
    let firstBirthdays: any;
    service.getDashboardSessions().subscribe(response => firstSessions = response);
    service.getTodaysBirthdays().subscribe(response => firstBirthdays = response);
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/sessions`)
      .flush({ success: true, upcomingSessions: [{ id: 'one' }] });
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/birthdays`)
      .flush({ success: true, members: [{ id: 'one' }] });

    localStorage.setItem('ssfm_session_reference', 'trainer-session-two');
    let secondSessions: any;
    let secondBirthdays: any;
    service.getDashboardSessions().subscribe(response => secondSessions = response);
    service.getTodaysBirthdays().subscribe(response => secondBirthdays = response);
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/sessions`)
      .flush({ success: true, upcomingSessions: [{ id: 'two' }] });
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/birthdays`)
      .flush({ success: true, members: [{ id: 'two' }] });

    expect(firstSessions.upcomingSessions[0].id).toBe('one');
    expect(firstBirthdays.members[0].id).toBe('one');
    expect(secondSessions.upcomingSessions[0].id).toBe('two');
    expect(secondBirthdays.members[0].id).toBe('two');
  });

  it('reuses pending and expiring dashboard cards per trainer session', () => {
    localStorage.setItem('ssfm_session_reference', 'trainer-session-cache');

    let pending: any;
    let expiring: any;
    service.getPendingDues({ limit: 1 }).subscribe(response => pending = response);
    service.getDashboardExpiringPlans().subscribe(response => expiring = response);

    httpTestingController.expectOne(request =>
      request.url === `${environment.apiUrl}/personal-trainer/dues/pending`
      && request.params.get('limit') === '1'
    ).flush({ success: true, summary: { count: 2 } });
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/expiring-plans`)
      .flush({ success: true, expiringPlans: [{ id: 'plan-1' }] });

    let pendingAgain: any;
    let expiringAgain: any;
    service.getPendingDues({ limit: 1 }).subscribe(response => pendingAgain = response);
    service.getDashboardExpiringPlans().subscribe(response => expiringAgain = response);

    expect(pendingAgain.summary.count).toBe(2);
    expect(expiringAgain.expiringPlans[0].id).toBe('plan-1');
  });

  it('expires cached dashboard cards after 15 seconds', () => {
    localStorage.setItem('ssfm_session_reference', 'trainer-session-expiry');
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);

    service.getDashboardAttendanceSummary().subscribe();
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/attendance-summary`)
      .flush({ success: true, todayAttendance: 4 });

    service.getDashboardAttendanceSummary().subscribe();
    httpTestingController.expectNone(`${environment.apiUrl}/personal-trainer/dashboard/attendance-summary`);

    now.mockReturnValue(16001);
    service.getDashboardAttendanceSummary().subscribe();
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/attendance-summary`)
      .flush({ success: true, todayAttendance: 5 });
    now.mockRestore();
  });

  it('reuses note pages within a session and invalidates them after a note mutation', () => {
    localStorage.setItem('ssfm_session_reference', 'trainer-notes-cache');
    let firstResponse: any;
    service.listNotes('planning', 1, 20).subscribe(value => firstResponse = value);
    httpTestingController.expectOne(request =>
      request.url === `${environment.apiUrl}/personal-trainer/notes`
      && request.params.get('search') === 'planning'
      && request.params.get('page') === '1'
      && request.params.get('limit') === '20'
    ).flush({ success: true, notes: [{ _id: 'note-1' }] });

    let cachedResponse: any;
    service.listNotes('planning', 1, 20).subscribe(value => cachedResponse = value);
    expect(cachedResponse.notes[0]._id).toBe('note-1');
    httpTestingController.expectNone(request => request.url === `${environment.apiUrl}/personal-trainer/notes`);

    service.createNote({ title: 'New', content: 'Note' }).subscribe();
    httpTestingController.expectOne({
      method: 'POST',
      url: `${environment.apiUrl}/personal-trainer/notes`
    }).flush({ success: true });

    service.listNotes('planning', 1, 20).subscribe();
    httpTestingController.expectOne(request =>
      request.url === `${environment.apiUrl}/personal-trainer/notes`
      && request.params.get('page') === '1'
    ).flush({ success: true, notes: [] });
    expect(firstResponse.notes[0]._id).toBe('note-1');
  });

  it('updates notes through the existing protected API and invalidates cached pages', () => {
    localStorage.setItem('ssfm_session_reference', 'trainer-notes-update');
    service.listNotes('', 1, 20).subscribe();
    httpTestingController.expectOne(request =>
      request.url === `${environment.apiUrl}/personal-trainer/notes`
      && request.params.get('page') === '1'
    ).flush({ success: true, notes: [{ _id: 'note-1', title: 'Before' }] });

    service.updateNote('note-1', { title: 'After', content: 'First line\n\n- A bullet' }).subscribe();
    const update = httpTestingController.expectOne({
      method: 'PUT',
      url: `${environment.apiUrl}/personal-trainer/notes/note-1`
    });
    expect(update.request.body).toEqual({
      title: 'After',
      content: 'First line\n\n- A bullet'
    });
    update.flush({ success: true, note: { _id: 'note-1', title: 'After' } });

    service.listNotes('', 1, 20).subscribe();
    httpTestingController.expectOne(request =>
      request.url === `${environment.apiUrl}/personal-trainer/notes`
      && request.params.get('page') === '1'
    ).flush({ success: true, notes: [{ _id: 'note-1', title: 'After' }] });
  });

  it('isolates cached member plan history by trainer session', () => {
    localStorage.setItem('ssfm_session_reference', 'trainer-history-one');
    let firstHistory: any;
    service.getMemberPlanHistory('member-one').subscribe(value => firstHistory = value);
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/members/member-one/history`)
      .flush({ success: true, plans: [{ id: 'trainer-one-plan' }] });

    localStorage.setItem('ssfm_session_reference', 'trainer-history-two');
    let secondHistory: any;
    service.getMemberPlanHistory('member-one').subscribe(value => secondHistory = value);
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/members/member-one/history`)
      .flush({ success: true, plans: [{ id: 'trainer-two-plan' }] });

    expect(firstHistory.plans[0].id).toBe('trainer-one-plan');
    expect(secondHistory.plans[0].id).toBe('trainer-two-plan');
  });

  it('invalidates cached dashboard sessions after a session is created', () => {
    localStorage.setItem('ssfm_session_reference', 'trainer-session');
    let firstResponse: any;
    service.getDashboardSessions().subscribe(response => firstResponse = response);
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/sessions`)
      .flush({ success: true, upcomingSessions: [{ id: 'old' }] });
    expect(firstResponse.upcomingSessions[0].id).toBe('old');

    service.createSession({ title: 'Training' }).subscribe();
    httpTestingController.expectOne({
      method: 'POST',
      url: `${environment.apiUrl}/personal-trainer/sessions`
    }).flush({ success: true });

    let refreshedResponse: any;
    service.getDashboardSessions().subscribe(response => refreshedResponse = response);
    httpTestingController.expectOne(`${environment.apiUrl}/personal-trainer/dashboard/sessions`)
      .flush({ success: true, upcomingSessions: [{ id: 'new' }] });
    expect(refreshedResponse.upcomingSessions[0].id).toBe('new');
  });

  it('uses the protected Personal Trainer reports endpoints with the selected period and page', () => {
    let overview: any;
    service.getReports('custom', '2026-12-01', '2026-12-31').subscribe(value => overview = value);
    const overviewRequest = httpTestingController.expectOne(request =>
      request.url === `${environment.apiUrl}/personal-trainer/reports`
    );
    expect(overviewRequest.request.params.get('period')).toBe('custom');
    expect(overviewRequest.request.params.get('from')).toBe('2026-12-01');
    expect(overviewRequest.request.params.get('to')).toBe('2026-12-31');
    overviewRequest.flush({ success: true, summary: { totalRevenue: 0 } });

    let details: any;
    service.getReportDetails('custom', '2026-12-01', '2026-12-31', 'pt-payments', 2, 25, 'Asha')
      .subscribe(value => details = value);
    const detailsRequest = httpTestingController.expectOne(request =>
      request.url === `${environment.apiUrl}/personal-trainer/reports/details`
    );
    expect(detailsRequest.request.params.get('type')).toBe('pt-payments');
    expect(detailsRequest.request.params.get('page')).toBe('2');
    expect(detailsRequest.request.params.get('limit')).toBe('25');
    expect(detailsRequest.request.params.get('search')).toBe('Asha');
    detailsRequest.flush({ success: true, records: [] });

    expect(overview.success).toBe(true);
    expect(details.success).toBe(true);
  });
});
