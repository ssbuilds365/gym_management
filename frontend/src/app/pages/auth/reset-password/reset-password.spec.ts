import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { AuthService } from '../../../services/auth';
import { ResetPassword } from './reset-password';

describe('ResetPassword', () => {
  let fixture: ComponentFixture<ResetPassword>;
  let component: ResetPassword;
  let resetPassword: ReturnType<typeof vi.fn>;
  let validateResetToken: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    resetPassword = vi.fn().mockReturnValue(of({ success: true }));
    validateResetToken = vi.fn().mockReturnValue(of({ success: true, valid: true }));
    navigate = vi.fn();
    await TestBed.configureTestingModule({
      imports: [ResetPassword],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: { get: () => 'a'.repeat(64) } } }
        },
        { provide: Router, useValue: { navigate } },
        {
          provide: AuthService,
          useValue: {
            validateResetToken,
            resetPassword
          }
        }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(ResetPassword);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('validates the token and submits a matching new password', () => {
    expect(fixture.nativeElement.textContent).toContain('New Password');
    expect(fixture.nativeElement.textContent).toContain('Confirm New Password');
    expect(validateResetToken).toHaveBeenCalledTimes(1);
    component.form.setValue({
      newPassword: 'NewPassword2!',
      confirmPassword: 'NewPassword2!'
    });

    component.submit();

    expect(resetPassword).toHaveBeenCalledWith({
      token: 'a'.repeat(64),
      newPassword: 'NewPassword2!',
      confirmPassword: 'NewPassword2!'
    });
    expect(navigate).toHaveBeenCalledWith(['/login'], {
      queryParams: { reset: 'success' },
      replaceUrl: true
    });
  });

  it('rejects mismatching confirmation without calling reset API', () => {
    component.form.setValue({
      newPassword: 'NewPassword2!',
      confirmPassword: 'DifferentPassword3!'
    });

    component.submit();

    expect(component.errorMessage).toContain('do not match');
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('does not render a reset form when token validation is not confirmed', () => {
    fixture.destroy();
    validateResetToken.mockReturnValue(of({ success: false, valid: true }));
    fixture = TestBed.createComponent(ResetPassword);
    component = fixture.componentInstance;
    fixture.detectChanges();

    expect(component.validToken).toBe(false);
    expect(component.errorMessage).toContain('invalid, expired, or already used');
  });

  it('does not redirect when the reset endpoint does not confirm success', () => {
    resetPassword.mockReturnValue(of({
      success: false,
      message: 'Password reset was not confirmed.'
    }));
    component.form.setValue({
      newPassword: 'NewPassword2!',
      confirmPassword: 'NewPassword2!'
    });

    component.submit();

    expect(navigate).not.toHaveBeenCalled();
    expect(component.errorMessage).toBe('Password reset was not confirmed.');
  });

  it('keeps the form available for a retry if the new password was not accepted', () => {
    resetPassword.mockReturnValue(throwError(() => ({
      error: {
        code: 'PASSWORD_UNCHANGED',
        message: 'Choose a password that differs from your current password.'
      }
    })));
    component.form.setValue({
      newPassword: 'OldPassword1!',
      confirmPassword: 'OldPassword1!'
    });

    component.submit();

    expect(component.validToken).toBe(true);
    expect(component.errorMessage).toContain('differs from your current password');
  });

  it('disables the form after the backend rejects the reset token', () => {
    resetPassword.mockReturnValue(throwError(() => ({
      error: {
        code: 'RESET_TOKEN_INVALID',
        message: 'This reset link is invalid, expired, or already used.'
      }
    })));
    component.form.setValue({
      newPassword: 'NewPassword2!',
      confirmPassword: 'NewPassword2!'
    });

    component.submit();

    expect(component.validToken).toBe(false);
  });

  it('ends stalled token validation instead of leaving the page loading forever', () => {
    vi.useFakeTimers();
    try {
      fixture.destroy();
      validateResetToken.mockReturnValue(NEVER);
      fixture = TestBed.createComponent(ResetPassword);
      component = fixture.componentInstance;
      fixture.detectChanges();

      expect(component.validating).toBe(true);
      vi.advanceTimersByTime(15000);

      expect(component.validating).toBe(false);
      expect(component.validToken).toBe(false);
      expect(component.errorMessage).toContain('Unable to verify');
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects passwords that do not meet the reset strength policy', () => {
    component.form.setValue({
      newPassword: 'password123',
      confirmPassword: 'password123'
    });

    component.submit();

    expect(component.form.controls.newPassword.invalid).toBe(true);
    expect(resetPassword).not.toHaveBeenCalled();
  });
});
