
import { Routes } from '@angular/router';
import { personalTrainerGuard } from './guards/personal-trainer.guard';
export const routes: Routes = [
  {
    path: 'trainer',
    canActivate: [personalTrainerGuard],
    loadComponent: () => import('./pages/personal-trainer-shell/personal-trainer-shell')
      .then(module => module.PersonalTrainerShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        loadComponent: () => import('./pages/personal-trainer-dashboard/personal-trainer-dashboard')
          .then(module => module.PersonalTrainerDashboard),
        data: { trainerName: 'Personal Trainer' }
      },
      {
        path: 'members',
        loadComponent: () => import('./pages/members/members').then(module => module.Members),
        data: { active: true, businessType: 'Personal Trainer' }
      },
      {
        path: 'attendance',
        loadComponent: () => import('./pages/attendance/attendance').then(module => module.Attendance),
        data: { active: true }
      },
      {
        path: 'payments',
        loadComponent: () => import('./pages/payments/payments').then(module => module.Payments),
        data: { active: true, businessType: 'Personal Trainer' }
      },
      {
        path: 'expenses',
        loadComponent: () => import('./pages/expenses/expense-tracker').then(module => module.ExpenseTracker)
      },
      {
        path: 'enquiries',
        loadComponent: () => import('./pages/enquiries/enquiries').then(module => module.Enquiries),
        data: { active: true }
      },
      {
        path: 'messages',
        loadComponent: () => import('./pages/global-message/global-message').then(module => module.GlobalMessage),
        data: { active: true }
      },
      {
        path: 'sessions',
        loadComponent: () => import('./pages/personal-trainer-sessions/personal-trainer-sessions')
          .then(module => module.PersonalTrainerSessions)
      },
      {
        path: 'expiring-plans',
        loadComponent: () => import('./pages/personal-trainer-expiring-plans/personal-trainer-expiring-plans')
          .then(module => module.PersonalTrainerExpiringPlans)
      },
      {
        path: 'pending-payments',
        loadComponent: () => import('./pages/personal-trainer-pending-payments/personal-trainer-pending-payments')
          .then(module => module.PersonalTrainerPendingPayments)
      },
      {
        path: 'feedback',
        loadComponent: () => import('./pages/personal-trainer-feedback/personal-trainer-feedback')
          .then(module => module.PersonalTrainerFeedback)
      },
      {
        path: 'notes',
        loadComponent: () => import('./pages/personal-trainer-notes/personal-trainer-notes')
          .then(module => module.PersonalTrainerNotes)
      },
      {
        path: 'reports',
        loadComponent: () => import('./pages/reports/reports').then(module => module.Reports),
        data: { businessType: 'Personal Trainer' }
      },
      {
        path: 'settings',
        loadComponent: () => import('./pages/settings/settings').then(module => module.BusinessSettings)
      },
      {
        path: 'database-storage',
        loadComponent: () => import('./pages/database-storage/database-storage')
          .then(module => module.DatabaseStorage)
      },
      { path: '**', redirectTo: 'dashboard' }
    ]
  },
  {
    path: 'attendance-kiosk',
    pathMatch: 'full',
    loadComponent: () => import('./pages/attendance-kiosk/attendance-kiosk')
      .then(module => module.AttendanceKiosk)
  },

  {
    path: 'attendance-kiosk/:section',
    loadComponent: () => import('./pages/attendance-kiosk/attendance-kiosk')
      .then(module => module.AttendanceKiosk)
  },

  {
    path: 'attendance-kiosk/:section/:subsection',
    loadComponent: () => import('./pages/attendance-kiosk/attendance-kiosk')
      .then(module => module.AttendanceKiosk)
  },

  {
    path: 'register',
    loadComponent: () => import('./pages/auth/register/register').then(module => module.Register)
  },

  {
    path: 'login',
    loadComponent: () => import('./pages/auth/login/login').then(module => module.Login)
  },

  {
    path: 'forgot-password',
    loadComponent: () => import('./pages/auth/forgot-password/forgot-password')
      .then(module => module.ForgotPassword)
  },

  {
    path: 'reset-password',
    loadComponent: () => import('./pages/auth/reset-password/reset-password')
      .then(module => module.ResetPassword)
  },
  {
    path: 'public/trainer-feedback/:token',
    pathMatch: 'full',
    loadComponent: () => import('./pages/public-feedback/public-feedback')
      .then(module => module.PublicFeedback)
  },
  {
    path: 'feedback/:token',
    pathMatch: 'full',
    loadComponent: () => import('./pages/public-feedback/public-feedback')
      .then(module => module.PublicFeedback)
  },
  {
    path: 'public/feedback/:token',
    pathMatch: 'full',
    loadComponent: () => import('./pages/public-feedback/public-feedback')
      .then(module => module.PublicFeedback)
  },

  // Dashboard is rendered inside the App shell
  {
    path: 'dashboard',
    pathMatch: 'full',
    children: []
  },

  // Members is rendered inside the App shell
  {
    path: 'members',
    pathMatch: 'full',
    children: []
  },
  { path: 'memberships', pathMatch: 'full', children: [] },
  { path: 'attendance', pathMatch: 'full', children: [] },
  { path: 'payments', pathMatch: 'full', children: [] },
  { path: 'expenses', pathMatch: 'full', children: [] },
  { path: 'enquiries', pathMatch: 'full', children: [] },
  { path: 'messages', pathMatch: 'full', children: [] },
  { path: 'trainers', pathMatch: 'full', children: [] },
  { path: 'staff', pathMatch: 'full', children: [] },
  { path: 'reports', pathMatch: 'full', children: [] },
  { path: 'settings', pathMatch: 'full', children: [] },
  { path: 'database-storage', pathMatch: 'full', children: [] },

  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'dashboard'
  },

  {
    path: '**',
    redirectTo: 'dashboard'
  }

];
