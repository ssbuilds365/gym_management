import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MemberService } from '../../services/member';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { createWhatsAppUrl } from '../../utils/global-message';

@Component({
  selector: 'app-personal-trainer-feedback',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-feedback.html',
  styleUrl: './personal-trainer-feedback.scss'
})
export class PersonalTrainerFeedback implements OnInit {
  feedbackUrl = '';
  feedback: any[] = [];
  members: any[] = [];
  selected = new Set<string>();
  search = '';
  memberSearch = '';
  sendOpen = false;
  trainerName = '';
  loading = false;
  error = '';
  success = '';

  constructor(private service: PersonalTrainerService, private memberService: MemberService) {}

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading = true;
    this.service.getFeedbackSettings().subscribe({
      next: response => this.feedbackUrl = response.feedbackUrl || '',
      error: error => this.error = error.error?.message || 'Unable to load feedback URL'
    });
    this.service.listFeedback(this.search).subscribe({
      next: response => { this.loading = false; this.feedback = response.feedback || []; },
      error: error => { this.loading = false; this.error = error.error?.message || 'Unable to load feedback'; }
    });
  }

  copyUrl(): void {
    if (!this.feedbackUrl) return;
    navigator.clipboard?.writeText(this.feedbackUrl);
  }

  regenerate(): void {
    this.service.regenerateFeedbackToken().subscribe({
      next: response => { this.feedbackUrl = response.feedbackUrl; this.success = 'Feedback URL regenerated. Previous links are now invalid.'; }
    });
  }

  openSend(): void {
    this.sendOpen = true;
    this.selected.clear();
    this.memberService.getMembers('', '', 1, 100).subscribe({
      next: response => this.members = response.members || []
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

  whatsappUrl(member: any): string {
    const message = `Hello ${member.fullName},\n\nThank you for choosing me as your personal fitness trainer.\n\nYour feedback is valuable and helps me improve my coaching and training services.\n\nPlease take a moment to share your experience using the link below:\n\n${this.feedbackUrl}\n\nThank you!\n${this.trainerName || 'Your Personal Trainer'}`;
    return createWhatsAppUrl(member.phone, message);
  }

  deleteFeedback(item: any): void {
    if (!window.confirm('Permanently delete this feedback?')) return;
    this.service.deleteFeedback(item._id).subscribe({
      next: () => this.load(),
      error: error => this.error = error.error?.message || 'Unable to delete feedback'
    });
  }
}
