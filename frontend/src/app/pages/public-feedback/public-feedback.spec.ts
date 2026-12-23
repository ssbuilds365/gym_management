import { ActivatedRoute } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { ChangeDetectorRef } from '@angular/core';
import { vi } from 'vitest';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { routes } from '../../app.routes';
import { PublicFeedback } from './public-feedback';

describe('PublicFeedback', () => {
  const createComponent = (
    response: any = { success: true, businessName: 'PT Studio', clientName: 'Client One' },
    getPublicFeedback = vi.fn(() => of(response)),
    submitPublicFeedback = vi.fn(() => of({ success: true }))
  ) => {
    const route = {
      snapshot: { paramMap: { get: () => 'opaque-token-value-12345678901234567890' } }
    } as unknown as ActivatedRoute;
    const service = {
      getPublicFeedback,
      submitPublicFeedback
    } as unknown as PersonalTrainerService;
    const changeDetector = { markForCheck: vi.fn() } as unknown as ChangeDetectorRef;
    const component = new PublicFeedback(route, service, changeDetector);
    return { component, getPublicFeedback, submitPublicFeedback, changeDetector };
  };

  it('uses the dedicated public route without a trainer authentication guard', () => {
    const route = routes.find(item => item.path === 'public/trainer-feedback/:token');
    const gymRoute = routes.find(item => item.path === 'public/feedback/:token');

    expect(route).toBeTruthy();
    expect(route?.canActivate).toBeUndefined();
    expect(gymRoute).toBeTruthy();
    expect(gymRoute?.canActivate).toBeUndefined();
  });

  it('loads the public form and securely pre-fills the token-bound client', () => {
    const { component, getPublicFeedback, changeDetector } = createComponent();

    component.ngOnInit();

    expect(getPublicFeedback).toHaveBeenCalledWith('opaque-token-value-12345678901234567890');
    expect(component.formAvailable).toBe(true);
    expect(component.businessName).toBe('PT Studio');
    expect(component.clientName).toBe('Client One');
    expect(changeDetector.markForCheck).toHaveBeenCalled();
  });

  it('resolves invalid and expired links to explicit states', () => {
    const invalid = createComponent(
      {},
      vi.fn(() => throwError(() => ({ error: { code: 'FEEDBACK_LINK_INVALID' } })))
    );
    invalid.component.ngOnInit();
    expect(invalid.component.error).toBe('This feedback link is invalid or unavailable.');
    expect(invalid.component.canRetryLoad).toBe(false);

    const expired = createComponent(
      {},
      vi.fn(() => throwError(() => ({ error: { code: 'FEEDBACK_LINK_EXPIRED' } })))
    );
    expired.component.ngOnInit();
    expect(expired.component.error).toBe('This feedback link has expired. Please contact your trainer.');
    expect(expired.component.canRetryLoad).toBe(false);

    const disabled = createComponent(
      {},
      vi.fn(() => throwError(() => ({ error: { code: 'FEEDBACK_LINK_DISABLED' } })))
    );
    disabled.component.ngOnInit();
    expect(disabled.component.error).toBe('Feedback collection is currently disabled for this account.');
    expect(disabled.component.canRetryLoad).toBe(false);
  });

  it('ends a stalled load request and offers a meaningful retry', () => {
    vi.useFakeTimers();
    try {
      const { component } = createComponent({}, vi.fn(() => NEVER));
      component.ngOnInit();
      expect(component.loading).toBe(true);

      vi.advanceTimersByTime(30000);

      expect(component.loading).toBe(false);
      expect(component.canRetryLoad).toBe(true);
      expect(component.error).toBe('Unable to load feedback form right now. Please try again.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries a network failure without leaving duplicate load requests active', () => {
    const getPublicFeedback = vi.fn()
      .mockReturnValueOnce(throwError(() => new Error('offline')))
      .mockReturnValueOnce(of({ success: true, businessName: 'PT Studio', clientName: '' }));
    const { component } = createComponent({}, getPublicFeedback);

    component.ngOnInit();
    expect(component.canRetryLoad).toBe(true);

    component.loadForm();

    expect(getPublicFeedback).toHaveBeenCalledTimes(2);
    expect(component.formAvailable).toBe(true);
    expect(component.loading).toBe(false);
  });

  it('validates required fields before submission and shows the success state', () => {
    const { component, submitPublicFeedback } = createComponent();
    component.ngOnInit();
    component.submit();

    expect(component.formError).toBe('Select a rating from 1 to 5');
    expect(submitPublicFeedback).not.toHaveBeenCalled();

    component.form.rating = 5;
    component.form.serviceRating = 4;
    component.form.trainerRating = 5;
    component.form.message = 'Helpful training';
    component.form.suggestions = 'More evening sessions';
    component.submit();

    expect(submitPublicFeedback).toHaveBeenCalledWith(component.token, expect.objectContaining({
      clientName: 'Client One',
      rating: 5,
      serviceRating: 4,
      trainerRating: 5,
      message: 'Helpful training',
      suggestions: 'More evening sessions'
    }));
    expect(component.submitted).toBe(true);
  });

  it('keeps the form open and reports a submission error', () => {
    const { component } = createComponent(
      { success: true },
      vi.fn(() => of({ success: true, businessName: 'PT Studio', clientName: '' })),
      vi.fn(() => throwError(() => ({ error: { code: 'FEEDBACK_LINK_USED' } })))
    );
    component.ngOnInit();
    component.form.clientName = 'Client Two';
    component.form.rating = 4;
    component.form.message = 'Good session';
    component.submit();

    expect(component.submitted).toBe(false);
    expect(component.formAvailable).toBe(true);
    expect(component.formError).toBe('This feedback link has already been used.');
  });

  it('does not report success for a failed response or issue duplicate submissions', () => {
    const failedResponse = createComponent(
      { success: true, businessName: 'PT Studio', clientName: '' },
      vi.fn(() => of({ success: true, businessName: 'PT Studio', clientName: '' })),
      vi.fn(() => of({ success: false }))
    );
    failedResponse.component.ngOnInit();
    failedResponse.component.form.clientName = 'Client Two';
    failedResponse.component.form.rating = 4;
    failedResponse.component.form.message = 'Good session';
    failedResponse.component.submit();
    expect(failedResponse.component.submitted).toBe(false);
    expect(failedResponse.component.formError).toBe('Unable to submit feedback right now. Please try again.');

    const pending = createComponent(
      { success: true, businessName: 'PT Studio', clientName: '' },
      vi.fn(() => of({ success: true, businessName: 'PT Studio', clientName: '' })),
      vi.fn(() => NEVER)
    );
    pending.component.ngOnInit();
    pending.component.form.clientName = 'Client Two';
    pending.component.form.rating = 4;
    pending.component.form.message = 'Good session';
    pending.component.submit();
    pending.component.submit();
    expect(pending.submitPublicFeedback).toHaveBeenCalledTimes(1);
    pending.component.ngOnDestroy();
  });
});
