/**
 * A document past `MAX_SAVED_SELECTION_DOCUMENTS` has its stored selections DELETED by the eviction loop in
 * `selectionSlices` while its tab is still open, with no error shown. So that cap may never sit below the tab cap.
 */
import { describe, expect, it } from 'vitest';

import { MAX_DOCUMENT_TABS } from './documentTabs';
import {
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  MAX_SAVED_SELECTION_DOCUMENTS,
} from '@/model/SavedSelection';

describe('document tab cap coupling', () => {
  it('gives every openable tab a saved-selection slot', () => {
    // Below this, `pruneSavedSelectionDocuments` evicts a document whose tab is still open and its
    // stored selections are gone with no undo entry — they live beside History, not inside it.
    expect(MAX_SAVED_SELECTION_DOCUMENTS).toBeGreaterThanOrEqual(MAX_DOCUMENT_TABS);
  });

  it('leaves the per-document selection cap independent of the tab cap', () => {
    // Guards against a pattern-match edit: this one is a parking-lot size, not a tab coupling, and
    // it shared the value 8 with the coupled caps by coincidence.
    expect(MAX_SAVED_SELECTIONS_PER_DOCUMENT).toBe(8);
  });

  it('keeps the tab cap a usability fail-safe rather than the memory guard', () => {
    // The byte caps are what actually bind. If the count cap ever drops low enough to bind first,
    // the refusal message users see stops describing the real limit.
    expect(MAX_DOCUMENT_TABS).toBeGreaterThan(8);
  });
});
