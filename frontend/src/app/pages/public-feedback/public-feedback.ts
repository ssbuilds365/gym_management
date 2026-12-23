import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { environment } from '../../../environments/environment';
import { Subscription, timeout } from 'rxjs';

@Component({
  selector: 'app-public-feedback',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './public-feedback.html',
  styleUrl: './public-feedback.scss'
})
export class PublicFeedback implements OnInit, OnDestroy {
  readonly appName = environment.appName;
  token = '';
  businessName = '';
  clientName = '';
  loading = false;
  submitting = false;
  submitted = false;
  formAvailable = false;
  canRetryLoad = false;
  error = '';
  formError = '';
  form = {
    clientName: '',
    phone: '',
    rating: 0,
    serviceRating: 0,
    trainerRating: 0,
    message: '',
    suggestions: '',
    website: ''
  };
  private loadRequest?: Subscription;
  private submitRequest?: Subscription;
  private readonly requestTimeoutMs = 30000;

  constructor(
    private route: ActivatedRoute,
    private service: PersonalTrainerService,
    private changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') || '';
    this.loadForm();
  }

  ngOnDestroy(): void {
    this.loadRequest?.unsubscribe();
    this.submitRequest?.unsubscribe();
  }

  loadForm(): void {
    if (this.loading) return;
    if (!this.token) {
      this.loading = false;
      this.error = 'This feedback link is invalid or unavailable.';
      return;
    }
    this.loading = true;
    this.error = '';
    this.formError = '';
    this.canRetryLoad = false;
    this.loadRequest?.unsubscribe();
    this.loadRequest = this.service.getPublicFeedback(this.token).pipe(
      timeout({ first: this.requestTimeoutMs })
    ).subscribe({
      next: response => {
        this.loading = false;
        if (response?.success !== true) {
          this.formAvailable = false;
          this.error = 'This feedback link is invalid or unavailable.';
          this.changeDetector.markForCheck();
          return;
        }
        this.formAvailable = true;
        this.businessName = response.businessName || '';
        this.clientName = response.clientName || '';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.loading = false;
        this.error = this.getRequestMessage(error, 'load');
        this.canRetryLoad = !this.isUnavailableLinkError(error);
        this.changeDetector.markForCheck();
      }
    });
  }

  submit(): void {
    if (!this.formAvailable || this.submitting || this.submitted) return;
    if (!this.clientName && !this.form.clientName.trim()) {
      this.formError = 'Enter your name';
      return;
    }
    if (!Number.isInteger(Number(this.form.rating)) || this.form.rating < 1 || this.form.rating > 5) {
      this.formError = 'Select a rating from 1 to 5';
      return;
    }
    if (!this.form.message.trim() || this.form.message.trim().length > 3000) {
      this.formError = 'Enter feedback from 1 to 3000 characters';
      return;
    }
    this.submitting = true;
    this.formError = '';
    this.form.clientName = this.clientName || this.form.clientName.trim();
    if (this.clientName) this.form.phone = '';
    this.submitRequest?.unsubscribe();
    const payload = {
      ...this.form,
      serviceRating: this.form.serviceRating || undefined,
      trainerRating: this.form.trainerRating || undefined
    };
    this.submitRequest = this.service.submitPublicFeedback(this.token, payload).pipe(
      timeout({ first: this.requestTimeoutMs })
    ).subscribe({
      next: response => {
        this.submitting = false;
        if (response?.success !== true) {
          this.formError = typeof response?.message === 'string'
            ? response.message
            : 'Unable to submit feedback right now. Please try again.';
          this.changeDetector.markForCheck();
          return;
        }
        this.submitted = true;
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.submitting = false;
        this.formError = this.getRequestMessage(error, 'submit');
        this.changeDetector.markForCheck();
      }
    });
  }

  private isUnavailableLinkError(error: unknown): boolean {
    return ['FEEDBACK_LINK_INVALID', 'FEEDBACK_LINK_EXPIRED', 'FEEDBACK_LINK_USED', 'FEEDBACK_LINK_DISABLED']
      .includes(this.getErrorDetails(error).code || '');
  }

  private getRequestMessage(error: unknown, action: 'load' | 'submit'): string {
    const details = this.getErrorDetails(error);
    switch (details.code) {
      case 'FEEDBACK_LINK_INVALID':
        return 'This feedback link is invalid or unavailable.';
      case 'FEEDBACK_LINK_EXPIRED':
        return 'This feedback link has expired. Please contact your trainer.';
      case 'FEEDBACK_LINK_USED':
        return 'This feedback link has already been used.';
      case 'FEEDBACK_LINK_DISABLED':
        return 'Feedback collection is currently disabled for this account.';
      default:
        if ((details.status === 400 || details.status === 429) && details.message) {
          return details.message;
        }
        return action === 'submit'
          ? 'Unable to submit feedback right now. Please try again.'
          : 'Unable to load feedback form right now. Please try again.';
    }
  }

  private getErrorDetails(error: unknown): { code?: string; message?: string; status?: number } {
    if (typeof error !== 'object' || error === null) return {};
    const record = error as Record<string, unknown>;
    const body = record['error'];
    const bodyRecord = typeof body === 'object' && body !== null
      ? body as Record<string, unknown>
      : {};
    return {
      code: typeof bodyRecord['code'] === 'string' ? bodyRecord['code'] : undefined,
      message: typeof bodyRecord['message'] === 'string' ? bodyRecord['message'] : undefined,
      status: typeof record['status'] === 'number' ? record['status'] : undefined
    };
  }
}
