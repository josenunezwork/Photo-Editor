import { useId, useLayoutEffect, useRef } from 'react';

import { Trash2 } from '@/ui/icons/startupIcons';

import { Tooltip } from '@/ui/primitives';

import { navigatorNoticeNeedsAttention, navigatorRememberedDestination, navigatorViewMemoryCopy as COPY } from './navigatorViewMemoryCopy';
import { useNavigatorViewMemory } from './useNavigatorViewMemory';

const quietClassName = 'btn btn-quiet focus-ring mo-press min-h-8 min-w-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';
const forgetClassName = 'btn btn-ghost focus-ring mo-press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';

/** One button until a view is remembered; then the way back, Replace and Forget. */
export function NavigatorViewMemory() {
  const workflow = useNavigatorViewMemory();
  const destinationId = useId();
  const noticeId = useId();
  const rememberRef = useRef<HTMLButtonElement | null>(null);
  const forgetHadFocus = useRef(false);
  const remembered = workflow.memory !== null;
  const rememberTooltip = !workflow.canRemember ? COPY.unavailableTooltip : remembered ? COPY.replaceTooltip : COPY.rememberTooltip;

  // Forget leaves with the view it forgot; the button that can remember another takes the focus.
  useLayoutEffect(() => {
    if (remembered || !forgetHadFocus.current) return;
    forgetHadFocus.current = false;
    rememberRef.current?.focus();
  }, [remembered]);

  return (
    <section aria-label={COPY.title} className="grid w-full max-w-[240px] gap-1" ref={workflow.hostRef}>
      <div className="flex items-center gap-1">
        {remembered ? <Tooltip content={workflow.canReturn ? COPY.returnTooltip : COPY.canvasUnavailableTooltip} key="return" side="top">
          <button aria-describedby={destinationId + ' ' + noticeId} aria-disabled={!workflow.canReturn}
            className={quietClassName + ' flex-1 truncate'} onClick={workflow.returnToView} type="button">{COPY.return}</button>
        </Tooltip> : null}
        {/* One element through both states, so remembering a view never drops the focus. */}
        <Tooltip content={rememberTooltip} key="remember" side="top">
          <button aria-disabled={!workflow.canRemember} aria-label={remembered ? COPY.replaceName : COPY.remember}
            className={quietClassName + (remembered ? '' : ' flex-1')} onClick={workflow.remember} ref={rememberRef}
            type="button">{remembered ? COPY.replace : COPY.remember}</button>
        </Tooltip>
        {remembered ? <Tooltip content={COPY.forgetTooltip} key="forget" side="top">
          <button aria-label={COPY.forget} className={forgetClassName} onClick={(event) => {
            forgetHadFocus.current = event.currentTarget.ownerDocument.activeElement === event.currentTarget;
            workflow.forget();
          }} type="button">
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip> : null}
      </div>
      {workflow.memory ? <p className="numeric truncate text-center text-[11px] text-muted" id={destinationId}>
        {navigatorRememberedDestination(workflow.memory)}
      </p> : null}
      <p aria-atomic="true" aria-live="polite" id={noticeId} role="status"
        className={navigatorNoticeNeedsAttention(workflow.notice) ? 'text-[11px] leading-4 text-secondary' : 'sr-only'}>
        <span key={workflow.noticeVersion ? 'a' : 'b'}>{workflow.notice}</span>
      </p>
    </section>
  );
}
