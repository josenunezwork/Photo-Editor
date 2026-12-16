import { useId } from 'react';

import { Trash2 } from 'lucide-react';

import { Tooltip } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { navigatorRememberedDestination, navigatorViewMemoryCopy } from './navigatorViewMemoryCopy';
import { useNavigatorViewMemory } from './useNavigatorViewMemory';

const buttonBase = 'focus-ring min-h-7 min-w-0 rounded px-2 py-1 text-[11px] font-medium transition-colors duration-150 ease-pro aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-[44px]';
const primaryClassName = buttonBase + ' bg-accent-surface text-accent hover:brightness-95 aria-disabled:hover:brightness-100';
const quietClassName = buttonBase + ' bg-control-fill-hover text-secondary hover:text-primary aria-disabled:hover:text-secondary';
const forgetClassName = 'focus-ring inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted [@media(pointer:coarse)]:h-[44px] [@media(pointer:coarse)]:w-[44px]';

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
  const rememberName = workflow.memory ? navigatorViewMemoryCopy.replaceName : navigatorViewMemoryCopy.remember;
  const rememberTooltip = !workflow.canRemember ? navigatorViewMemoryCopy.unavailableTooltip
    : workflow.memory ? navigatorViewMemoryCopy.replaceTooltip : navigatorViewMemoryCopy.rememberTooltip;
  const returnTooltip = !workflow.memory ? navigatorViewMemoryCopy.noMemoryTooltip
    : !workflow.canReturn ? navigatorViewMemoryCopy.canvasUnavailableTooltip : navigatorViewMemoryCopy.returnTooltip;

  return (
    <section aria-labelledby={titleId} className="grid w-full max-w-[240px] gap-2 rounded-floating bg-control-fill p-2.5"
      ref={workflow.hostRef}>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h3 className={'truncate ' + DIALOG_SECTION_LABEL_CLASS} id={titleId}>{navigatorViewMemoryCopy.title}</h3>
        <Tooltip content={workflow.memory ? navigatorViewMemoryCopy.forgetTooltip : navigatorViewMemoryCopy.forgetNoMemory} side="top">
          <button aria-describedby={workflow.memory ? undefined : forgetReasonId} aria-disabled={workflow.memory === null}
            aria-label={navigatorViewMemoryCopy.forget} className={forgetClassName} onClick={workflow.forget} type="button">
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      </div>
      <p className="numeric break-words text-[11px] text-secondary" id={destinationId}>{destination}</p>
      <div className="grid grid-cols-2 gap-1">
        <Tooltip content={rememberTooltip} side="top">
          <button aria-describedby={destinationId} aria-disabled={!workflow.canRemember}
            aria-label={rememberName} className={primaryClassName} onClick={workflow.remember}
            type="button">{rememberLabel}</button>
        </Tooltip>
        <Tooltip content={returnTooltip} side="top">
          <button aria-describedby={destinationId + ' ' + noticeId} aria-disabled={!workflow.canReturn}
            className={quietClassName} onClick={workflow.returnToView} type="button">{navigatorViewMemoryCopy.return}</button>
        </Tooltip>
      </div>
      {workflow.memory ? null : <span className="sr-only" id={forgetReasonId}>{navigatorViewMemoryCopy.forgetNoMemory}</span>}
      <p className="text-[11px] leading-relaxed text-muted">{navigatorViewMemoryCopy.temporary}</p>
      <p aria-atomic="true" aria-live="polite" className="min-h-[2.5em] text-[11px] text-secondary" id={noticeId} role="status">
        <span key={workflow.noticeVersion ? 'a' : 'b'}>{workflow.notice}</span>
      </p>
    </section>
  );
}
