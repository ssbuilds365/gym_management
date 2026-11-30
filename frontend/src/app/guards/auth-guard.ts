import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

export const authGuard: CanActivateFn = (route, state) => {
  const router = inject(Router);
  if (typeof localStorage !== 'undefined' && localStorage.getItem('ssfm_session_reference')) {
    return true;
  }
  return router.createUrlTree(['/login'], {
    queryParams: { reason: 'required', returnUrl: state.url }
  });
};
