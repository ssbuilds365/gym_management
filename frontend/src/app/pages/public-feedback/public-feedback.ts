import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-public-feedback',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './public-feedback.html',
  styleUrl: './public-feedback.scss'
})
export class PublicFeedback implements OnInit {
  readonly appName = environment.appName;
  token = '';
  businessName = '';
  clientName = '';
  loading = true;
  submitting = false;
  submitted = false;
  formAvailable = false;
  error = '';
  formError = '';
  form = { clientName: '', phone: '', rating: 0, message: '' };

  constructor(private route: ActivatedRoute, private service: PersonalTrainerService) {}

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') || '';
    if (!this.token) {
      this.loading = false;
      this.error = 'Feedback form not found or no longer available';
      return;
    }
    this.service.getPublicFeedback(this.token).subscribe({
      next: response => {
        this.loading = false;
        this.formAvailable = true;
        this.businessName = response.businessName || '';
        this.clientName = response.clientName || '';
      },
      error: error => { this.loading = false; this.error = error.error?.message || 'Feedback form not found'; }
    });
  }

  submit(): void {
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
    this.service.submitPublicFeedback(this.token, this.form).subscribe({
      next: () => { this.submitting = false; this.submitted = true; },
      error: error => { this.submitting = false; this.formError = error.error?.message || 'Unable to submit feedback'; }
    });
  }
}
