import { useEffect, useSyncExternalStore } from 'react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { AskAreaHintMode } from '@/lib/shell/toolHints';

/** The two `ToolHintContext` fields the editor chrome reads from Ask's area state. */
export interface AskAreaHint {
  readonly askAreaToolMode: AskAreaHintMode;
  readonly askObjectFinderLoading: boolean;
}

const IDLE: AskAreaHint = Object.freeze({ askAreaToolMode: 'idle', askObjectFinderLoading: false });

let snapshot: AskAreaHint = IDLE;
let connection: Promise<void> | null = null;
const listeners = new Set<() => void>();

/**
 * Mirrors Ask's area state for the status bar, tool options bar and tool rail.
 *
 * The area state lives in the lazy Ask chunk, and those three are boot chrome, so
 * a static import would pull Ask into the first download. The mirror connects
 * only once the Ask workspace is open or retained, which has already fetched that
 * chunk: before then no Point or Brush can be armed, so idle is the truth.
 */
function connect(): void {
  if (connection) return;
  connection = Promise.all([
    import('@/ui/automation/agentRun/creative/partner/area/askAreaState'),
    import('@/ui/automation/agentRun/creative/partner/area/askAreaSelectorDownload'),
  ]).then(([area, download]) => {
    const read = () => {
      const raw = area.getAskAreaRawState();
      const loading = raw.toolMode !== 'idle' && (raw.finding || download.readAskAreaSelectorDownload() !== null);
      if (raw.toolMode === snapshot.askAreaToolMode && loading === snapshot.askObjectFinderLoading) return;
      snapshot = raw.toolMode === 'idle' ? IDLE : { askAreaToolMode: raw.toolMode, askObjectFinderLoading: loading };
      for (const listener of [...listeners]) listener();
    };
    area.subscribeAskAreaState(read);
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

const read = (): AskAreaHint => snapshot;

/** Ask's armed Point or Brush mode, for `ToolHintContext`; idle until the Ask workspace has opened. */
export function useAskAreaHint(): AskAreaHint {
  const askLoaded = useAgentWorkspaceStore((state) => state.open || state.retained);
  useEffect(() => {
    if (askLoaded) connect();
  }, [askLoaded]);
  return useSyncExternalStore(subscribe, read, () => IDLE);
}
