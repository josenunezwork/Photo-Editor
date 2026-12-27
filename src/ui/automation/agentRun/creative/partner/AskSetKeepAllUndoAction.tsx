import { useSyncExternalStore } from 'react';
import { useLibraryStore } from '@/state/libraryStore';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import {
  ASK_SET_UNDO_ALL_COPY as COPY,
  askSetKeepAllSnapshot,
  countMatchingBatchEntries,
  subscribeAskSetKeepAll,
  type AskSetKeepAllSnapshot,
  type LiveAskSetKeepAllHandle,
  type StoredAskSetKeepBatch,
} from './askSetKeepAllBatch';

interface UndoAllControlProps {
  readonly count: number;
  readonly isRunning: boolean;
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly stop: (() => void) | null;
  readonly anotherRunning: boolean;
  readonly onTrigger: () => void;
}

function AskSetKeepAllUndoControl({ count, isRunning, progress, stop, anotherRunning, onTrigger }: UndoAllControlProps) {
  // Stop and Undo All share one seat: a late click on Stop must not start Undo All again.
  const held = useHeldAfterSwap(isRunning ? 'stop' : count > 0 ? 'undo' : null);

  if (isRunning && progress && stop) {
    return (
      <span data-ask-set-undo-all-running="true" className="inline-flex shrink-0 items-center gap-1.5 text-[11px] leading-6 text-secondary">
        <span data-ask-set-undo-all-progress="true" className="tabular-nums">{COPY.undoingAll(progress.done, progress.total)}</span>
        <button
          type="button"
          data-ask-set-undo-all-stop="true"
          className={ASK_QUIET_ACTION_CLASS}
          onClick={stop}
        >
          {COPY.stop}
        </button>
      </span>
    );
  }

  if (count <= 0) return null;

  return (
    <button
      type="button"
      data-ask-set-undo-all="true"
      title={COPY.undoAllMeaning(count)}
      className={`${ASK_QUIET_ACTION_CLASS} shrink-0`}
      {...busyRefusal(anotherRunning ? true : held, onTrigger)}
    >
      {COPY.undoAll}
    </button>
  );
}

function LiveAskSetKeepAllUndoAction({
  messageId,
  live,
  liveCount,
  state,
}: Readonly<{
  messageId: string;
  live: LiveAskSetKeepAllHandle;
  liveCount: number;
  state: AskSetKeepAllSnapshot;
}>) {
  const isRunning = live.undoingActionId === messageId && live.progress !== null;
  const anotherRunning = Boolean(state.storedRunning || (live.busy && !isRunning));
  return (
    <AskSetKeepAllUndoControl
      count={liveCount}
      isRunning={isRunning}
      progress={isRunning ? live.progress : null}
      stop={isRunning ? live.stop : null}
      anotherRunning={anotherRunning}
      onTrigger={() => live.undoAll(messageId)}
    />
  );
}

function StoredAskSetKeepAllUndoAction({
  stored,
  state,
}: Readonly<{
  stored: StoredAskSetKeepBatch;
  state: AskSetKeepAllSnapshot;
}>) {
  const project = useLibraryStore(store => store.projects.find(item => item.id === stored.projectId));
  const storedCount = countMatchingBatchEntries(stored, project);
  const isRunning = state.storedRunning?.actionId === stored.actionId;
  const anotherRunning = Boolean(
    (state.storedRunning && state.storedRunning.actionId !== stored.actionId)
    || state.live?.busy,
  );
  return (
    <AskSetKeepAllUndoControl
      count={storedCount}
      isRunning={isRunning}
      progress={isRunning && state.storedRunning ? { done: state.storedRunning.done, total: state.storedRunning.total } : null}
      stop={isRunning && state.storedRunning ? state.storedRunning.stop : null}
      anotherRunning={anotherRunning}
      onTrigger={() => {
        void import('./useAskSetKeepUndo').then(mod => mod.undoStoredAskSetKeepBatch(stored));
      }}
    />
  );
}

/**
 * The "Undo All" control beside a "Kept N photos." line in Ask's conversation. Works while the set is open
 * (through the live set controller) and after closing and reopening the project (through the stored batch).
 * Only rows matching a stored batch subscribe to the library store, so ordinary turns never re-render on saves.
 */
export function AskSetKeepAllUndoAction({ messageId }: Readonly<{ messageId: string }>) {
  const state = useSyncExternalStore(subscribeAskSetKeepAll, askSetKeepAllSnapshot, askSetKeepAllSnapshot);
  const liveBatch = state.live?.batches.find(item => item.actionId === messageId) ?? null;
  const isLiveUndoing = state.live?.undoingActionId === messageId;
  if (state.live && (liveBatch || isLiveUndoing)) {
    return (
      <LiveAskSetKeepAllUndoAction
        messageId={messageId}
        live={state.live}
        liveCount={liveBatch?.count ?? 0}
        state={state}
      />
    );
  }
  const stored = state.batches.find(batch => batch.actionId === messageId) ?? null;
  if (!stored) return null;
  return <StoredAskSetKeepAllUndoAction stored={stored} state={state} />;
}
