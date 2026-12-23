import { ChangeDetectorRef } from '@angular/core';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerFeedback } from './personal-trainer-feedback';

describe('PersonalTrainerFeedback', () => {
  it('reuses the account permanent link for copying and WhatsApp sharing', () => {
    const permanentUrl = 'https://fitness.example/public/trainer-feedback/permanent-token';
    const feedbackService = {
      getFeedbackSettings: vi.fn(() => of({ success: true, feedbackUrl: permanentUrl, active: true })),
      listFeedback: vi.fn(() => of({ feedback: [], summary: { total: 0 }, pagination: { totalPages: 1 } })),
      updateFeedbackSettings: vi.fn(() => of({ active: false }))
    };
    const component = new PersonalTrainerFeedback(
      feedbackService as unknown as PersonalTrainerService,
      { markForCheck: vi.fn() } as unknown as ChangeDetectorRef
    );
    const popup = { opener: window };
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);

    component.ngOnInit();
    component.shareOnWhatsApp();
    component.toggleCollection();

    expect(component.feedbackUrl).toBe(permanentUrl);
    expect(feedbackService.getFeedbackSettings).toHaveBeenCalledTimes(1);
    expect(feedbackService.updateFeedbackSettings).toHaveBeenCalledWith(false);
    expect(component.active).toBe(false);
    expect(open).toHaveBeenCalledWith(expect.stringContaining(encodeURIComponent(permanentUrl)), '_blank');
    expect(popup.opener).toBeNull();

    component.ngOnDestroy();
    open.mockRestore();
  });

  it('loads dashboard filters and complete feedback details from the service', () => {
    const item = {
      _id: 'feedback-1',
      clientName: 'Client One',
      message: 'A full message\nwith paragraphs',
      suggestions: 'More evening sessions'
    };
    const feedbackService = {
      getFeedbackSettings: vi.fn(() => of({ success: true, feedbackUrl: 'https://fitness.example/feedback/token', active: true })),
      listFeedback: vi.fn(() => of({
        feedback: [item],
        summary: { total: 4, averageRating: 4.5, ratingCounts: { '5': 2 } },
        pagination: { totalPages: 1 }
      }))
    };
    const component = new PersonalTrainerFeedback(
      feedbackService as unknown as PersonalTrainerService,
      { markForCheck: vi.fn() } as unknown as ChangeDetectorRef
    );

    component.rating = '5';
    component.sort = 'highest';
    component.ngOnInit();
    component.openFeedback(item);

    expect(feedbackService.listFeedback).toHaveBeenCalledWith('', 1, 20, '5', 'highest');
    expect(component.summary.total).toBe(4);
    expect(component.selectedFeedback?.message).toBe('A full message\nwith paragraphs');

    component.ngOnDestroy();
  });

  it('clears loading on settings failure and permits a refresh retry', () => {
    const feedbackService = {
      getFeedbackSettings: vi.fn()
        .mockReturnValueOnce(throwError(() => ({ status: 0 })))
        .mockReturnValueOnce(of({
          success: true,
          feedbackUrl: 'https://fitness.example/public/trainer-feedback/reused-token',
          active: true
        })),
      listFeedback: vi.fn(() => of({ feedback: [] }))
    };
    const component = new PersonalTrainerFeedback(
      feedbackService as unknown as PersonalTrainerService,
      { markForCheck: vi.fn() } as unknown as ChangeDetectorRef
    );

    component.load();
    expect(component.settingsLoading).toBe(false);
    expect(component.error).toContain('Check your connection');

    component.load();
    expect(component.settingsLoading).toBe(false);
    expect(component.feedbackUrl).toContain('reused-token');
    expect(feedbackService.getFeedbackSettings).toHaveBeenCalledTimes(2);

    component.ngOnDestroy();
  });
});
