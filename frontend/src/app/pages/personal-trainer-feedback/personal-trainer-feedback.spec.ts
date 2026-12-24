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

  it('cancels deletion safely and refreshes the list after confirmed deletion', () => {
    const item = { _id: 'feedback-1', clientName: 'Client One' };
    const feedbackService = {
      getFeedbackSettings: vi.fn(() => of({
        success: true,
        feedbackUrl: 'https://fitness.example/public/feedback/token',
        active: true
      })),
      listFeedback: vi.fn(() => of({
        feedback: [],
        summary: { total: 0, averageRating: 0, ratingCounts: { '5': 0 } },
        pagination: { totalPages: 1 }
      })),
      deleteFeedback: vi.fn(() => of({ success: true }))
    };
    const component = new PersonalTrainerFeedback(
      feedbackService as unknown as PersonalTrainerService,
      { markForCheck: vi.fn() } as unknown as ChangeDetectorRef
    );
    const confirm = vi.spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);

    component.ngOnInit();
    component.deleteFeedback(item);
    expect(feedbackService.deleteFeedback).not.toHaveBeenCalled();

    component.deleteFeedback(item);

    expect(confirm).toHaveBeenNthCalledWith(1, 'Are you sure you want to delete this feedback?');
    expect(feedbackService.deleteFeedback).toHaveBeenCalledWith(item._id);
    expect(component.success).toBe('Feedback deleted successfully.');
    expect(feedbackService.listFeedback).toHaveBeenCalledTimes(2);
    expect(component.feedback).toEqual([]);

    component.ngOnDestroy();
    confirm.mockRestore();
  });

  it('does not report success when the delete API returns an unsuccessful response', () => {
    const feedbackService = {
      getFeedbackSettings: vi.fn(() => of({ success: true, feedbackUrl: 'https://fitness.example/feedback/token' })),
      listFeedback: vi.fn(() => of({ feedback: [] })),
      deleteFeedback: vi.fn(() => of({ success: false, message: 'Feedback not found' }))
    };
    const component = new PersonalTrainerFeedback(
      feedbackService as unknown as PersonalTrainerService,
      { markForCheck: vi.fn() } as unknown as ChangeDetectorRef
    );
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    component.ngOnInit();
    component.deleteFeedback({ _id: 'missing-feedback' });

    expect(component.success).toBe('');
    expect(component.error).toBe('Feedback not found');
    expect(feedbackService.listFeedback).toHaveBeenCalledTimes(1);

    component.ngOnDestroy();
    vi.restoreAllMocks();
  });
});
