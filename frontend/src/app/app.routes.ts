
import { Routes } from '@angular/router';

export const routes: Routes = [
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
    path: 'feedback/:token',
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
