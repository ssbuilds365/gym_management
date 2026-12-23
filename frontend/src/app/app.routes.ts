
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
      { path: 'dashboard', children: [] },
      { path: 'members', children: [] },
      { path: 'attendance', children: [] },
      { path: 'payments', children: [] },
      { path: 'expenses', children: [] },
      { path: 'enquiries', children: [] },
      { path: 'sessions', children: [] },
      { path: 'expiring-plans', children: [] },
      { path: 'pending-payments', children: [] },
      { path: 'feedback', children: [] },
      { path: 'notes', children: [] },
      { path: 'reports', children: [] },
      { path: 'settings', children: [] },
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
  { path: 'notes', pathMatch: 'full', children: [] },
  { path: 'trainers', pathMatch: 'full', children: [] },
  { path: 'staff', pathMatch: 'full', children: [] },
  { path: 'reports', pathMatch: 'full', children: [] },
  { path: 'settings', pathMatch: 'full', children: [] },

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
