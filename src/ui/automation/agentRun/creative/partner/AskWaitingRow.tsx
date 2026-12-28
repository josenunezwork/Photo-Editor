import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { MOTION_MS, playMotion } from '@/ui/primitives/motion';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { ASK_STEP_COPY } from './askStepCopy';

/** A pointer arrow on the 16-unit family grid, 1.25 screen px at 14 px. */
const POINTER = 'M4.25 2.75V12.5L6.9 10.1L8.7 13.75L10.3 12.95L8.55 9.4H12Z';

export interface AskWaitingRowProps {
  /** What the person is asked to do on the photo, as a plain sentence; the cursor tag on the photo says the same. */
  readonly sentence: string;
  /** The same action as Esc. */
  readonly onCancel: () => void;
  /** What leaving it undone is called here. */
  readonly cancel?: string;
  /** More ways to answer. */
  readonly children?: ReactNode;
  /** The prompt is new, so it rises into place and its pointer beats once; false for one already there when the thread opened. */
  readonly reveal?: boolean;
}

/**
 * The live turn while a request waits for the person to point at the photo: a prompt in the reply's seat, not
 * something Ask said. It is never recorded as the turn's reply and nothing is offered under it.
 */
export function AskWaitingRow({ sentence, onCancel, cancel = ASK_STEP_COPY.cancel, children, reveal = false }: AskWaitingRowProps) {
  const row = useRef<HTMLDivElement>(null);
  const pointer = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    if (!reveal) return undefined;
    const running = [row.current && playMotion(row.current, 'reveal'), pointer.current && playMotion(pointer.current, 'confirm', { delay: MOTION_MS.arrive })];
    return () => { for (const motion of running) motion?.cancel(); };
  }, [reveal, sentence]);
  return <div ref={row} data-ask-waiting="true" data-ask-thread-row="waiting" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-1">
    <p className="flex min-w-0 items-start gap-1.5 text-[13px] leading-5 text-primary">
      <svg ref={pointer} data-ask-waiting-mark="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5 * 16 / 14}
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="mt-[3px] shrink-0 text-ask"><path d={POINTER} /></svg>
      <span className="min-w-0 break-words">{sentence}</span>
    </p>
    <button type="button" data-ask-waiting-cancel="true" aria-keyshortcuts="Escape" className={ASK_QUIET_ACTION_CLASS} onClick={onCancel}>{cancel}</button>
    {children}
  </div>;
}
