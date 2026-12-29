import { useEffect, useRef, type CSSProperties } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { dismissHistoryReplayNotice, reconcileHistoryReplayWait, type HistoryReplayNotice as HistoryReplayNoticeState } from '@/state/historyReplayQueue';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS, EditorNotice } from '@/ui/layout/EditorNoticeSeat';
import { BusyMark } from '@/ui/primitives/BusyMark';

import { formatHistoryReplayNotice } from './historyReplaySentence';

const NOTICE_MOTION_STYLE = {
  '--mo-arrive': 'var(--mo-enter)',
  '--mo-rise': 'calc(-1 * var(--motion-distance))',
} as CSSProperties;

/**
 * Quiet status line for slow disk-backed Undo/Redo replays. Loaded on demand so start-up
 * pays nothing for it; `say` gives the same sentence once to the mounted live region in
 * `HistoryTransitionAnnouncer`, so this visible line intentionally carries no live-region role.
 */
export function HistoryReplayNotice({ notice, say }: Readonly<{ notice: HistoryReplayNoticeState; say: (sentence: string) => void }>) {
  const message = formatHistoryReplayNotice(notice);
  useEffect(() => { say(message); }, [message, notice.id, say]);
  const documentId = useEditorStore((state) => state.document?.id);
  const history = useEditorStore((state) => state.history);
  const shownAtRef = useRef<{ readonly id: number; readonly cursor: readonly unknown[] } | null>(null);
  // After the render, never from the store itself: the queue moves History in the middle of its own run.
  useEffect(() => {
    if (notice.kind === 'waiting') {
      reconcileHistoryReplayWait();
      return;
    }
    // Memory-accounting updates replace the history object without moving its cursor; only a real move dismisses the line.
    const { redoStack, undoStack } = history;
    const cursor = [documentId, undoStack.length, redoStack.length, undoStack.at(-1), redoStack.at(-1)];
    const shownAt = shownAtRef.current;
    if (shownAt?.id !== notice.id) shownAtRef.current = { id: notice.id, cursor };
    else if (cursor.some((value, index) => value !== shownAt.cursor[index])) dismissHistoryReplayNotice(notice.id);
  }, [documentId, history, notice]);
  return (
    <EditorNotice>
      <div
        className={EDITOR_NOTICE_CLASS + ' mo-reveal border-border bg-panel px-3 ' + (notice.kind === 'waiting' ? 'text-secondary' : 'text-primary')}
        data-history-replay-notice={notice.kind}
        style={NOTICE_MOTION_STYLE}
      >
        {notice.kind === 'waiting' ? (
          <span aria-hidden="true" className="inline-flex shrink-0">
            <BusyMark size={14} />
          </span>
        ) : null}
        <span className={EDITOR_NOTICE_MESSAGE_CLASS}>{message}</span>
      </div>
    </EditorNotice>
  );
}
