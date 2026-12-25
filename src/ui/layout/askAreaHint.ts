import { useEffect, useSyncExternalStore } from 'react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { AskAreaFinderState, AskAreaHintMode } from '@/lib/shell/statusHints';
import { useEditorStore } from '@/state/editorStore';

/** The `StatusHintContext` fields the editor chrome reads from Ask's area state. */
export interface AskAreaHint {
  readonly askAreaToolMode: AskAreaHintMode;
  readonly askAreaFinder: AskAreaFinderState;
  readonly askAreaHasMark: boolean;
}

interface MarkedPhoto {
  readonly documentId: string;
  readonly width: number;
  readonly height: number;
}

interface Snapshot {
  readonly toolMode: AskAreaHintMode;
  readonly finder: AskAreaFinderState;
  readonly marked: MarkedPhoto | null;
}

const IDLE: AskAreaHint = Object.freeze({ askAreaToolMode: 'idle', askAreaFinder: 'ready', askAreaHasMark: false });
const IDLE_SNAPSHOT: Snapshot = Object.freeze({ toolMode: 'idle', finder: 'ready', marked: null });

let snapshot: Snapshot = IDLE_SNAPSHOT;
let connection: Promise<void> | null = null;
let cancelMarking: (() => void) | null = null;
const listeners = new Set<() => void>();

/**
 * Mirrors Ask's area state and the object finder's download for the status bar,
 * tool options bar and tool rail.
 *
 * Both live in the lazy Ask chunk, and those three are boot chrome, so a static
 * import would pull Ask into the first download. The mirror connects only once
 * the Ask workspace is open or retained, which has already fetched that chunk:
 * before then no Point or Brush can be armed, so idle is the truth. It listens
 * to both stores, because a Brush stroke's object lookup can start or end a
 * download without any area-state change.
 */
function connect(): void {
  if (connection) return;
  connection = Promise.all([
    import('@/ui/automation/agentRun/creative/partner/area/askAreaState'),
    import('@/ui/automation/agentRun/creative/partner/area/askAreaSelectorDownload'),
  ]).then(([area, download]) => {
    cancelMarking = area.cancelAskAreaPendingRequest;
    const read = () => {
      const raw = area.getAskAreaRawState();
      const running = download.readAskAreaSelectorDownload();
      const finder: AskAreaFinderState = raw.toolMode === 'idle'
        ? 'ready'
        : running !== null ? running.arriving ? 'downloading' : 'preparing'
        : !raw.finding ? 'ready' : download.askAreaSelectorStartsSlowly() ? 'preparing' : 'finding';
      const entry = raw.entry;
      const marked = raw.toolMode === 'idle' || entry === null || entry.sizeCleared === true
        ? null
        : snapshot.marked !== null && snapshot.marked.documentId === entry.documentId
          && snapshot.marked.width === entry.width && snapshot.marked.height === entry.height
          ? snapshot.marked
          : { documentId: entry.documentId, width: entry.width, height: entry.height };
      if (raw.toolMode === snapshot.toolMode && finder === snapshot.finder && marked === snapshot.marked) return;
      snapshot = raw.toolMode === 'idle' ? IDLE_SNAPSHOT : { toolMode: raw.toolMode, finder, marked };
      for (const listener of [...listeners]) listener();
    };
    area.subscribeAskAreaState(read);
    download.subscribeAskAreaSelectorDownload(read);
    read();
  }, () => {
    // A failed chunk fetch leaves the hint on the tool; the next workspace open retries.
    connection = null;
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = (): Snapshot => snapshot;

/**
 * Ends an armed Point or Brush the way Esc does on the canvas (a Brush keeps
 * what was brushed), then gives focus back to the canvas.
 */
export function finishAskAreaMarking(): void {
  cancelMarking?.();
  globalThis.document?.getElementById('canvas-workspace')?.focus({ preventScroll: true });
}

/**
 * Ask's armed Point or Brush mode, for `StatusHintContext`. Idle until the Ask
 * workspace has opened, and idle again once it is neither open nor retained:
 * the Ask shell (and the canvas overlay that takes the clicks) unmounts then
 * without resetting the area state, so a leftover mode no longer means anything.
 */
export function useAskAreaHint(): AskAreaHint {
  const askMounted = useAgentWorkspaceStore((state) => state.open || state.retained);
  // A primitive key, not the document: a slider tick replaces the document and
  // must not re-render the chrome.
  const photoKey = useEditorStore((state) => (state.document
    ? state.document.id + ':' + String(state.document.width) + '/' + String(state.document.height)
    : null));
  useEffect(() => {
    if (askMounted) connect();
  }, [askMounted]);
  const current = useSyncExternalStore(subscribe, read, () => IDLE_SNAPSHOT);
  if (!askMounted || current.toolMode === 'idle') return IDLE;
  const hasMark = current.marked !== null
    && photoKey === current.marked.documentId + ':' + String(current.marked.width) + '/' + String(current.marked.height);
  return { askAreaToolMode: current.toolMode, askAreaFinder: current.finder, askAreaHasMark: hasMark };
}
