import { ChangeDetectorRef } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { MemberService } from '../../services/member';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerSessions } from './personal-trainer-sessions';

describe('PersonalTrainerSessions', () => {
  let component: PersonalTrainerSessions;
  let service: {
    listSessions: ReturnType<typeof vi.fn>;
    createSession: ReturnType<typeof vi.fn>;
    updateSession: ReturnType<typeof vi.fn>;
    deleteSession: ReturnType<typeof vi.fn>;
  };
  let members: { getMembers: ReturnType<typeof vi.fn> };
  let changeDetector: { markForCheck: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    service = {
      listSessions: vi.fn(() => of({
        success: true,
        timeZone: 'Asia/Kolkata',
        sessions: []
      })),
      createSession: vi.fn(() => of({ success: true })),
      updateSession: vi.fn(() => of({ success: true })),
      deleteSession: vi.fn(() => of({ success: true }))
    };
    members = { getMembers: vi.fn(() => of({ members: [{ _id: 'member-1', fullName: 'Member One' }] })) };
    changeDetector = { markForCheck: vi.fn() };
    component = new PersonalTrainerSessions(
      service as unknown as PersonalTrainerService,
      members as unknown as MemberService,
      changeDetector as unknown as ChangeDetectorRef
    );
    component.ngOnInit();
  });

  afterEach(() => component.ngOnDestroy());

  it('creates a valid session once, resets after success, reloads the list and notifies Angular', () => {
    const response = new Subject<any>();
    service.createSession.mockReturnValue(response);
    component.showForm = true;
    component.form = {
      memberId: 'member-1',
      title: '  Strength Training ',
      date: '2026-12-01',
      startTime: '10:00',
      endTime: '11:00',
      repeat: 'none',
      endDate: '',
      weekdays: [],
      notes: ''
    };

    component.save();
    component.save();

    expect(service.createSession).toHaveBeenCalledTimes(1);
    expect(service.createSession).toHaveBeenCalledWith(expect.objectContaining({
      memberId: 'member-1',
      title: 'Strength Training'
    }));
    expect(component.saving).toBe(true);

    response.next({ success: true });
    response.complete();

    expect(component.saving).toBe(false);
    expect(component.showForm).toBe(false);
    expect(component.form.memberId).toBe('');
    expect(component.success).toBe('Session created.');
    expect(service.listSessions).toHaveBeenCalledTimes(2);
    expect(changeDetector.markForCheck).toHaveBeenCalled();
  });

  it('rejects missing clients and invalid times without sending a request', () => {
    component.form = {
      memberId: '',
      title: 'Training',
      date: '2026-12-01',
      startTime: '10:00',
      endTime: '09:00',
      repeat: 'none',
      endDate: '',
      weekdays: [],
      notes: ''
    };

    component.save();

    expect(service.createSession).not.toHaveBeenCalled();
    expect(component.error).toBe('Select a client.');

    component.form.memberId = 'member-1';
    component.save();

    expect(service.createSession).not.toHaveBeenCalled();
    expect(component.error).toBe('End time must be later than start time.');
  });

  it('preserves form values and reports backend errors when creation fails', () => {
    service.createSession.mockReturnValue(throwError(() => ({
      error: { message: 'Client not found in this business' }
    })));
    component.showForm = true;
    component.form = {
      memberId: 'member-1',
      title: 'Training',
      date: '2026-12-01',
      startTime: '10:00',
      endTime: '11:00',
      repeat: 'none',
      endDate: '',
      weekdays: [],
      notes: 'Keep this value'
    };

    component.save();

    expect(component.form.notes).toBe('Keep this value');
    expect(component.showForm).toBe(true);
    expect(component.error).toBe('Client not found in this business');
    expect(component.saving).toBe(false);
  });
});
