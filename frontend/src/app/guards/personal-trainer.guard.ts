import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from '../services/auth';

export const personalTrainerGuard: CanActivateFn = (_route, state) => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const sessionId = localStorage.getItem('ssfm_session_reference');
  if (!sessionId) {
    return router.createUrlTree(['/login'], { queryParams: { reason: 'required' } });
  }

  return authService.getProfile().pipe(
    map(profile => {
      if (!profile?.success || !profile?.session?.id) {
        return router.createUrlTree(['/login'], { queryParams: { reason: 'required' } });
      }
      return profile.business?.businessType === 'Personal Trainer'
        ? true
        : router.createUrlTree(['/dashboard'], { queryParams: { returnUrl: state.url } });
    }),
    catchError(() => of(router.createUrlTree(['/login'], { queryParams: { reason: 'required' } })))
  );
};
