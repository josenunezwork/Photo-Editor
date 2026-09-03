/**
 * The document-tab count cap is not one constant. Two other caps are silently coupled to it, and in
 * both cases the failure mode is data loss with no error surfaced to the user:
 *
 *  - A tab past `MAX_RECOVERY_SESSION_RECORDS` gets no crash checkpoint. It reports "Not protected"
 *    and its unsaved work does not survive a crash.
 *  - A document past `MAX_SAVED_SELECTION_DOCUMENTS` has its stored selections DELETED by the
 *    eviction loop in `selectionSlices`, while its tab is still open.
 *
 * Both were pinned to the literal 8 that `MAX_DOCUMENT_TABS` used to be, so raising the tab cap
 * alone would have shipped both bugs. This file exists so the next person to change one of these is
 * told about the other two, by a red test rather than by a user.
 */
import { describe, expect, it } from 'vitest';

import { MAX_DOCUMENT_TABS } from './documentTabs';
import { MAX_RECOVERY_SESSION_RECORDS } from '@/lib/platform/sessionRecovery';
import {
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  MAX_SAVED_SELECTION_DOCUMENTS,
} from '@/model/SavedSelection';

describe('document tab cap coupling', () => {
  it('gives every openable tab a crash-recovery record slot', () => {
    expect(MAX_RECOVERY_SESSION_RECORDS).toBeGreaterThanOrEqual(MAX_DOCUMENT_TABS);
  });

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
