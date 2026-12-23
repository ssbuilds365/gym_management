import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { PersonalTrainerService } from '../../services/personal-trainer';
import { PersonalTrainerNotes } from './personal-trainer-notes';

describe('PersonalTrainerNotes', () => {
  const note = {
    _id: 'note-1',
    title: 'Training plan',
    content: 'First paragraph.\n\n1. First item\n2. Second item\n\n- Last item',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z'
  };
  let fixture: ComponentFixture<PersonalTrainerNotes>;
  let service: {
    listNotes: ReturnType<typeof vi.fn>;
    createNote: ReturnType<typeof vi.fn>;
    updateNote: ReturnType<typeof vi.fn>;
    deleteNote: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    service = {
      listNotes: vi.fn(() => of({ notes: [note], pagination: { totalPages: 1 } })),
      createNote: vi.fn(() => of({ success: true })),
      updateNote: vi.fn(() => of({ note })),
      deleteNote: vi.fn(() => of({ success: true }))
    };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(window.history, 'back').mockImplementation(() => undefined);
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);

    await TestBed.configureTestingModule({
      imports: [PersonalTrainerNotes],
      providers: [{ provide: PersonalTrainerService, useValue: service }]
    }).compileComponents();

    fixture = TestBed.createComponent(PersonalTrainerNotes);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    window.history.replaceState({}, '', window.location.href);
    vi.restoreAllMocks();
  });

  it('opens the complete note content and timestamps from its card', () => {
    fixture.nativeElement.querySelector('.notes-grid article').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.note-detail h2')?.textContent).toContain(note.title);
    expect(fixture.nativeElement.querySelector('.note-content')?.textContent).toBe(note.content);
    expect(fixture.nativeElement.textContent).toContain('Last updated');
    expect(service.listNotes).toHaveBeenCalledTimes(1);
  });

  it('saves edits into the same detail view with the server timestamp and full content', () => {
    const updatedNote = {
      ...note,
      title: 'Updated plan',
      content: 'Paragraph one.\n\n• Updated list item',
      updatedAt: '2026-12-23T10:00:00.000Z'
    };
    service.updateNote.mockReturnValue(of({ success: true, note: updatedNote }));

    fixture.componentInstance.openNote(note);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.note-detail-header .note-actions button').click();
    fixture.detectChanges();
    fixture.componentInstance.detailForm = {
      title: updatedNote.title,
      content: updatedNote.content
    };
    fixture.componentInstance.saveDetail();
    fixture.detectChanges();

    expect(service.updateNote).toHaveBeenCalledWith(note._id, {
      title: updatedNote.title,
      content: updatedNote.content
    });
    expect(fixture.componentInstance.selectedNote).toEqual(updatedNote);
    expect(fixture.componentInstance.editingDetail).toBe(false);
    expect(fixture.componentInstance.notes[0]).toEqual(updatedNote);
    expect(fixture.nativeElement.querySelector('.note-detail h2')?.textContent).toContain(updatedNote.title);
    expect(fixture.nativeElement.querySelector('.note-content')?.textContent).toBe(updatedNote.content);
    expect(fixture.componentInstance.success).toBe('Note saved successfully.');
  });

  it('prevents duplicate saves while retaining changes after an API failure', () => {
    const saveRequest = new Subject<{ note: typeof note }>();
    service.updateNote.mockReturnValue(saveRequest);
    fixture.componentInstance.openNote(note);
    fixture.componentInstance.startDetailEdit();
    fixture.componentInstance.detailForm = { title: 'Edited', content: 'Unsaved\ncontent' };

    fixture.componentInstance.saveDetail();
    fixture.componentInstance.saveDetail();

    expect(service.updateNote).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.saving).toBe(true);
    saveRequest.error({ error: { message: 'Save failed' } });

    expect(fixture.componentInstance.saving).toBe(false);
    expect(fixture.componentInstance.editingDetail).toBe(true);
    expect(fixture.componentInstance.detailForm).toEqual({ title: 'Edited', content: 'Unsaved\ncontent' });
    expect(fixture.componentInstance.error).toBe('Save failed');
  });

  it('confirms before discarding detail edits and never calls the update API on cancel', () => {
    const confirm = vi.mocked(window.confirm);
    fixture.componentInstance.openNote(note);
    fixture.componentInstance.startDetailEdit();
    fixture.componentInstance.detailForm.content = 'Unsaved content';

    confirm.mockReturnValueOnce(false);
    fixture.componentInstance.cancelDetailEdit();
    expect(fixture.componentInstance.editingDetail).toBe(true);

    confirm.mockReturnValueOnce(true);
    fixture.componentInstance.cancelDetailEdit();
    expect(fixture.componentInstance.editingDetail).toBe(false);
    expect(fixture.componentInstance.detailForm.content).toBe(note.content);
    expect(service.updateNote).not.toHaveBeenCalled();
  });

  it('handles browser back and detail deletion without an extra open-list request', () => {
    fixture.componentInstance.openNote(note);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    expect(fixture.componentInstance.selectedNote).toBeNull();
    expect(service.listNotes).toHaveBeenCalledTimes(1);

    fixture.componentInstance.openNote(note);
    fixture.componentInstance.deleteSelectedNote();

    expect(service.deleteNote).toHaveBeenCalledWith(note._id);
    expect(fixture.componentInstance.selectedNote).toBeNull();
    expect(service.listNotes).toHaveBeenCalledTimes(2);
  });

  it('does not consume multiple history entries on repeated Back clicks', () => {
    fixture.componentInstance.openNote(note);
    fixture.componentInstance.backToList();
    fixture.componentInstance.backToList();

    expect(window.history.back).toHaveBeenCalledOnce();
  });

  it('keeps listing Edit and Delete actions separate from opening a card', () => {
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.note-actions button').click();
    fixture.detectChanges();

    expect(fixture.componentInstance.selectedNote).toBeNull();
    expect(fixture.componentInstance.showForm).toBe(true);
    expect(fixture.componentInstance.editingId).toBe(note._id);
  });

  it('deletes from the listing without opening the selected note', () => {
    fixture.nativeElement.querySelector('.note-actions .delete-button').click();
    fixture.detectChanges();

    expect(service.deleteNote).toHaveBeenCalledWith(note._id);
    expect(fixture.componentInstance.selectedNote).toBeNull();
    expect(service.listNotes).toHaveBeenCalledTimes(2);
  });

  it('returns to the previous page when deleting its last note', () => {
    service.listNotes.mockClear();
    service.listNotes.mockReturnValue(of({ notes: [], pagination: { totalPages: 1 } }));
    fixture.componentInstance.page = 2;
    fixture.componentInstance.notes = [note];
    fixture.componentInstance.openNote(note);
    fixture.componentInstance.deleteSelectedNote();

    expect(fixture.componentInstance.page).toBe(1);
    expect(service.listNotes).toHaveBeenCalledWith('', 1, 20);
  });

  it('retains listing edit input when its save request fails', () => {
    service.updateNote.mockReturnValue(throwError(() => ({ error: { message: 'Unavailable' } })));
    fixture.componentInstance.edit(note);
    fixture.componentInstance.form = { title: 'Changed title', content: 'Changed body' };
    fixture.componentInstance.save();

    expect(fixture.componentInstance.showForm).toBe(true);
    expect(fixture.componentInstance.form).toEqual({ title: 'Changed title', content: 'Changed body' });
    expect(fixture.componentInstance.error).toBe('Unavailable');
  });
});
