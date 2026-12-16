import { of } from 'rxjs';
import { ChangeDetectorRef } from '@angular/core';
import { vi } from 'vitest';
import { MemberService } from '../../services/member';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerFeedback } from './personal-trainer-feedback';

describe('PersonalTrainerFeedback', () => {
  it('creates a client-bound URL and opens WhatsApp for the selected client number', () => {
    const feedbackService = {
      getFeedbackSettings: vi.fn(() => of({ feedbackUrl: 'https://fitness.example/public/trainer-feedback/global-token' })),
      listFeedback: vi.fn(() => of({ feedback: [] })),
      createMemberFeedbackLink: vi.fn(() => of({
        feedbackUrl: 'https://fitness.example/public/trainer-feedback/member-token'
      }))
    };
    const memberService = {
      getAllMatchingMembers: vi.fn(() => of([{ _id: 'member-1', fullName: 'Client One', phone: '9876543210' }]))
    };
    const component = new PersonalTrainerFeedback(
      feedbackService as unknown as PersonalTrainerService,
      memberService as unknown as MemberService,
      { markForCheck: vi.fn() } as unknown as ChangeDetectorRef
    );
    component.businessType = 'Gym';
    const popup = { opener: window, location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);

    component.ngOnInit();
    component.openSend();
    component.toggle(component.members[0]);
    component.sendViaWhatsApp(component.members[0]);

    expect(feedbackService.createMemberFeedbackLink).toHaveBeenCalledWith('member-1');
    expect(open).toHaveBeenCalledWith('about:blank', '_blank');
    expect(popup.opener).toBeNull();
    expect(popup.location.href).toContain('https://wa.me/919876543210?text=');
    expect(decodeURIComponent(popup.location.href.split('?text=')[1])).toContain(
      'https://fitness.example/public/trainer-feedback/member-token'
    );
    expect(decodeURIComponent(popup.location.href.split('?text=')[1])).toContain('our gym');
  });
});
