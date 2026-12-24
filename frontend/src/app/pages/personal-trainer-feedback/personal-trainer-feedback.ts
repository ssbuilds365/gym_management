import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription, timeout } from 'rxjs';
import { PersonalTrainerService } from '../../services/personal-trainer';

interface FeedbackSummary {
  total: number;
  averageRating: number;
  ratingCounts: Record<string, number>;
}

const emptySummary = (): FeedbackSummary => ({
  total: 0,
  averageRating: 0,
  ratingCounts: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 }
});

@Component({
  selector: 'app-personal-trainer-feedback',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-feedback.html',
  styleUrl: './personal-trainer-feedback.scss'
})
export class PersonalTrainerFeedback implements OnInit, OnDestroy {
  @Input() businessType = 'Personal Trainer';

  feedbackUrl = '';
  qrDataUrl = '';
  active = true;
  feedback: any[] = [];
  summary = emptySummary();
  selectedFeedback: any | null = null;
  search = '';
  rating = 'all';
  sort = 'newest';
  page = 1;
  limit = 20;
  totalPages = 1;
  loading = false;
  settingsLoading = false;
  savingSettings = false;
  error = '';
  success = '';
  private searchTimer?: ReturnType<typeof setTimeout>;
  private refreshTimer?: ReturnType<typeof setInterval>;
  private listRequest?: Subscription;
  private settingsRequest?: Subscription;
  private readonly actionRequests = new Subscription();
  private settingsLoaded = false;
  private listSequence = 0;
  private destroyed = false;

  constructor(
    private service: PersonalTrainerService,
    private changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.load();
    this.refreshTimer = setInterval(() => {
      if (!this.loading) this.load();
    }, 60000);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.clearSearchTimer();
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.listRequest?.unsubscribe();
    this.settingsRequest?.unsubscribe();
    this.actionRequests.unsubscribe();
  }

  onSearchChange(): void {
    this.clearSearchTimer();
    this.searchTimer = setTimeout(() => {
      this.page = 1;
      this.load();
    }, 250);
  }

  onFilterChange(): void {
    this.page = 1;
    this.load();
  }

  load(): void {
    this.loading = true;
    this.error = '';
    this.changeDetector.markForCheck();
    if (!this.settingsLoaded && !this.settingsRequest) {
      this.settingsLoading = true;
      const request = this.service.getFeedbackSettings().pipe(
        timeout({ first: 15000 })
      ).subscribe({
        next: response => {
          this.settingsLoading = false;
          if (response?.success !== true || typeof response.feedbackUrl !== 'string' || !response.feedbackUrl) {
            this.feedbackUrl = '';
            this.error = 'Feedback settings are unavailable. Refresh to try again.';
            this.settingsRequest = undefined;
            this.changeDetector.markForCheck();
            return;
          }
          this.feedbackUrl = response.feedbackUrl;
          this.active = response.active !== false;
          this.settingsLoaded = true;
          this.settingsRequest = undefined;
          this.generateQrCode(this.feedbackUrl);
          this.changeDetector.markForCheck();
        },
        error: error => {
          this.settingsLoading = false;
          this.error = error.error?.message || (
            error.status === 0 || error.name === 'TimeoutError'
              ? 'Feedback settings are unavailable. Check your connection and try again.'
              : 'Unable to load feedback settings. Please try again.'
          );
          this.settingsRequest = undefined;
          this.changeDetector.markForCheck();
        }
      });
      this.settingsRequest = request.closed ? undefined : request;
    }

    const sequence = ++this.listSequence;
    this.listRequest?.unsubscribe();
    this.listRequest = this.service.listFeedback(
      this.search,
      this.page,
      this.limit,
      this.rating,
      this.sort
    ).subscribe({
      next: response => {
        if (sequence !== this.listSequence) return;
        this.loading = false;
        this.feedback = response.feedback || [];
        this.summary = response.summary || emptySummary();
        this.totalPages = response?.pagination?.totalPages || 1;
        this.changeDetector.markForCheck();
      },
      error: error => {
        if (sequence !== this.listSequence) return;
        this.loading = false;
        this.error = error.error?.message || 'Unable to load feedback';
        this.changeDetector.markForCheck();
      }
    });
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.page) return;
    this.page = page;
    this.load();
  }

  trackFeedback(_: number, item: any): string {
    return String(item._id);
  }

  private clearSearchTimer(): void {
    if (!this.searchTimer) return;
    clearTimeout(this.searchTimer);
    this.searchTimer = undefined;
  }

  private async generateQrCode(url: string): Promise<void> {
    if (!url) {
      this.qrDataUrl = '';
      return;
    }
    try {
      const QRCode = await import('qrcode');
      const dataUrl = await QRCode.toDataURL(url, { width: 220, margin: 1 });
      if (this.destroyed || this.feedbackUrl !== url) return;
      this.qrDataUrl = dataUrl;
      this.changeDetector.markForCheck();
    } catch {
      this.error = 'Unable to generate the feedback QR code';
      this.changeDetector.markForCheck();
    }
  }

  copyUrl(): void {
    if (!this.feedbackUrl) {
      this.error = 'Feedback URL is not available yet';
      return;
    }
    if (!navigator.clipboard) {
      this.error = 'Clipboard access is unavailable in this browser';
      return;
    }
    navigator.clipboard.writeText(this.feedbackUrl).then(() => {
      this.success = 'Permanent feedback link copied';
      this.error = '';
      this.changeDetector.markForCheck();
    }).catch(() => {
      this.error = 'Unable to copy the feedback URL';
      this.changeDetector.markForCheck();
    });
  }

  shareOnWhatsApp(): void {
    if (!this.feedbackUrl) {
      this.error = 'Feedback URL is not available yet';
      return;
    }
    const message = [
      'Hi! We would love to hear your feedback about your experience with us.',
      '',
      'Please take a moment to share your feedback using this link:',
      '',
      this.feedbackUrl,
      '',
      'Your feedback helps us improve our services. Thank you!'
    ].join('\n');
    const popup = window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank');
    if (!popup) {
      this.error = 'Allow pop-ups to open WhatsApp';
      this.changeDetector.markForCheck();
      return;
    }
    popup.opener = null;
    this.error = '';
  }

  toggleCollection(): void {
    if (this.savingSettings) return;
    this.savingSettings = true;
    this.actionRequests.add(this.service.updateFeedbackSettings(!this.active).subscribe({
      next: response => {
        this.active = response.active !== false;
        this.savingSettings = false;
        this.success = this.active
          ? 'Feedback collection enabled'
          : 'Feedback collection paused. Your link has not changed.';
        this.error = '';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.savingSettings = false;
        this.error = error.error?.message || 'Unable to update feedback collection';
        this.changeDetector.markForCheck();
      }
    }));
  }

  openFeedback(item: any): void {
    this.selectedFeedback = item;
  }

  closeFeedback(): void {
    this.selectedFeedback = null;
  }

  deleteFeedback(item: any): void {
    if (!window.confirm('Are you sure you want to delete this feedback?')) return;
    this.actionRequests.add(this.service.deleteFeedback(item._id).subscribe({
      next: response => {
        if (response?.success !== true) {
          this.error = response?.message || 'Unable to delete feedback';
          this.changeDetector.markForCheck();
          return;
        }
        if (this.selectedFeedback?._id === item._id) this.selectedFeedback = null;
        this.success = 'Feedback deleted successfully.';
        this.load();
      },
      error: error => {
        this.error = error.error?.message || 'Unable to delete feedback';
        this.changeDetector.markForCheck();
      }
    }));
  }
}
