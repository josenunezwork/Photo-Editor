import { useState, useSyncExternalStore } from 'react';
import type { GroupEngineBoardView } from '@/lib/automation/project/groupEngine';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

/**
 * The slot between Ask's group run and the project page: Ask publishes where its group stands, the page reads it.
 * It lives with the project screens so the page never loads Ask's code to draw one line. It carries no way to
 * approve or send: `onOpenFirst` only opens a result that is already back, and `onStop` only stops the run, through
 * the card's own Stop path, so the page keeps a Stop in reach while Ask's column is not on screen.
 */
export type GroupEngineBoardPublication = GroupEngineBoardView & {
  readonly onOpenFirst?: () => void;
  readonly onStop?: (cause: 'person' | 'not-right') => void;
};

type GroupEngineBoardState = {
  readonly published: GroupEngineBoardPublication | null;
  readonly runKey: string | null;
  readonly dismissedPageKey: string | null;
  readonly reopenedPageKey: string | null;
};

let boardState: GroupEngineBoardState = {
  published: null,
  runKey: null,
  dismissedPageKey: null,
  reopenedPageKey: null,
};
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

const snapshot = (): GroupEngineBoardPublication | null => boardState.published;
const stateSnapshot = (): GroupEngineBoardState => boardState;

function hubPageKeyOf(hubSection: string, hubProjectId: string | null): string {
  return `${hubSection}:${hubSection === 'projects' ? (hubProjectId ?? '') : ''}`;
}

function currentHubPageKey(): string {
  const { hubSection, hubProjectId } = useLibraryStore.getState();
  return hubPageKeyOf(hubSection, hubProjectId);
}

function publicationRunKey(value: GroupEngineBoardPublication | null): string | null {
  return value ? `${value.projectId}:${value.jobId}` : null;
}

function isGroupEngineSending(value: GroupEngineBoardPublication | null): boolean {
  return value !== null && (value.phase === 'first-sending' || value.phase === 'rest-sending');
}

/** Ask publishes its live group here, and null once it has none. */
export function publishGroupEngineBoard(value: GroupEngineBoardPublication | null): void {
  if (boardState.published === value) return;
  if (value === null) {
    // React's effect cleanup publishes null right before re-publishing an updated snapshot of the same run.
    // Keep the per-page dismissal/reopen overrides across that synchronous handoff, and clear them once the
    // publication stays null past this turn.
    boardState = { ...boardState, published: null };
    notify();
    queueMicrotask(() => {
      if (boardState.published === null && (boardState.runKey !== null || boardState.dismissedPageKey !== null || boardState.reopenedPageKey !== null)) {
        boardState = { published: null, runKey: null, dismissedPageKey: null, reopenedPageKey: null };
        notify();
      }
    });
    return;
  }
  const nextRunKey = publicationRunKey(value);
  const sameRun = nextRunKey !== null && nextRunKey === boardState.runKey;
  boardState = {
    published: value,
    runKey: nextRunKey,
    dismissedPageKey: sameRun ? boardState.dismissedPageKey : null,
    reopenedPageKey: sameRun ? boardState.reopenedPageKey : null,
  };
  notify();
}

/** Whether any group run is currently published on the board. */
export function hasLiveGroupEngineRun(): boolean {
  return boardState.published !== null;
}

/** Whether a live group run is actively sending photos to the image engine. */
export function useGroupEngineSending(): boolean {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  return isGroupEngineSending(value);
}

/** Records that the person dismissed Ask on the current hub page during the current group run. */
export function dismissAskSeatForSendingRun(): void {
  const pageKey = currentHubPageKey();
  if (boardState.dismissedPageKey === pageKey && boardState.reopenedPageKey === null) return;
  boardState = {
    ...boardState,
    dismissedPageKey: pageKey,
    reopenedPageKey: null,
  };
  notify();
}

/** Re-seats Ask over the current hub page when a group run is live on the board, without leaving the hub. */
export function reopenAskForHubGroupRun(): boolean {
  if (boardState.published === null || !useEditorStore.getState().hubOpen) return false;
  const pageKey = currentHubPageKey();
  if (boardState.dismissedPageKey === null && boardState.reopenedPageKey === pageKey) return true;
  boardState = {
    ...boardState,
    dismissedPageKey: null,
    reopenedPageKey: pageKey,
  };
  notify();
  return true;
}

/** The live group of this project and run, or null: a publication for another project or run is never returned. */
export function useGroupEngineBoard(projectId: string, jobId: string | null): GroupEngineBoardPublication | null {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  return value !== null && jobId !== null && value.projectId === projectId && value.jobId === jobId ? value : null;
}

/**
 * Whether the shell seats Ask's column over the open hub because a group run is sending (or was explicitly reopened on
 * this hub page): the hub shows a page with no run line (anything but the run's project page), and photos are with the
 * image engine, so the set review and its Stop stay in reach regardless of whether editor Ask was open. Dismissing Ask
 * hides it on that exact hub page for the current run, while navigating to another non-run hub page re-seats it. Once
 * seated it stays after the run stops or finishes, until the hub closes, the run leaves the board, or Ask is dismissed.
 */
export function useAskSeatForSendingRun(): boolean {
  const state = useSyncExternalStore(subscribe, stateSnapshot, stateSnapshot);
  const live = state.published;
  const sending = isGroupEngineSending(live);
  const runProjectId = live?.projectId ?? null;
  const hubOpen = useEditorStore(editor => editor.hubOpen);
  const hubSection = useLibraryStore(library => library.hubSection);
  const hubProjectId = useLibraryStore(library => library.hubProjectId);
  const pageKey = hubPageKeyOf(hubSection, hubProjectId);
  const onRunPage = runProjectId !== null && hubSection === 'projects' && hubProjectId === runProjectId;
  const dismissedOnPage = state.dismissedPageKey === pageKey;
  const reopenedOnPage = live !== null && state.reopenedPageKey === pageKey;
  const [held, setHeld] = useState(false);
  const canSeat = hubOpen && live !== null && !onRunPage && !dismissedOnPage;
  const want = canSeat && (sending || reopenedOnPage);
  // Adjusted while rendering, so the column is never drawn one frame late (or one frame too long).
  if (want && !held) setHeld(true);
  if (!canSeat && held) setHeld(false);
  return canSeat && (want || held);
}
