import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-private-amount',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule],
  template: `
    <span class="privacy-amount" [class.compact]="compact">
      <span class="privacy-amount-value" [attr.title]="visible ? (titleValue || value) : null">
        {{ visible ? value : mask }}
      </span>
      <button
        type="button"
        class="privacy-amount-toggle"
        [attr.aria-label]="visible ? 'Hide financial amount' : 'Show financial amount'"
        [attr.aria-pressed]="visible"
        [title]="visible ? 'Hide financial amount' : 'Show financial amount'"
        (click)="toggle($event)"
        (keydown)="$event.stopPropagation()">
        <svg *ngIf="visible" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path>
          <circle cx="12" cy="12" r="3"></circle>
        </svg>
        <svg *ngIf="!visible" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m3 3 18 18"></path>
          <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"></path>
          <path d="M9.9 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a14.8 14.8 0 0 1-3.1 3.9"></path>
          <path d="M6.6 6.6C3.6 8.5 2 12 2 12s3.5 7 10 7a10.7 10.7 0 0 0 4.1-.8"></path>
        </svg>
      </button>
    </span>
  `,
  styles: [`
    :host {
      display: inline-flex;
      max-width: 100%;
      vertical-align: middle;
    }

    .privacy-amount {
      display: inline-flex;
      min-width: 0;
      max-width: 100%;
      align-items: center;
      gap: 3px;
      vertical-align: middle;
    }

    .privacy-amount-value {
      min-width: 0;
      overflow-wrap: anywhere;
      white-space: normal;
    }

    .privacy-amount-toggle {
      display: grid;
      width: 24px;
      height: 24px;
      flex: 0 0 24px;
      place-items: center;
      padding: 3px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: #858895;
      cursor: pointer;
    }

    .privacy-amount-toggle:hover,
    .privacy-amount-toggle:focus-visible {
      background: #fff0ef;
      color: #c92533;
      outline: none;
    }

    .privacy-amount-toggle:focus-visible {
      box-shadow: 0 0 0 2px #fca5a5;
    }

    .privacy-amount-toggle svg {
      width: 16px;
      height: 16px;
      fill: none;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-width: 1.7;
    }

    .compact .privacy-amount-toggle {
      width: 24px;
      height: 24px;
      flex-basis: 24px;
      padding: 2px;
    }

    .compact .privacy-amount-toggle svg {
      width: 13px;
      height: 13px;
    }
  `]
})
export class PrivateAmount {
  @Input() value = '';
  @Input() mask = '₹ ••••••';
  @Input() titleValue = '';
  @Input() compact = false;

  visible = false;

  toggle(event: Event): void {
    event.stopPropagation();
    this.visible = !this.visible;
  }
}
