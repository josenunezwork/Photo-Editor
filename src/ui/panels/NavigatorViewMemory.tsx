import { useId } from 'react';

import { Tooltip } from '@/ui/primitives';

import { navigatorRememberedDestination, navigatorViewMemoryCopy } from './navigatorViewMemoryCopy';
import { useNavigatorViewMemory } from './useNavigatorViewMemory';

const buttonClassName = 'focus-ring min-h-7 min-w-0 rounded border border-control bg-input px-2 py-1 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-input aria-disabled:hover:text-secondary [@media(pointer:coarse)]:min-h-[44px]';

export function NavigatorViewMemory() {
  const workflow = useNavigatorViewMemory();
  const titleId = useId();
  const destinationId = useId();
  const noticeId = useId();
  const forgetReasonId = useId();
  const destination = workflow.memory
    ? navigatorRememberedDestination(workflow.memory)
    : navigatorViewMemoryCopy.empty;
  const rememberLabel = workflow.memory ? navigatorViewMemoryCopy.replace : navigatorViewMemoryCopy.remember;
  const rememberTooltip = !workflow.canRemember ? navigatorViewMemoryCopy.unavailableTooltip
    : workflow.memory ? navigatorViewMemoryCopy.replaceTooltip : navigatorViewMemoryCopy.rememberTooltip;
  const returnTooltip = !workflow.memory ? navigatorViewMemoryCopy.noMemoryTooltip
    : !workflow.canReturn ? navigatorViewMemoryCopy.canvasUnavailableTooltip : navigatorViewMemoryCopy.returnTooltip;

  return (
    <section aria-labelledby={titleId} className="grid w-full max-w-[240px] gap-2 rounded border border-border bg-input p-2"
      ref={workflow.hostRef}>
      <h3 className="text-[11px] font-medium text-primary" id={titleId}>{navigatorViewMemoryCopy.title}</h3>
      <p className="numeric break-words text-[11px] text-secondary" id={destinationId}>{destination}</p>
      <div className="grid grid-cols-2 gap-1">
        <Tooltip content={rememberTooltip} side="top">
          <button aria-describedby={destinationId} aria-disabled={!workflow.canRemember} className={buttonClassName}
            onClick={workflow.remember} type="button">{rememberLabel}</button>
        </Tooltip>
        <Tooltip content={returnTooltip} side="top">
          <button aria-describedby={destinationId + ' ' + noticeId} aria-disabled={!workflow.canReturn}
            className={buttonClassName} onClick={workflow.returnToView} type="button">{navigatorViewMemoryCopy.return}</button>
        </Tooltip>
      </div>
      <Tooltip content={workflow.memory ? navigatorViewMemoryCopy.forgetTooltip : navigatorViewMemoryCopy.forgetNoMemory} side="top">
        <button aria-describedby={workflow.memory ? undefined : forgetReasonId} aria-disabled={workflow.memory === null}
          className={buttonClassName} onClick={workflow.forget} type="button">{navigatorViewMemoryCopy.forget}</button>
      </Tooltip>
      {workflow.memory ? null : <span className="sr-only" id={forgetReasonId}>{navigatorViewMemoryCopy.forgetNoMemory}</span>}
      <p className="text-[10px] leading-relaxed text-muted">{navigatorViewMemoryCopy.temporary}</p>
      <p aria-atomic="true" aria-live="polite" className="min-h-[2.5em] text-[11px] text-secondary" id={noticeId} role="status">
        <span key={workflow.noticeVersion ? 'a' : 'b'}>{workflow.notice}</span>
      </p>
    </section>
  );
}
