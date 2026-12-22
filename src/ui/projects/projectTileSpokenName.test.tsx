import { expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { projectTileSpokenName } from './projectTileSpokenName';

const photo = (patch: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id: 'p1', title: 'mug-03', source: { kind: 'snapshot', docId: 'd1' }, width: 100, height: 100, thumbnail: null, addedAt: 1, ...patch,
} as LibraryDocumentRef);

it('says a plain photo by its name alone', () => {
  expect(projectTileSpokenName(photo())).toBe('mug-03');
});

it('says its place in the grid right after a name another photo shares', () => {
  expect(projectTileSpokenName(photo(), { nameNumber: 4, lookState: 'kept' })).toBe('mug-03, #4, kept');
});

it('says that a ready result is not kept yet, and a kept one is', () => {
  expect(projectTileSpokenName(photo(), { lookState: 'ready' })).toBe('mug-03, ready, not kept');
  expect(projectTileSpokenName(photo(), { lookState: 'kept' })).toBe('mug-03, kept');
});

it('says the run while it is on the photo, not the state it will replace', () => {
  expect(projectTileSpokenName(photo(), { lookState: 'ready', runState: 'working' })).toBe('mug-03, working');
});

it('says every mark the tile draws', () => {
  expect(projectTileSpokenName(photo({ flag: 'pick', rating: 3 }), { lookState: 'ready', edited: true })).toBe('mug-03, ready, not kept, picked, 3 stars, edited');
  expect(projectTileSpokenName(photo({ flag: 'reject' }))).toBe('mug-03, rejected');
  expect(projectTileSpokenName(photo({ source: { kind: 'placeholder' } as LibraryDocumentRef['source'] }))).toBe('mug-03, on another device');
});

it('takes the word a caption shows in place of the plain one', () => {
  expect(projectTileSpokenName(photo(), { lookState: 'needs-check', lookStateWord: 'Set aside' })).toBe('mug-03, set aside');
});
