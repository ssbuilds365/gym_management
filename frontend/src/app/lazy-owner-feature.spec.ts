import { TestBed } from '@angular/core/testing';
import { LazyOwnerFeature } from './lazy-owner-feature';

describe('LazyOwnerFeature', () => {
  it('shows an import failure and retries on demand', async () => {
    await TestBed.configureTestingModule({
      imports: [LazyOwnerFeature]
    }).compileComponents();

    const fixture = TestBed.createComponent(LazyOwnerFeature);
    const loadError = vi.fn();
    fixture.componentInstance.loadError.subscribe(loadError);
    fixture.componentRef.setInput('featureName', 'Unknown feature');
    fixture.componentRef.setInput('active', true);
    fixture.detectChanges();
    await vi.waitFor(() => expect(loadError).toHaveBeenCalledOnce());
    expect(fixture.componentInstance.showLoadError).toBe(true);
    expect(fixture.componentInstance.loadErrorMessage).toContain('Check your connection');
    await fixture.whenStable();
    fixture.detectChanges();
    const fallback = fixture.nativeElement.querySelector('[role="alert"]');
    expect(fallback.hidden).toBe(false);
    expect(fallback.textContent).toContain('Unable to load this section.');

    fallback.querySelector('button').click();
    await vi.waitFor(() => expect(loadError).toHaveBeenCalledTimes(2));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent)
      .toContain('Check your connection and retry.');
    fixture.destroy();
  });
});
