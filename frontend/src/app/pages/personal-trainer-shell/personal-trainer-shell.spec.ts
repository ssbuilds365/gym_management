import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { trainerPreloadProgress$, ownerPreloadProgress$ } from '../../services/feature-preloader';
import { PersonalTrainerReminders } from '../../services/personal-trainer-reminders';
import { PersonalTrainerShell } from './personal-trainer-shell';

describe('PersonalTrainerShell', () => {
  it('preloads every Personal Trainer module without queuing Gym Owner modules', async () => {
    let ownerFeaturesBefore: string[] = [];
    ownerPreloadProgress$.subscribe(state => ownerFeaturesBefore = state.completedFeatures).unsubscribe();
    const reminders = {
      snapshot$: of({ reminders: [], error: '', timeZone: 'Asia/Kolkata' }),
      startPolling: vi.fn(),
      stopPolling: vi.fn()
    };
    await TestBed.configureTestingModule({
      imports: [PersonalTrainerShell],
      providers: [
        provideRouter([]),
        { provide: PersonalTrainerReminders, useValue: reminders }
      ]
    }).compileComponents();

    const fixture = TestBed.createComponent(PersonalTrainerShell);
    fixture.detectChanges();
    expect(reminders.startPolling).toHaveBeenCalledOnce();

    const expectedModules = [
      'trainer:dashboard',
      'trainer:members',
      'trainer:attendance',
      'trainer:payments',
      'trainer:pending-payments',
      'trainer:expenses',
      'trainer:enquiries',
      'trainer:sessions',
      'trainer:expiring-plans',
      'trainer:feedback',
      'trainer:notes',
      'trainer:reports',
      'trainer:settings'
    ];
    await vi.waitFor(() => {
      let loaded: string[] = [];
      trainerPreloadProgress$.subscribe(state => loaded = state.completedFeatures).unsubscribe();
      expect(loaded).toEqual(expect.arrayContaining(expectedModules));
    }, { timeout: 15000 });

    let ownerFeaturesAfter: string[] = [];
    ownerPreloadProgress$.subscribe(state => ownerFeaturesAfter = state.completedFeatures).unsubscribe();
    expect(ownerFeaturesAfter).toEqual(ownerFeaturesBefore);
    fixture.destroy();
  });
});
