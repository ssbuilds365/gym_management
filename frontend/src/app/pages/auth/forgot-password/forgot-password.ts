import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { finalize, timeout } from 'rxjs';
import { AuthService } from '../../../services/auth';

@Component({
  selector: 'app-forgot-password',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './forgot-password.html',
  styleUrl: '../login/login.scss'
})
export class ForgotPassword {
  readonly form;
  loading = false;
  infoMessage = '';
  errorMessage = '';
  requestId = '';

  constructor(
    formBuilder: FormBuilder,
    private readonly auth: AuthService,
    private readonly changeDetector: ChangeDetectorRef
  ) {
    this.form = formBuilder.nonNullable.group({
      email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]]
    });
  }

  submit(): void {
    if (this.loading) return;
    this.infoMessage = '';
    this.errorMessage = '';
    this.requestId = '';
    this.form.controls.email.setValue(this.form.controls.email.value.trim());
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.loading = true;
    this.auth.forgotPassword(this.form.controls.email.value.trim())
      .pipe(timeout({ first: 20000 }), finalize(() => {
        this.loading = false;
        this.changeDetector.markForCheck();
      }))
      .subscribe({
        next: response => {
          if (response?.requestAccepted !== true) {
            this.errorMessage = response?.message ||
              'We could not process the reset request. Please try again later.';
            return;
          }
          this.requestId = typeof response.requestId === 'string' ? response.requestId : '';
          this.infoMessage = response.message ||
            'Request received. If an account matches this email, a reset link will be sent.';
        },
        error: error => {
          this.requestId = typeof error.error?.requestId === 'string' ? error.error.requestId : '';
          this.errorMessage = error.error?.message ||
            'We could not process the reset request. Please try again later.';
        }
      });
  }
}
