import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  autosaveDocumentProtectionMessage,
  autosaveProtectionForTab,
  autosaveProtectionSnapshot,
  autosaveUnprotectedTabsSnapshot,
  forgetAutosaveTab,
  reportAutosaveOutcome,
  resetAutosaveProtection,
  subscribeAutosaveProtection,
} from './autosaveStatus';

describe('autosaveStatus edge cases', () => {
  beforeEach(() => {
    resetAutosaveProtection();
  });

  afterEach(() => {
    resetAutosaveProtection();
  });

  // DEFECT D5: reportAutosaveOutcome() updates documentNameByTab when a tab is already unprotected
  // with the same code and requiredBytes, then returns early without calling publish(). Because
  // sameUnprotectedTabs compares documentName, the snapshot stays stuck on the old document name
  // and subscribers are never notified of the rename.
  it.fails('publishes the updated document name when an already-unprotected tab is renamed and fails with the same code', () => {
    reportAutosaveOutcome('tab-1', 'failed', 'Untitled');
    expect(autosaveUnprotectedTabsSnapshot()).toEqual([
      { tabId: 'tab-1', code: 'failed', documentName: 'Untitled' },
    ]);

    const listener = vi.fn();
    const unsubscribe = subscribeAutosaveProtection(listener);
    try {
      reportAutosaveOutcome('tab-1', 'failed', 'Summer Poster');

      expect(listener).toHaveBeenCalledTimes(1);
      expect(autosaveUnprotectedTabsSnapshot()).toEqual([
        { tabId: 'tab-1', code: 'failed', documentName: 'Summer Poster' },
      ]);
    } finally {
      unsubscribe();
    }
  });

  it('publishes requiredBytes changes for quota and clears requiredBytes when transitioning away from quota', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAutosaveProtection(listener);
    try {
      reportAutosaveOutcome('tab-1', 'quota', 'Hero Shot', 4096);
      expect(autosaveUnprotectedTabsSnapshot()).toEqual([
        { tabId: 'tab-1', code: 'quota', documentName: 'Hero Shot', requiredBytes: 4096 },
      ]);
      expect(listener).toHaveBeenCalledTimes(1);

      reportAutosaveOutcome('tab-1', 'quota', 'Hero Shot', 8192);
      expect(autosaveUnprotectedTabsSnapshot()).toEqual([
        { tabId: 'tab-1', code: 'quota', documentName: 'Hero Shot', requiredBytes: 8192 },
      ]);
      expect(listener).toHaveBeenCalledTimes(2);

      // Transitioning from quota to limit must drop requiredBytes from the snapshot.
      reportAutosaveOutcome('tab-1', 'limit', 'Hero Shot', 8192);
      expect(autosaveUnprotectedTabsSnapshot()).toEqual([
        { tabId: 'tab-1', code: 'limit', documentName: 'Hero Shot' },
      ]);
      expect(listener).toHaveBeenCalledTimes(3);
    } finally {
      unsubscribe();
    }
  });

  it('handles forgetting an unknown tab without notifying subscribers or mutating snapshots', () => {
    const beforeSummary = autosaveProtectionSnapshot();
    const beforeTabs = autosaveUnprotectedTabsSnapshot();
    const listener = vi.fn();
    const unsubscribe = subscribeAutosaveProtection(listener);
    try {
      forgetAutosaveTab('never-seen');
      expect(listener).not.toHaveBeenCalled();
      expect(autosaveProtectionSnapshot()).toBe(beforeSummary);
      expect(autosaveUnprotectedTabsSnapshot()).toBe(beforeTabs);
      expect(autosaveProtectionForTab('never-seen')).toEqual({ code: 'protected', tabCount: 0 });
    } finally {
      unsubscribe();
    }
  });

  it('preserves odd characters and trims surrounding whitespace in document protection copy', () => {
    const odd = '  Café / "Summer" 🎨  ';
    expect(autosaveDocumentProtectionMessage('failed', odd))
      .toBe('Crash recovery could not save “Café / "Summer" 🎨”. Save the project to keep your work.');
    expect(autosaveDocumentProtectionMessage('quota', '', 0))
      .toContain('Crash recovery for “Untitled” needs more space.');
  });
});
