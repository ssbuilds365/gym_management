import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { AuthService } from '../../../services/auth';
import { ForgotPassword } from './forgot-password';

describe('ForgotPassword', () => {
  let fixture: ComponentFixture<ForgotPassword>;
  let component: ForgotPassword;
  let forgotPassword: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    forgotPassword = vi.fn().mockReturnValue(of({
      requestAccepted: true,
      requestId: 'reset-request-123',
      message: 'Request received. If an account matches this email, a reset link will be sent.'
    }));
    await TestBed.configureTestingModule({
      imports: [ForgotPassword],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { forgotPassword } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(ForgotPassword);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('submits the normalized email and shows a neutral, non-success status', () => {
    component.form.controls.email.setValue(' owner@example.test ');
    component.submit();

    expect(forgotPassword).toHaveBeenCalledWith('owner@example.test');
    expect(component.infoMessage).toContain('If an account matches');
    expect(component.requestId).toBe('reset-request-123');
    expect(component.errorMessage).toBe('');
  });

  it('does not claim email delivery when the request cannot be confirmed', () => {
    forgotPassword.mockReturnValue(throwError(() => ({
      error: {
        message: 'We could not process the reset request. Please try again later.',
        requestId: 'request-reference'
      }
    })));
    component.form.controls.email.setValue('owner@example.test');

    component.submit();

    expect(component.infoMessage).toBe('');
    expect(component.errorMessage).toContain('could not process the reset request');
  });

  it('does not show request-accepted status for an unconfirmed response', () => {
    forgotPassword.mockReturnValue(of({
      success: false,
      message: 'Reset email could not be confirmed.'
    }));
    component.form.controls.email.setValue('owner@example.test');

    component.submit();

    expect(component.infoMessage).toBe('');
    expect(component.errorMessage).toBe('Reset email could not be confirmed.');
  });

  it('ends a stalled request instead of leaving the form loading forever', () => {
    vi.useFakeTimers();
    try {
      forgotPassword.mockReturnValue(NEVER);
      component.form.controls.email.setValue('owner@example.test');
      component.submit();

      expect(component.loading).toBe(true);
      vi.advanceTimersByTime(20000);

      expect(component.loading).toBe(false);
      expect(component.errorMessage).toContain('could not process the reset request');
    } finally {
      vi.useRealTimers();
    }
  });
});
