import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AUTOSAVE_SAVE_PROJECT_ACTION_LABEL,
  autosaveDocumentProtectionMessage,
  autosaveUnprotectedTabsSnapshot,
  autosaveProtectionForTab,
  forgetAutosaveTab,
  protectionCodeForSaveStatus,
  reportAutosaveOutcome,
  resetAutosaveProtection,
  subscribeAutosaveProtection,
} from '@/lib/platform/autosaveStatus';
import { autosaveProtectionSnapshot, autosaveProtectionMeta } from './autosaveProtection';
import { clearDiagnostics, getDiagnostics } from '@/lib/platform/errorLog';

beforeEach(() => {
  resetAutosaveProtection();
  clearDiagnostics();
});

afterEach(() => {
  resetAutosaveProtection();
  clearDiagnostics();
});

describe('protectionCodeForSaveStatus', () => {
  it('maps a landed checkpoint to protected', () => {
    expect(protectionCodeForSaveStatus('saved')).toBe('protected');
    expect(protectionCodeForSaveStatus('unchanged')).toBe('protected');
  });

  it('passes the four failure codes straight through', () => {
    expect(protectionCodeForSaveStatus('failed')).toBe('failed');
    expect(protectionCodeForSaveStatus('limit')).toBe('limit');
    expect(protectionCodeForSaveStatus('quota')).toBe('quota');
    expect(protectionCodeForSaveStatus('unavailable')).toBe('unavailable');
  });

  it('treats a superseded write as no information', () => {
    expect(protectionCodeForSaveStatus('superseded')).toBeNull();
  });
});

describe('autosave protection store', () => {
  it('starts protected', () => {
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'protected', tabCount: 0 });
    expect(autosaveProtectionMeta(autosaveProtectionSnapshot())).toBeNull();
  });

  it('surfaces a failure and recovers when the next checkpoint lands', () => {
    reportAutosaveOutcome('tab-1', 'quota');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'quota', tabCount: 1 });

    reportAutosaveOutcome('tab-1', 'saved');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'protected', tabCount: 0 });
  });

  it('does not let a superseded write clear a live failure', () => {
    reportAutosaveOutcome('tab-1', 'failed');
    reportAutosaveOutcome('tab-1', 'superseded');
    expect(autosaveProtectionSnapshot().code).toBe('failed');
  });

  it('reports the worst code across tabs', () => {
    reportAutosaveOutcome('tab-1', 'failed');
    reportAutosaveOutcome('tab-2', 'limit');
    reportAutosaveOutcome('tab-3', 'unavailable');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'unavailable', tabCount: 1 });

    reportAutosaveOutcome('tab-3', 'saved');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'limit', tabCount: 1 });
  });

  it('counts every tab sharing the worst code', () => {
    reportAutosaveOutcome('tab-1', 'quota');
    reportAutosaveOutcome('tab-2', 'quota');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'quota', tabCount: 2 });
  });

  it('forgets a tab that went clean or closed', () => {
    reportAutosaveOutcome('tab-1', 'limit');
    forgetAutosaveTab('tab-1');
    expect(autosaveProtectionSnapshot().code).toBe('protected');
  });

  it('returns a stable snapshot object while nothing changes', () => {
    reportAutosaveOutcome('tab-1', 'failed');
    const first = autosaveProtectionSnapshot();
    reportAutosaveOutcome('tab-1', 'failed');
    // useSyncExternalStore re-renders forever if the getter allocates per call.
    expect(autosaveProtectionSnapshot()).toBe(first);
  });

  it('notifies subscribers only on a real transition', () => {
    let notifications = 0;
    const unsubscribe = subscribeAutosaveProtection(() => { notifications += 1; });

    reportAutosaveOutcome('tab-1', 'failed');
    reportAutosaveOutcome('tab-1', 'failed');
    reportAutosaveOutcome('tab-1', 'failed');
    expect(notifications).toBe(1);

    reportAutosaveOutcome('tab-1', 'saved');
    expect(notifications).toBe(2);

    unsubscribe();
    reportAutosaveOutcome('tab-1', 'quota');
    expect(notifications).toBe(2);
  });

  it('records one diagnostic per transition, never per checkpoint', () => {
    reportAutosaveOutcome('tab-1', 'quota');
    reportAutosaveOutcome('tab-1', 'quota');
    reportAutosaveOutcome('tab-1', 'quota');
    expect(getDiagnostics()).toHaveLength(1);

    reportAutosaveOutcome('tab-1', 'saved');
    expect(getDiagnostics()).toHaveLength(2);
  });

  it('does not record a diagnostic for a first-ever healthy checkpoint', () => {
    reportAutosaveOutcome('tab-1', 'saved');
    expect(getDiagnostics()).toHaveLength(0);
  });

  it('keeps document identity out of the diagnostic ring buffer', () => {
    reportAutosaveOutcome('tab-with-a-revealing-id', 'limit');
    const [entry] = getDiagnostics();
    expect(entry?.message).not.toContain('tab-with-a-revealing-id');
    expect(entry?.kind).toBe('notification');
  });
});

describe('autosaveProtectionMeta', () => {
  it('names the consequence and an action for every failure code', () => {
    for (const code of ['failed', 'limit', 'quota', 'unavailable'] as const) {
      const meta = autosaveProtectionMeta({ code, tabCount: 1 });
      expect(meta, code).not.toBeNull();
      expect(meta?.label.length).toBeGreaterThan(0);
      expect(meta?.ariaLabel.length).toBeGreaterThan(0);
      // House copy convention: a single-sentence tooltip takes no trailing period.
      expect(meta?.tooltip.endsWith('.')).toBe(false);
      // The remedy belongs in the NAME, not only in a hover tooltip on a span
      // a phone cannot hover and a keyboard cannot focus. This is the assertion
      // that would have caught four accessible names offering four words each.
      expect(meta?.ariaLabel, code).toContain('save the project to keep your work');
      expect(meta?.ariaLabel.endsWith('.'), code).toBe(false);
    }
  });

  it('publishes one transition per real change, so a one-shot consumer cannot flood', () => {
    const seen: string[] = [];
    const stop = subscribeAutosaveProtection(() => { seen.push(autosaveProtectionSnapshot().code); });
    reportAutosaveOutcome('tab-1', 'quota');
    reportAutosaveOutcome('tab-1', 'quota');
    reportAutosaveOutcome('tab-1', 'saved');
    reportAutosaveOutcome('tab-1', 'quota');
    stop();
    expect(seen).toEqual(['quota', 'protected', 'quota']);
  });

  it('protects local projects when storage is full', () => {
    const tooltip = autosaveProtectionMeta({ code: 'quota', tabCount: 1 })?.tooltip ?? '';

    expect(tooltip).toContain('storage meter');
    expect(tooltip).toContain('export projects you need to keep');
    expect(tooltip.toLowerCase()).not.toContain('clear site data');
  });

  it('names the rescue toast action as a file save', () => {
    expect(AUTOSAVE_SAVE_PROJECT_ACTION_LABEL).toBe('Save Project File');
  });

  it('produces plain per-document rescue copy for unavailable, limit, and failed codes with Untitled fallback', () => {
    expect(autosaveDocumentProtectionMessage('unavailable', 'Poster'))
      .toBe('Crash recovery is unavailable in this browser for “Poster”. Save the project to keep your work.');
    expect(autosaveDocumentProtectionMessage('limit', 'Huge Panorama'))
      .toBe('Crash recovery reached a document limit for “Huge Panorama”. Save the project to keep your work.');
    expect(autosaveDocumentProtectionMessage('failed', '   '))
      .toBe('Crash recovery could not save “Untitled”. Save the project to keep your work.');
  });

  it('tracks per-document out-of-space outcomes in memory without leaking document names to diagnostics', () => {
    reportAutosaveOutcome('tab-a', 'quota', 'Mountain Sunset');
    reportAutosaveOutcome('tab-b', 'quota', 'Studio Portrait');

    expect(autosaveUnprotectedTabsSnapshot()).toEqual([
      { tabId: 'tab-a', code: 'quota', documentName: 'Mountain Sunset' },
      { tabId: 'tab-b', code: 'quota', documentName: 'Studio Portrait' },
    ]);
    expect(autosaveDocumentProtectionMessage('quota', 'Mountain Sunset', 4096))
      .toMatch(/crash recovery was not saved for “Mountain Sunset” \(needs 4\.0 KB\)\..*Projects/u);

    for (const entry of getDiagnostics()) {
      expect(entry.message).not.toContain('Mountain Sunset');
      expect(entry.message).not.toContain('Studio Portrait');
      expect(entry.message).not.toContain('tab-a');
      expect(entry.message).not.toContain('tab-b');
    }

    reportAutosaveOutcome('tab-a', 'saved', 'Mountain Sunset');
    expect(autosaveUnprotectedTabsSnapshot()).toEqual([
      { tabId: 'tab-b', code: 'quota', documentName: 'Studio Portrait' },
    ]);
    forgetAutosaveTab('tab-b');
    expect(autosaveUnprotectedTabsSnapshot()).toEqual([]);
  });
});

it('exposes stable per-tab status and observes changes hidden by a worse tab', () => {
  reportAutosaveOutcome('inactive', 'unavailable');
  const healthy = autosaveProtectionForTab('active');
  expect(healthy.code).toBe('protected');
  const observed: string[] = [];
  const stop = subscribeAutosaveProtection(() => observed.push(autosaveProtectionForTab('active').code));
  reportAutosaveOutcome('active', 'limit');
  const failed = autosaveProtectionForTab('active');
  expect(failed).toBe(autosaveProtectionForTab('active'));
  expect(failed).toEqual({ code: 'limit', tabCount: 1 });
  expect(autosaveProtectionForTab('inactive').code).toBe('unavailable');
  reportAutosaveOutcome('active', 'saved');
  expect(autosaveProtectionForTab('active')).toBe(healthy);
  expect(observed).toEqual(['limit', 'protected']);
  stop();
});

describe('autosaveDocumentProtectionMessage storage-full pointer', () => {
  it('points at the File menu item by its current label', () => {
    expect(autosaveProtectionMeta({ code: 'quota', tabCount: 1 })?.tooltip).toContain('File → Review Recovery Copies…');
  });

  it('gives deleting old copies first, right after what went wrong, in the message and the status tooltip', () => {
    expect(autosaveDocumentProtectionMessage('quota', 'Poster', 4096)).toBe(
      'Storage is full, so crash recovery was not saved for “Poster” (needs 4.0 KB). Delete old copies, remove photos in Projects, or save the project file.',
    );
    expect(autosaveProtectionMeta({ code: 'quota', tabCount: 1 })?.tooltip)
      .toContain('could not be saved — delete old copies in File → Review Recovery Copies…');
  });

  it('stays inside the four lines the editor notice shows, however long the document name', () => {
    const message = autosaveDocumentProtectionMessage('quota', 'Lobby parcel locker front view, final retouch 2026-12-22.psd', 123.4 * 1024 ** 2);
    expect(message.length).toBeLessThanOrEqual(168);
    expect(message.endsWith('or save the project file.')).toBe(true);
  });
});

describe('autosaveStatus.edgeCases', () => {
  describe('autosaveStatus edge cases', () => {
    beforeEach(() => {
      resetAutosaveProtection();
    });

    afterEach(() => {
      resetAutosaveProtection();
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
        .toContain('crash recovery was not saved for “Untitled”. Delete old copies');
    });
  });
});
