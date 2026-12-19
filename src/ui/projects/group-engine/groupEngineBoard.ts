import { useState, useSyncExternalStore } from 'react';
import type { GroupEngineBoardView } from '@/lib/automation/project/groupEngine';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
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

let published: GroupEngineBoardPublication | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const snapshot = (): GroupEngineBoardPublication | null => published;

/** Ask publishes its live group here, and null once it has none. */
export function publishGroupEngineBoard(value: GroupEngineBoardPublication | null): void {
  if (published === value) return;
  published = value;
  for (const listener of [...listeners]) listener();
}

/** The live group of this project and run, or null: a publication for another project or run is never returned. */
export function useGroupEngineBoard(projectId: string, jobId: string | null): GroupEngineBoardPublication | null {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  return value !== null && jobId !== null && value.projectId === projectId && value.jobId === jobId ? value : null;
}

/**
 * Whether the shell seats Ask's column over the open hub because a group run is sending: the hub shows a page with no
 * run line (anything but the run's project page), Ask is open, and photos are with the image engine, so the set
 * review and its Stop are on screen. Once seated it stays when the run stops or finishes, until the hub closes or Ask
 * is closed. It cannot be `openHubProjectAsk`: `hubAskProjectId` means Ask beside that project's page, and is retired
 * on any other page. It changes no scope: which set Ask shows is still the scope rule's.
 */
export function useAskSeatForSendingRun(): boolean {
  const live = useSyncExternalStore(subscribe, snapshot, snapshot);
  const sending = live !== null && (live.phase === 'first-sending' || live.phase === 'rest-sending');
  const runProjectId = live?.projectId ?? null;
  const hubOpen = useEditorStore(state => state.hubOpen);
  const askOpen = useAgentWorkspaceStore(state => state.open && state.surface === 'ask');
  const onRunPage = useLibraryStore(state => state.hubSection === 'projects' && state.hubProjectId === runProjectId);
  const [held, setHeld] = useState(false);
  const shown = hubOpen && askOpen;
  const want = shown && sending && !onRunPage;
  // Adjusted while rendering, so the column is never drawn one frame late (or one frame too long).
  if (want && !held) setHeld(true);
  if (!shown && held) setHeld(false);
  return shown && (want || held);
}
