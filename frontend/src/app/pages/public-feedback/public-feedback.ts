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
  loading = true;
  submitting = false;
  submitted = false;
  error = '';
  form: any = { clientName: '', phone: '', rating: 5, message: '' };

  constructor(private route: ActivatedRoute, private service: PersonalTrainerService) {}

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') || '';
    this.service.getPublicFeedback(this.token).subscribe({
      next: response => { this.loading = false; this.businessName = response.businessName || 'Personal Trainer'; },
      error: error => { this.loading = false; this.error = error.error?.message || 'Feedback form not found'; }
    });
  }

  submit(): void {
    this.submitting = true;
    this.error = '';
    this.service.submitPublicFeedback(this.token, this.form).subscribe({
      next: () => { this.submitting = false; this.submitted = true; },
      error: error => { this.submitting = false; this.error = error.error?.message || 'Unable to submit feedback'; }
    });
  }
}
