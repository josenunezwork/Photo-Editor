import type { CSSProperties } from 'react';

import {
  formatHistoryReplayNotice,
  type HistoryReplayNotice as HistoryReplayNoticeState,
} from '@/state/historyReplayQueue';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS, EditorNotice } from '@/ui/layout/EditorNoticeSeat';
import { BusyMark } from '@/ui/primitives/BusyMark';

const NOTICE_MOTION_STYLE = {
  '--mo-arrive': 'var(--mo-enter)',
  '--mo-rise': 'calc(-1 * var(--motion-distance))',
} as CSSProperties;

/**
 * Quiet status line for slow disk-backed Undo/Redo replays. Loaded on demand so start-up
 * pays nothing for it; the mounted live region in `HistoryTransitionAnnouncer` reads the
 * same sentence once, so this visible line intentionally carries no live-region role.
 */
export function HistoryReplayNotice({ notice }: Readonly<{ notice: HistoryReplayNoticeState }>) {
  const message = formatHistoryReplayNotice(notice);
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
