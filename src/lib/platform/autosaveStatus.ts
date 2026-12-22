/*
 * Crash-recovery ("autosave") protection state, made observable.
 *
 * `saveTiledRecoverySession` has always been able to report `failed`, `limit`,
 * `quota`, and `unavailable`, and nothing ever read them: the call site's catch
 * is deliberately empty so one tab's storage failure cannot block the others,
 * and the result was dropped on the floor. The consequence is that a browser
 * with no IndexedDB (private browsing), a full disk, or a document past the
 * checkpoint budget looks exactly like a healthy session right up until a crash
 * takes the work with it.
 *
 * This module keeps the recovery writer non-blocking while making the outcome
 * visible. It is a plain external store rather than a slice of the editor store
 * so `sessionRecovery.ts` can publish into it without importing the editor (and
 * so a UI-less caller — tests, automation — sees the same truth):
 *
 * - Per tab, because each retained outcome belongs to one tab.
 * - Once per transition: a diagnostic is recorded only when a tab's protection
 *   actually changes, so a checkpoint firing every few seconds cannot flood the
 *   ring buffer, and the indicator's live region announces once rather than on
 *   every tick.
 * - Never with document identity. The diagnostic ring buffer's privacy contract
 *   forbids user data, so only codes and counts are recorded here.
 */

import { formatBytes } from '@/lib/document/documentStats';
import { countNoun } from '@/lib/shell/copyFormat';

import { recordDiagnostic } from './errorLog';
import { STORAGE_FULL_LEAD, STORAGE_FULL_OPERATION } from './storageFullCopy';
import type { TiledRecoverySaveStatus } from './sessionRecovery';

/**
 * What the last checkpoint attempt for a tab established about its protection.
 *
 * - `protected` — a checkpoint exists and is current.
 * - `failed` — the write threw for an unclassified reason.
 * - `limit` — the document is too large for a checkpoint.
 * - `quota` — the browser is out of storage.
 * - `unavailable` — this browser exposes no IndexedDB at all.
 */
export type AutosaveProtectionCode = 'protected' | 'failed' | 'limit' | 'quota' | 'unavailable';

/**
 * Worst-first. `unavailable` and `quota` are permanent until the environment
 * changes; `limit` is a document too large for a checkpoint, and saving
 * protects it; `failed` is the residual unknown.
 */
const SEVERITY: readonly AutosaveProtectionCode[] = ['unavailable', 'quota', 'limit', 'failed'];

export interface AutosaveProtectionSnapshot {
  /** The worst code across every tracked tab, or `protected` when all are healthy. */
  readonly code: AutosaveProtectionCode;
  /** How many tabs currently carry that code. */
  readonly tabCount: number;
}

export type UnprotectedAutosaveCode = Exclude<AutosaveProtectionCode, 'protected'>;

export interface AutosaveTabProtectionEntry {
  readonly tabId: string;
  readonly code: UnprotectedAutosaveCode;
  readonly documentName: string;
  readonly requiredBytes?: number;
}

const PROTECTED_SNAPSHOT: AutosaveProtectionSnapshot = Object.freeze({ code: 'protected', tabCount: 0 });
const EMPTY_UNPROTECTED_TABS: readonly AutosaveTabProtectionEntry[] = Object.freeze([]);

const codeByTab = new Map<string, AutosaveProtectionCode>();
const documentNameByTab = new Map<string, string>();
const requiredBytesByTab = new Map<string, number>();
const listeners = new Set<() => void>();
let snapshot: AutosaveProtectionSnapshot = PROTECTED_SNAPSHOT;
let unprotectedTabsSnapshot: readonly AutosaveTabProtectionEntry[] = EMPTY_UNPROTECTED_TABS;

function computeSnapshot(): AutosaveProtectionSnapshot {
  for (const code of SEVERITY) {
    let tabCount = 0;

    for (const value of codeByTab.values()) {
      if (value === code) {
        tabCount += 1;
      }
    }

    if (tabCount > 0) {
      return Object.freeze({ code, tabCount });
    }
  }

  return PROTECTED_SNAPSHOT;
}

function computeUnprotectedTabsSnapshot(): readonly AutosaveTabProtectionEntry[] {
  const entries: AutosaveTabProtectionEntry[] = [];
  for (const [tabId, code] of codeByTab) {
    if (code === 'protected') continue;
    const requiredBytes = requiredBytesByTab.get(tabId);
    entries.push(Object.freeze({
      tabId,
      code,
      documentName: documentNameByTab.get(tabId) ?? 'Untitled',
      ...(requiredBytes !== undefined ? { requiredBytes } : {}),
    }));
  }
  return entries.length === 0 ? EMPTY_UNPROTECTED_TABS : Object.freeze(entries);
}

function sameUnprotectedTabs(
  left: readonly AutosaveTabProtectionEntry[],
  right: readonly AutosaveTabProtectionEntry[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.tabId !== b.tabId || a.code !== b.code || a.documentName !== b.documentName || a.requiredBytes !== b.requiredBytes) {
      return false;
    }
  }
  return true;
}

function publish(): void {
  const next = computeSnapshot();
  const nextTabs = computeUnprotectedTabsSnapshot();
  const summaryUnchanged = next.code === snapshot.code && next.tabCount === snapshot.tabCount;
  const tabsUnchanged = sameUnprotectedTabs(unprotectedTabsSnapshot, nextTabs);

  // A per-tab change can hide behind a worse tab's unchanged summary, so every
  // real change notifies; each snapshot keeps its identity unless it moved.
  if (!summaryUnchanged) {
    snapshot = next;
  }
  if (!tabsUnchanged) {
    unprotectedTabsSnapshot = nextTabs;
  }
  listeners.forEach((listener) => listener());
}

const TAB_SNAPSHOTS: Record<AutosaveProtectionCode, AutosaveProtectionSnapshot> = {
  protected: PROTECTED_SNAPSHOT,
  failed: Object.freeze({ code: 'failed', tabCount: 1 }),
  limit: Object.freeze({ code: 'limit', tabCount: 1 }),
  quota: Object.freeze({ code: 'quota', tabCount: 1 }),
  unavailable: Object.freeze({ code: 'unavailable', tabCount: 1 }),
};

/** Read the active tab without presenting another tab's recovery problem. */
export function autosaveProtectionForTab(tabId: string): AutosaveProtectionSnapshot {
  const code = codeByTab.get(tabId) ?? 'protected';
  return TAB_SNAPSHOTS[code];
}

/** Maps a writer result onto a protection code; `null` means "tells us nothing". */
export function protectionCodeForSaveStatus(status: TiledRecoverySaveStatus): AutosaveProtectionCode | null {
  switch (status) {
    case 'saved':
    case 'unchanged':
      return 'protected';
    case 'failed':
    case 'limit':
    case 'quota':
    case 'unavailable':
      return status;
    // A superseded write means the document moved on mid-save, not that the tab
    // is unprotected — the next checkpoint decides.
    case 'superseded':
    default:
      return null;
  }
}

/**
 * Publish one tab's checkpoint outcome. Called from the recovery writer itself
 * rather than its consumer, so the load-bearing empty catch at the call site
 * stays empty and every future caller is covered by construction.
 */
export function reportAutosaveOutcome(
  tabId: string,
  status: TiledRecoverySaveStatus,
  documentName?: string,
  requiredBytes?: number,
): void {
  const code = protectionCodeForSaveStatus(status);

  if (!code) {
    return;
  }

  if (documentName !== undefined) {
    const trimmed = documentName.trim() || 'Untitled';
    documentNameByTab.set(tabId, trimmed);
  }

  const previous = codeByTab.get(tabId);
  const previousBytes = requiredBytesByTab.get(tabId);
  const quotaBytes = code === 'quota' ? requiredBytes : undefined;
  if (quotaBytes === undefined) requiredBytesByTab.delete(tabId);
  else requiredBytesByTab.set(tabId, quotaBytes);

  if (previous === code) {
    if (previousBytes !== quotaBytes) publish();
    return;
  }

  codeByTab.set(tabId, code);

  if (code !== 'protected') {
    recordDiagnostic({
      kind: 'notification',
      message: 'Crash-recovery checkpoint unprotected: ' + code + '.',
    });
  } else if (previous !== undefined) {
    recordDiagnostic({ kind: 'notification', message: 'Crash-recovery checkpoint protected again.' });
  }

  publish();
}

/** Drop a tab that is clean or closed; its last outcome no longer describes anything. */
export function forgetAutosaveTab(tabId: string): void {
  documentNameByTab.delete(tabId);
  requiredBytesByTab.delete(tabId);
  if (codeByTab.delete(tabId)) {
    publish();
  }
}

/** Test seam: reset the module between cases. */
export function resetAutosaveProtection(): void {
  codeByTab.clear();
  documentNameByTab.clear();
  requiredBytesByTab.clear();
  snapshot = PROTECTED_SNAPSHOT;
  unprotectedTabsSnapshot = EMPTY_UNPROTECTED_TABS;
  listeners.forEach((listener) => listener());
}

/** Stable snapshot, safe as a `useSyncExternalStore` getter. */
export function autosaveProtectionSnapshot(): AutosaveProtectionSnapshot {
  return snapshot;
}

/** Per-tab unprotected entries in memory only, safe as a `useSyncExternalStore` getter. */
export function autosaveUnprotectedTabsSnapshot(): readonly AutosaveTabProtectionEntry[] {
  return unprotectedTabsSnapshot;
}

export function subscribeAutosaveProtection(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface AutosaveProtectionMeta {
  readonly ariaLabel: string;
  readonly label: string;
  readonly tooltip: string;
}

/** Action label offered on the one-time error toast when crash recovery cannot continue. */
export const AUTOSAVE_SAVE_PROJECT_ACTION_LABEL = 'Save Project File';

/**
 * Status-bar copy for an unprotected session, or `null` while everything is
 * healthy. Every string names the consequence ("unsaved work may not survive a
 * crash") and the one action that helps, because the condition is otherwise
 * indistinguishable from a working session.
 */
export function autosaveProtectionMeta(state: AutosaveProtectionSnapshot): AutosaveProtectionMeta | null {
  if (state.code === 'protected') {
    return null;
  }

  const scope = state.tabCount === 1 ? '1 tab' : state.tabCount.toString() + ' tabs';

  if (state.code === 'unavailable') {
    return {
      ariaLabel: 'Crash recovery is unavailable in this browser — save the project to keep your work',
      label: 'Not protected',
      tooltip: 'This browser is blocking storage, often because the window is private, so work can’t be restored after a crash — save the project to keep your work',
    };
  }

  if (state.code === 'quota') {
    return {
      ariaLabel: 'Crash recovery is out of storage in ' + scope + ' — free space or save the project to keep your work',
      label: 'Storage full',
      tooltip: 'This browser is out of storage, so the crash-recovery checkpoint could not be written — delete old copies in File → Review Recovery Copies…, or check the storage meter, export projects you need to keep and free space, then edit again to retry',
    };
  }

  if (state.code === 'limit') {
    const limitScope = countNoun(state.tabCount, 'tab');

    return {
      ariaLabel: 'Crash recovery reached a limit in ' + limitScope + ' — in each affected tab, save the project to keep your work',
      label: 'Recovery limit',
      tooltip: 'The document is too large for a crash-recovery copy in ' + limitScope + ' — in each affected tab, save the project to keep your work',
    };
  }

  return {
    ariaLabel: 'Crash recovery failed in ' + scope + ' — save the project to keep your work',
    label: 'Autosave failed',
    tooltip: 'The crash-recovery checkpoint could not be written, so unsaved work may not survive a crash — save the project to keep your work',
  };
}

/** Plain per-document notification copy paired with the Save Project action. */
export function autosaveDocumentProtectionMessage(
  code: UnprotectedAutosaveCode,
  documentName?: string,
  requiredBytes?: number,
): string {
  const name = documentName?.trim() || 'Untitled';
  if (code === 'quota') {
    // Not `storageFullMessage`: a notice shows a few lines before it scrolls, and old copies are the first thing to clear here.
    const needs = requiredBytes !== undefined && Number.isFinite(requiredBytes) && requiredBytes > 0
      ? ` (about ${formatBytes(requiredBytes)} needed)` : '';
    return `${STORAGE_FULL_LEAD}, so ${STORAGE_FULL_OPERATION.recovery} for “${name}”. Delete old copies in File → Review Recovery Copies…, `
      + `remove photos you no longer need in Projects, or save the project to a file${needs}.`;
  }
  if (code === 'unavailable') {
    return `Crash recovery is unavailable in this browser for “${name}”. Save the project to keep your work.`;
  }
  if (code === 'limit') {
    return `Crash recovery reached a document limit for “${name}”. Save the project to keep your work.`;
  }
  return `Crash recovery could not save “${name}”. Save the project to keep your work.`;
}
