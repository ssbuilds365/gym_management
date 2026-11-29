import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersonalTrainerService } from '../../services/personal-trainer';

@Component({
  selector: 'app-personal-trainer-expiring-plans',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-expiring-plans.html',
  styleUrl: './personal-trainer-expiring-plans.scss'
})
export class PersonalTrainerExpiringPlans implements OnInit {
  plans: any[] = [];
  search = '';
  loading = false;
  error = '';

  constructor(private service: PersonalTrainerService) {}

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading = true;
    this.service.getDashboardExpiringPlans().subscribe({
      next: response => { this.loading = false; this.plans = response.expiringPlans || []; },
      error: error => { this.loading = false; this.error = error.error?.message || 'Unable to load expiring plans'; }
    });
  }

  get filteredPlans(): any[] {
    const query = this.search.trim().toLowerCase();
    return !query ? this.plans : this.plans.filter(plan =>
      [plan.member?.fullName, plan.member?.phone, plan.member?.memberId, plan.packageName]
        .some(value => String(value || '').toLowerCase().includes(query))
    );
  }
}
