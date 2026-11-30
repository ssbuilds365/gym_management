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
});
