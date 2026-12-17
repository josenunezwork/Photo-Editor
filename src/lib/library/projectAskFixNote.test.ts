import { afterEach, expect, it } from 'vitest';
import {
  clearProjectAskFixNote, projectAskFixHeadKey, projectAskFixNoteFor, projectAskFixNoteRevision, rememberProjectAskFixNote,
  resetProjectAskFixNotes, subscribeProjectAskFixNote,
} from './projectAskFixNote';
import { rememberProjectPhotoSelection } from './projectPhotoSelection';
import type { LibraryDocumentRef } from './types';

const ref = (id: string, tile = `t-${id}`) => ({ id, title: id, width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: tile } }) as LibraryDocumentRef;
const note = (documentRefId = 'a', head: string | null = projectAskFixHeadKey(ref('a'))) =>
  ({ projectId: 'p', documentRefId, kind: 'busy-background', head });

afterEach(() => { resetProjectAskFixNotes(); rememberProjectPhotoSelection('p', []); rememberProjectPhotoSelection('q', []); });

it('keeps one note per project, for its photo only, and tells subscribers', () => {
  let heard = 0;
  const stop = subscribeProjectAskFixNote(() => { heard += 1; });
  const before = projectAskFixNoteRevision();
  rememberProjectAskFixNote(note());
  expect(projectAskFixNoteFor('p', ref('a'))?.kind).toBe('busy-background');
  expect(projectAskFixNoteFor('p', ref('b'))).toBeNull();
  expect(projectAskFixNoteFor('q', ref('a'))).toBeNull();
  clearProjectAskFixNote('p');
  expect(projectAskFixNoteFor('p', ref('a'))).toBeNull();
  expect(heard).toBe(2);
  expect(projectAskFixNoteRevision()).toBe(before + 2);
  stop();
});

it('drops the note when the photo has a new saved head; a note without a head waits for the selection', () => {
  rememberProjectAskFixNote(note());
  expect(projectAskFixNoteFor('p', ref('a', 't-a-v2'))).toBeNull();
  expect(projectAskFixNoteFor('p', ref('a'))).toBeNull();
  rememberProjectAskFixNote(note('a', null));
  expect(projectAskFixNoteFor('p', ref('a', 't-a-v2'))).not.toBeNull();
});

it('ends when the selection moves to other photos, not when it is the photo or emptied', () => {
  rememberProjectAskFixNote(note());
  rememberProjectPhotoSelection('p', ['a']);
  expect(projectAskFixNoteFor('p', ref('a'))).not.toBeNull();
  rememberProjectPhotoSelection('p', []);
  expect(projectAskFixNoteFor('p', ref('a'))).not.toBeNull();
  rememberProjectPhotoSelection('q', ['z']);
  expect(projectAskFixNoteFor('p', ref('a'))).not.toBeNull();
  rememberProjectPhotoSelection('p', ['a', 'b']);
  expect(projectAskFixNoteFor('p', ref('a'))).toBeNull();
  rememberProjectAskFixNote(note());
  rememberProjectPhotoSelection('p', ['b']);
  expect(projectAskFixNoteFor('p', ref('a'))).toBeNull();
});

it('reads the same head fields the Fix ledger compares', () => {
  expect(projectAskFixHeadKey(ref('a'))).toBe(projectAskFixHeadKey(ref('a')));
  expect(projectAskFixHeadKey({ ...ref('a'), revisionAtAdd: 3 } as LibraryDocumentRef)).not.toBe(projectAskFixHeadKey(ref('a')));
  expect(projectAskFixHeadKey({ ...ref('a'), versions: [{ id: 'v' }] } as unknown as LibraryDocumentRef)).not.toBe(projectAskFixHeadKey(ref('a')));
  expect(projectAskFixHeadKey({ ...ref('a'), source: { kind: 'placeholder' } } as LibraryDocumentRef)).toBeNull();
});
