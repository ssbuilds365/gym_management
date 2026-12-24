import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PrivateAmount } from './private-amount';

describe('PrivateAmount', () => {
  let fixture: ComponentFixture<PrivateAmount>;
  let component: PrivateAmount;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PrivateAmount]
    }).compileComponents();
    fixture = TestBed.createComponent(PrivateAmount);
    component = fixture.componentInstance;
    component.value = '₹12,345.50';
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('masks amounts initially and toggles only the selected instance', () => {
    const secondFixture = TestBed.createComponent(PrivateAmount);
    secondFixture.componentInstance.value = '₹987.00';
    secondFixture.detectChanges();

    const firstValue = fixture.nativeElement.querySelector('.privacy-amount-value') as HTMLElement;
    const secondValue = secondFixture.nativeElement.querySelector('.privacy-amount-value') as HTMLElement;
    const showButton = fixture.nativeElement.querySelector('.privacy-amount-toggle') as HTMLButtonElement;

    expect(firstValue.textContent?.trim()).toBe('₹ ••••••');
    expect(secondValue.textContent?.trim()).toBe('₹ ••••••');
    expect(showButton.getAttribute('aria-label')).toBe('Show financial amount');

    showButton.click();
    fixture.detectChanges();
    secondFixture.detectChanges();

    expect(firstValue.textContent?.trim()).toBe('₹12,345.50');
    expect(secondValue.textContent?.trim()).toBe('₹ ••••••');
    expect(showButton.getAttribute('aria-pressed')).toBe('true');

    showButton.click();
    fixture.detectChanges();
    expect(firstValue.textContent?.trim()).toBe('₹ ••••••');
    expect(component.value).toBe('₹12,345.50');
    secondFixture.destroy();
  });

  it('stops the privacy control click from activating its containing dashboard card', () => {
    let parentClickCount = 0;
    fixture.nativeElement.addEventListener('click', () => parentClickCount++);

    (fixture.nativeElement.querySelector('.privacy-amount-toggle') as HTMLButtonElement).click();

    expect(parentClickCount).toBe(0);
  });
});
