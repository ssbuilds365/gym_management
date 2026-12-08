import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersonalTrainerService } from '../../services/personal-trainer';

@Component({
  selector: 'app-personal-trainer-notes',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-notes.html',
  styleUrl: './personal-trainer-notes.scss'
})
export class PersonalTrainerNotes implements OnInit, OnDestroy {
  notes: any[] = [];
  search = '';
  page = 1;
  limit = 20;
  totalPages = 1;
  loading = false;
  editingId = '';
  form = { title: '', content: '' };
  showForm = false;
  error = '';
  private searchTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly service: PersonalTrainerService,
    private readonly changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.clearSearchTimer(); }

  onSearchChange(): void {
    this.clearSearchTimer();
    this.searchTimer = setTimeout(() => {
      this.page = 1;
      this.load();
    }, 250);
  }

  load(): void {
    this.loading = true;
    this.error = '';
    this.changeDetector.markForCheck();
    this.service.listNotes(this.search, this.page, this.limit).subscribe({
      next: response => {
        this.notes = response?.notes || [];
        this.totalPages = response?.pagination?.totalPages || 1;
        this.loading = false;
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.error = error.error?.message || 'Unable to load notes';
        this.loading = false;
        this.changeDetector.markForCheck();
      }
    });
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.page) return;
    this.page = page;
    this.load();
  }

  trackNote(_: number, note: any): string {
    return String(note._id);
  }

  private clearSearchTimer(): void {
    if (!this.searchTimer) return;
    clearTimeout(this.searchTimer);
    this.searchTimer = undefined;
  }

  save(): void {
    const request = this.editingId
      ? this.service.updateNote(this.editingId, this.form)
      : this.service.createNote(this.form);
    request.subscribe({
      next: () => { this.cancel(); this.load(); },
      error: error => this.error = error.error?.message || 'Unable to save note'
    });
  }

  edit(note: any): void {
    this.editingId = note._id;
    this.form = { title: note.title, content: note.content };
    this.showForm = true;
  }

  delete(note: any): void {
    if (!window.confirm('Delete this note permanently?')) return;
    this.service.deleteNote(note._id).subscribe({
      next: () => this.load(),
      error: error => this.error = error.error?.message || 'Unable to delete note'
    });
  }

  cancel(): void {
    this.editingId = '';
    this.form = { title: '', content: '' };
    this.showForm = false;
  }
}
