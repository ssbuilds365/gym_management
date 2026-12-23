import { Router, Routes, provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { routes } from './app.routes';

describe('application routes', () => {
  it('accepts every route and preserves shell-owned dashboard routes', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const router = TestBed.inject(Router);

    expect(() => router.resetConfig(routes)).not.toThrow();
    expect(routes.find(route => route.path === 'trainer')?.children
      ?.find(route => route.path === 'dashboard')?.children).toEqual([]);
    expect(routes.find(route => route.path === 'dashboard')?.children).toEqual([]);
    expect(routes.find(route => route.path === 'notes')?.children).toEqual([]);
  });
});
