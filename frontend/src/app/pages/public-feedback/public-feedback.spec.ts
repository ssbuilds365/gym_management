import { ActivatedRoute } from '@angular/router';
import { of, throwError } from 'rxjs';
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
    const component = new PublicFeedback(route, service);
    return { component, getPublicFeedback, submitPublicFeedback };
  };

  it('uses the dedicated public route without a trainer authentication guard', () => {
    const route = routes.find(item => item.path === 'public/trainer-feedback/:token');

    expect(route).toBeTruthy();
    expect(route?.canActivate).toBeUndefined();
  });

  it('loads the public form and securely pre-fills the token-bound client', () => {
    const { component, getPublicFeedback } = createComponent();

    component.ngOnInit();

    expect(getPublicFeedback).toHaveBeenCalledWith('opaque-token-value-12345678901234567890');
    expect(component.formAvailable).toBe(true);
    expect(component.businessName).toBe('PT Studio');
    expect(component.clientName).toBe('Client One');
  });

  it('validates required fields before submission and shows the success state', () => {
    const { component, submitPublicFeedback } = createComponent();
    component.ngOnInit();
    component.submit();

    expect(component.formError).toBe('Select a rating from 1 to 5');
    expect(submitPublicFeedback).not.toHaveBeenCalled();

    component.form.rating = 5;
    component.form.message = 'Helpful training';
    component.submit();

    expect(submitPublicFeedback).toHaveBeenCalledWith(component.token, expect.objectContaining({
      clientName: 'Client One',
      rating: 5,
      message: 'Helpful training'
    }));
    expect(component.submitted).toBe(true);
  });

  it('keeps the form open and reports a submission error', () => {
    const { component } = createComponent(
      { success: true },
      vi.fn(() => of({ success: true, businessName: 'PT Studio', clientName: '' })),
      vi.fn(() => throwError(() => ({ error: { message: 'Link was already used' } })))
    );
    component.ngOnInit();
    component.form.clientName = 'Client Two';
    component.form.rating = 4;
    component.form.message = 'Good session';
    component.submit();

    expect(component.submitted).toBe(false);
    expect(component.formAvailable).toBe(true);
    expect(component.formError).toBe('Link was already used');
  });
});
