import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  OnInit
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Observable, finalize } from 'rxjs';
import {
  RecycleBinDeleteResponse,
  RecycleBinRecord,
  RecycleBinService
} from '../../services/recycle-bin';

@Component({
  selector: 'app-recycle-bin',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './recycle-bin.html',
  styleUrl: './recycle-bin.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RecycleBin implements OnInit {
  records: RecycleBinRecord[] = [];
  loading = false;
  deleting = false;
  busyId = '';
  errorMessage = '';
  successMessage = '';
  page = 1;
  total = 0;
  permanentDeleteCount = 0;
  readonly pageSize = 20;
  search = '';
  type = '';
  dateFrom = '';
  dateTo = '';
  selectedIds = new Set<string>();
  deleteMode: 'single' | 'selected' | 'all' | null = null;
  pendingIds: string[] = [];
  deleteReason = '';
  deleteConfirmation = '';

  readonly recordTypes = [
    { value: 'Member', label: 'Members' },
    { value: 'Expense', label: 'Expenses' },
    { value: 'Enquiry', label: 'Enquiries' },
    { value: 'MembershipPlan', label: 'Membership plans' },
    { value: 'TrainerStaff', label: 'Trainers & staff' },
    { value: 'TrainerSession', label: 'Training sessions' },
    { value: 'TrainerSessionSchedule', label: 'Session schedules' },
    { value: 'PersonalNote', label: 'Personal notes' },
    { value: 'Feedback', label: 'Feedback' }
  ];

  constructor(
    private readonly service: RecycleBinService,
    private readonly changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.loadRecords();
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.total / this.pageSize));
  }

  get selectedCount(): number {
    return this.selectedIds.size;
  }

  get deleteTitle(): string {
    if (this.deleteMode === 'single') return 'Permanently delete this record?';
    if (this.deleteMode === 'selected') return `Permanently delete ${this.pendingIds.length} selected record(s)?`;
    return 'Empty the Recycle Bin?';
  }

  loadRecords(): void {
    this.loading = true;
    this.errorMessage = '';
    this.service.getRecords(this.page, {
      ...(this.search.trim() ? { search: this.search.trim() } : {}),
      ...(this.type ? { type: this.type } : {}),
      ...(this.dateFrom ? { from: this.dateFrom } : {}),
      ...(this.dateTo ? { to: this.dateTo } : {})
    }).pipe(finalize(() => {
      this.loading = false;
      this.changeDetector.markForCheck();
    })).subscribe({
      next: response => {
        this.records = response.records;
        this.total = response.total;
        this.permanentDeleteCount = response.permanentDeleteCount;
        this.page = response.page;
      },
      error: error => {
        console.error('Recycle Bin loading error:', error);
        this.errorMessage = error.error?.message || 'Unable to load the Recycle Bin.';
      }
    });
  }

  applyFilters(): void {
    this.page = 1;
    this.selectedIds.clear();
    this.successMessage = '';
    this.loadRecords();
  }

  goToPage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.page) return;
    this.page = page;
    this.selectedIds.clear();
    this.loadRecords();
  }

  onSelection(id: string, event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.checked) {
      if (this.selectedIds.size >= 100) {
        this.errorMessage = 'Select no more than 100 records per permanent-delete request.';
        target.checked = false;
        return;
      }
      this.selectedIds.add(id);
    } else {
      this.selectedIds.delete(id);
    }
    this.errorMessage = '';
  }

  toggleVisible(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const eligible = this.records.filter(record => record.permanentDeleteAllowed);
    const newSelections = eligible.filter(record => !this.selectedIds.has(record._id)).length;
    if (target.checked && this.selectedIds.size + newSelections > 100) {
      this.errorMessage = 'Select no more than 100 records per permanent-delete request.';
      target.checked = false;
      return;
    }
    for (const record of eligible) {
      if (target.checked) this.selectedIds.add(record._id);
      else this.selectedIds.delete(record._id);
    }
    this.errorMessage = '';
  }

  restore(record: RecycleBinRecord): void {
    if (record.restoreMode === 'none' || this.busyId || this.deleting) return;
    this.busyId = record._id;
    this.errorMessage = '';
    this.successMessage = '';
    this.service.restoreRecord(record._id).pipe(finalize(() => {
      this.busyId = '';
      this.changeDetector.markForCheck();
    })).subscribe({
      next: response => {
        this.successMessage = response.message;
        this.selectedIds.delete(record._id);
        this.loadRecords();
      },
      error: error => {
        console.error('Recycle Bin restore error:', error);
        this.errorMessage = error.error?.message || 'Unable to restore this record.';
      }
    });
  }

  requestDelete(mode: 'single' | 'selected' | 'all', id?: string): void {
    if (this.deleting) return;
    this.pendingIds = mode === 'single' && id
      ? [id]
      : mode === 'selected'
        ? [...this.selectedIds]
        : [];
    if (mode === 'single' && !id) return;
    if (mode === 'selected' && !this.pendingIds.length) return;
    if (mode === 'all' && this.permanentDeleteCount === 0) return;
    this.deleteMode = mode;
    this.deleteReason = '';
    this.deleteConfirmation = '';
  }

  closeDeleteConfirmation(): void {
    if (this.deleting) return;
    this.deleteMode = null;
    this.pendingIds = [];
  }

  confirmDelete(): void {
    if (!this.deleteMode || this.deleting
        || this.deleteConfirmation !== 'DELETE'
        || this.deleteReason.trim().length < 8) return;
    const reason = this.deleteReason.trim();
    let request: Observable<RecycleBinDeleteResponse>;
    if (this.deleteMode === 'single') {
      request = this.service.permanentlyDeleteRecord(this.pendingIds[0], reason, 'DELETE');
    } else if (this.deleteMode === 'selected') {
      request = this.service.permanentlyDeleteRecords(this.pendingIds, reason, 'DELETE');
    } else {
      request = this.service.empty(reason, 'DELETE');
    }
    this.deleting = true;
    this.errorMessage = '';
    this.successMessage = '';
    request.pipe(finalize(() => {
      this.deleting = false;
      this.changeDetector.markForCheck();
    })).subscribe({
      next: response => this.finishDelete(response),
      error: error => {
        console.error('Permanent Recycle Bin deletion error:', error);
        this.errorMessage = error.error?.message || 'Unable to permanently delete the selected records.';
      }
    });
  }

  typeLabel(modelName: string): string {
    return this.recordTypes.find(type => type.value === modelName)?.label || modelName;
  }

  formatNumber(value: number): string {
    return new Intl.NumberFormat().format(value);
  }

  formatTimestamp(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? 'Not available'
      : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  private finishDelete(response: RecycleBinDeleteResponse): void {
    const retained = response.retainedCount || 0;
    const failureMessage = response.results.find(result => !result.success)?.message;
    this.successMessage = `${response.deletedCount} record${response.deletedCount === 1 ? '' : 's'} permanently deleted.`
      + (retained ? ` ${retained} protected record${retained === 1 ? ' was' : 's were'} retained.` : '');
    this.selectedIds.clear();
    this.pendingIds = [];
    this.deleteMode = null;
    this.deleteReason = '';
    this.deleteConfirmation = '';
    this.loadRecords();
    if (failureMessage) this.errorMessage = `Some records were retained: ${failureMessage}`;
  }
}
