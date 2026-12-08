import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MemberService } from '../../services/member';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { createWhatsAppUrl, normalizeIndianMobile } from '../../utils/global-message';

@Component({
  selector: 'app-personal-trainer-feedback',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-feedback.html',
  styleUrl: './personal-trainer-feedback.scss'
})
export class PersonalTrainerFeedback implements OnInit, OnDestroy {
  feedbackUrl = '';
  feedback: any[] = [];
  members: any[] = [];
  selected = new Set<string>();
  search = '';
  page = 1;
  limit = 20;
  totalPages = 1;
  memberSearch = '';
  sendOpen = false;
  trainerName = '';
  sendingMemberId = '';
  loading = false;
  error = '';
  success = '';
  private searchTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private service: PersonalTrainerService,
    private memberService: MemberService,
    private changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.clearSearchTimer(); }

  onSearchChange(): void {
    this.clearSearchTimer();
    this.searchTimer = setTimeout(() => {
      this.page = 1;
      this.load();
    }, 250);
  }

  load(): void {
    this.loading = true;
    this.error = '';
    this.changeDetector.markForCheck();
    this.service.getFeedbackSettings().subscribe({
      next: response => {
        this.feedbackUrl = response.feedbackUrl || '';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.error = error.error?.message || 'Unable to load feedback URL';
        this.changeDetector.markForCheck();
      }
    });
    this.service.listFeedback(this.search, this.page, this.limit).subscribe({
      next: response => {
        this.loading = false;
        this.feedback = response.feedback || [];
        this.totalPages = response?.pagination?.totalPages || 1;
        this.changeDetector.markForCheck();
      },
      error: error => {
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
      this.success = 'Feedback URL copied';
      this.error = '';
    }).catch(() => {
      this.error = 'Unable to copy the feedback URL';
    });
  }

  regenerate(): void {
    this.service.regenerateFeedbackToken().subscribe({
      next: response => {
        this.feedbackUrl = response.feedbackUrl;
        this.success = 'Feedback URL regenerated. Previous links are now invalid.';
        this.error = '';
      },
      error: error => this.error = error.error?.message || 'Unable to regenerate feedback URL'
    });
  }

  openSend(): void {
    this.sendOpen = true;
    this.selected.clear();
    this.memberSearch = '';
    this.memberService.getAllMatchingMembers('', '').subscribe({
      next: members => this.members = members,
      error: error => this.error = error.error?.message || 'Unable to load clients'
    });
  }

  toggle(member: any): void {
    this.selected.has(member._id) ? this.selected.delete(member._id) : this.selected.add(member._id);
  }

  selectAll(): void {
    this.visibleMembers().forEach(member => this.selected.add(member._id));
  }

  clearSelection(): void { this.selected.clear(); }

  visibleMembers(): any[] {
    const query = this.memberSearch.trim().toLowerCase();
    return this.members.filter(member => !query || member.fullName?.toLowerCase().includes(query) || member.phone?.includes(query));
  }

  sendViaWhatsApp(member: any): void {
    if (!this.selected.has(member._id) || this.sendingMemberId) return;
    if (!normalizeIndianMobile(member.phone)) {
      this.error = 'This client does not have a valid WhatsApp mobile number';
      return;
    }
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      this.error = 'Allow pop-ups to open WhatsApp';
      return;
    }
    popup.opener = null;
    this.error = '';
    this.sendingMemberId = member._id;
    this.service.createMemberFeedbackLink(member._id).subscribe({
      next: response => {
        if (!response.feedbackUrl) {
          popup.close();
          this.sendingMemberId = '';
          this.error = 'Feedback link was not returned by the server';
          return;
        }
        const message = `Hello! We value your feedback. Please take a moment to share your experience with our personal training service using this link: ${response.feedbackUrl}. Thank you!`;
        popup.location.href = createWhatsAppUrl(member.phone, message);
        this.sendingMemberId = '';
      },
      error: error => {
        popup.close();
        this.sendingMemberId = '';
        this.error = error.error?.message || 'Unable to create a feedback link';
      }
    });
  }

  deleteFeedback(item: any): void {
    if (!window.confirm('Permanently delete this feedback?')) return;
    this.service.deleteFeedback(item._id).subscribe({
      next: () => this.load(),
      error: error => this.error = error.error?.message || 'Unable to delete feedback'
    });
  }
}
