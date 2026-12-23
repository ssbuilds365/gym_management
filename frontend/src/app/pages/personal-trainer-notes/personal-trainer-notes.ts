import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { PersonalTrainerService } from '../../services/personal-trainer';

interface PersonalNote {
  _id: string;
  title: string;
  content: string;
  createdAt: string | Date;
  updatedAt: string | Date;
}

interface NoteForm {
  title: string;
  content: string;
}

@Component({
  selector: 'app-personal-trainer-notes',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  templateUrl: './personal-trainer-notes.html',
  styleUrl: './personal-trainer-notes.scss'
})
export class PersonalTrainerNotes implements OnInit, OnDestroy {
  notes: PersonalNote[] = [];
  search = '';
  page = 1;
  limit = 20;
  totalPages = 1;
  loading = false;
  editingId = '';
  form: NoteForm = { title: '', content: '' };
  detailForm: NoteForm = { title: '', content: '' };
  showForm = false;
  editingDetail = false;
  selectedNote: PersonalNote | null = null;
  saving = false;
  deleting = false;
  error = '';
  success = '';

  private searchTimer?: ReturnType<typeof setTimeout>;
  private listRequest?: Subscription;
  private readonly mutationRequests = new Subscription();
  private listSequence = 0;
  private listFormOriginal: NoteForm = { title: '', content: '' };
  private detailHistoryKey = '';
  private detailBackPending = false;
  private listScrollY = 0;

  private readonly onPopState = (): void => {
    if (!this.selectedNote) return;
    if (this.saving || this.deleting) {
      this.detailBackPending = false;
      this.restoreDetailHistory();
      return;
    }
    if (this.editingDetail && this.isDetailDirty && !window.confirm('Discard your unsaved changes?')) {
      this.detailBackPending = false;
      this.restoreDetailHistory();
      return;
    }
    this.leaveDetail();
  };

  constructor(
    private readonly service: PersonalTrainerService,
    private readonly changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    window.addEventListener('popstate', this.onPopState);
    this.load();
  }

  ngOnDestroy(): void {
    window.removeEventListener('popstate', this.onPopState);
    this.clearSearchTimer();
    this.listRequest?.unsubscribe();
    this.mutationRequests.unsubscribe();
  }

  get isListFormDirty(): boolean {
    return this.form.title !== this.listFormOriginal.title ||
      this.form.content !== this.listFormOriginal.content;
  }

  get isDetailDirty(): boolean {
    return this.detailForm.title !== (this.selectedNote?.title || '') ||
      this.detailForm.content !== (this.selectedNote?.content || '');
  }

  onSearchChange(): void {
    this.clearSearchTimer();
    this.searchTimer = setTimeout(() => {
      this.page = 1;
      this.load();
    }, 250);
  }

  load(): void {
    const sequence = ++this.listSequence;
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.error = '';
    this.changeDetector.markForCheck();
    this.listRequest = this.service.listNotes(this.search, this.page, this.limit).subscribe({
      next: response => {
        if (sequence !== this.listSequence) return;
        this.notes = response?.notes || [];
        this.totalPages = response?.pagination?.totalPages || 1;
        this.loading = false;
        this.changeDetector.markForCheck();
      },
      error: error => {
        if (sequence !== this.listSequence) return;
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

  trackNote(_: number, note: PersonalNote): string {
    return String(note._id);
  }

  startCreate(): void {
    if (this.showForm) {
      this.cancel();
      if (this.showForm) return;
    }
    this.editingId = '';
    this.form = { title: '', content: '' };
    this.listFormOriginal = { ...this.form };
    this.showForm = true;
    this.error = '';
    this.success = '';
  }

  edit(note: PersonalNote, event?: Event): void {
    event?.stopPropagation();
    if (this.showForm) {
      this.cancel();
      if (this.showForm) return;
    }
    this.editingId = note._id;
    this.form = { title: note.title, content: note.content };
    this.listFormOriginal = { ...this.form };
    this.showForm = true;
    this.error = '';
    this.success = '';
  }

  save(): void {
    if (this.saving) return;
    const title = this.form.title.trim();
    if (!title || !this.form.content.trim()) {
      this.error = 'Enter a title and note content before saving.';
      return;
    }

    const editingId = this.editingId;
    const payload = { title, content: this.form.content };
    const request = editingId
      ? this.service.updateNote(editingId, payload)
      : this.service.createNote(payload);
    this.saving = true;
    this.error = '';
    this.success = '';
    this.changeDetector.markForCheck();
    this.mutationRequests.add(request.subscribe({
      next: () => {
        this.saving = false;
        this.success = editingId ? 'Note updated successfully.' : 'Note created successfully.';
        this.resetListForm();
        this.load();
      },
      error: error => {
        this.saving = false;
        this.error = error.error?.message || 'Unable to save note';
        this.changeDetector.markForCheck();
      }
    }));
  }

  cancel(): void {
    if (this.saving) return;
    if (this.isListFormDirty && !window.confirm('Discard your unsaved changes?')) return;
    this.resetListForm();
  }

  openNote(note: PersonalNote, editImmediately = false): void {
    if (this.showForm) {
      this.cancel();
      if (this.showForm) return;
    }
    this.listScrollY = window.scrollY;
    this.selectedNote = note;
    this.detailForm = { title: note.title, content: note.content };
    this.editingDetail = editImmediately;
    this.detailHistoryKey = `personal-note-${note._id}-${Date.now()}-${this.listSequence}`;
    this.detailBackPending = false;
    window.history.pushState(
      { ...(window.history.state || {}), personalNoteDetailKey: this.detailHistoryKey },
      '',
      window.location.href
    );
    this.error = '';
    this.success = '';
    this.changeDetector.markForCheck();
  }

  startDetailEdit(): void {
    if (!this.selectedNote || this.saving || this.deleting || this.detailBackPending) return;
    this.detailForm = {
      title: this.selectedNote.title,
      content: this.selectedNote.content
    };
    this.editingDetail = true;
    this.error = '';
    this.success = '';
  }

  cancelDetailEdit(): void {
    if (this.saving) return;
    if (this.isDetailDirty && !window.confirm('Discard your unsaved changes?')) return;
    this.detailForm = {
      title: this.selectedNote?.title || '',
      content: this.selectedNote?.content || ''
    };
    this.editingDetail = false;
    this.error = '';
  }

  saveDetail(): void {
    const note = this.selectedNote;
    if (!note || this.saving || this.deleting) return;
    const title = this.detailForm.title.trim();
    if (!title || !this.detailForm.content.trim()) {
      this.error = 'Enter a title and note content before saving.';
      return;
    }

    this.saving = true;
    this.error = '';
    this.success = '';
    this.changeDetector.markForCheck();
    this.mutationRequests.add(this.service.updateNote(note._id, {
      title,
      content: this.detailForm.content
    }).subscribe({
      next: response => {
        this.saving = false;
        if (!response?.note) {
          this.error = 'The note was saved, but the updated note could not be loaded. Refresh the Notes list to verify it.';
          this.changeDetector.markForCheck();
          return;
        }
        this.selectedNote = response.note;
        this.notes = this.notes.map(item =>
          item._id === note._id ? response.note : item
        );
        this.detailForm = {
          title: response.note.title,
          content: response.note.content
        };
        this.editingDetail = false;
        this.success = 'Note saved successfully.';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.saving = false;
        this.error = error.error?.message || 'Unable to save note';
        this.changeDetector.markForCheck();
      }
    }));
  }

  backToList(): void {
    if (!this.selectedNote || this.saving || this.deleting || this.detailBackPending) return;
    if (this.editingDetail && this.isDetailDirty) {
      if (!window.confirm('Discard your unsaved changes?')) return;
      this.editingDetail = false;
    }
    if (this.currentHistoryEntryIsDetail()) {
      this.detailBackPending = true;
      window.history.back();
      return;
    }
    this.leaveDetail();
  }

  delete(note: PersonalNote, event?: Event): void {
    event?.stopPropagation();
    if (this.deleting || !window.confirm('Delete this note permanently?')) return;
    this.deleting = true;
    this.error = '';
    this.mutationRequests.add(this.service.deleteNote(note._id).subscribe({
      next: () => {
        this.deleting = false;
        this.moveToPreviousPageIfDeletingLastNote(note);
        this.success = 'Note moved to the Recycle Bin.';
        this.load();
      },
      error: error => {
        this.deleting = false;
        this.error = error.error?.message || 'Unable to delete note';
        this.changeDetector.markForCheck();
      }
    }));
  }

  deleteSelectedNote(): void {
    const note = this.selectedNote;
    if (!note || this.deleting || this.saving || !window.confirm('Delete this note permanently?')) return;
    this.deleting = true;
    this.error = '';
    this.mutationRequests.add(this.service.deleteNote(note._id).subscribe({
      next: () => {
        this.deleting = false;
        const hasDetailHistory = this.currentHistoryEntryIsDetail();
        this.moveToPreviousPageIfDeletingLastNote(note);
        this.leaveDetail();
        if (hasDetailHistory) window.history.back();
        this.success = 'Note moved to the Recycle Bin.';
        this.load();
      },
      error: error => {
        this.deleting = false;
        this.error = error.error?.message || 'Unable to delete note';
        this.changeDetector.markForCheck();
      }
    }));
  }

  private currentHistoryEntryIsDetail(): boolean {
    return Boolean(
      this.detailHistoryKey &&
      window.history.state?.personalNoteDetailKey === this.detailHistoryKey
    );
  }

  private moveToPreviousPageIfDeletingLastNote(note: PersonalNote): void {
    if (this.page > 1 && this.notes.length === 1 && this.notes[0]._id === note._id) {
      this.page -= 1;
    }
  }

  private restoreDetailHistory(): void {
    if (!this.detailHistoryKey) return;
    window.history.pushState(
      { ...(window.history.state || {}), personalNoteDetailKey: this.detailHistoryKey },
      '',
      window.location.href
    );
  }

  private leaveDetail(): void {
    this.selectedNote = null;
    this.editingDetail = false;
    this.detailHistoryKey = '';
    this.detailBackPending = false;
    this.detailForm = { title: '', content: '' };
    this.error = '';
    this.changeDetector.markForCheck();
    window.requestAnimationFrame(() => {
      if (window.scrollY !== this.listScrollY) window.scrollTo(0, this.listScrollY);
    });
  }

  private resetListForm(): void {
    this.editingId = '';
    this.form = { title: '', content: '' };
    this.listFormOriginal = { ...this.form };
    this.showForm = false;
    this.changeDetector.markForCheck();
  }

  private clearSearchTimer(): void {
    if (!this.searchTimer) return;
    clearTimeout(this.searchTimer);
    this.searchTimer = undefined;
  }
}
