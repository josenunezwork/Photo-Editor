import { ChevronRight } from 'lucide-react';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImageEngineProblemResetAt } from '@/lib/automation/generalImage/engineProblem';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { GeneralImageFailureHelp } from './generalImageFailureHelp';
import { EngineStateMark, engineStateMarkAbsent, engineStateMarkKind } from './EngineStateMark';
import { downloadGeneralImageDiagnostic } from './generalImageDiagnostic';
import { EngineProblemFixRow } from './EngineProblemFixRow';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as COPY } from './generalImageFailureCardCopy';
import { generalImageFailureReassurance, generalImageFailureTone } from './generalImageRecoveryContext';

export type GeneralImageFinishTool = 'heal' | 'clone';

/** Ask's raised card surface; the warning surface only when the photo itself is in question. */
export const NEUTRAL_SURFACE_CLASS = 'rounded border border-border bg-panel-raised p-3';
const WARN_SURFACE_CLASS = 'rounded border border-warn-border bg-warn-surface p-3';
/** A secondary action as quiet text: 28 px on fine pointers, the 44 px floor kept on coarse ones. */
const QUIET_ACTION_CLASS = 'focus-ring inline-flex min-h-7 w-fit items-center rounded px-0.5 text-[12px] leading-4 text-secondary underline-offset-2 transition-colors duration-150 hover:text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

/**
 * Whether a usage limit that stopped the request has yet to lift: the sentence then says to try again at a time and the
 * fix row beside the retry counts down to it, so the retry is disabled until that time passes (a pressable Try Again
 * beside "Back in 47 min" said two things at once). One timer, set for the reset itself; a limit with no known reset
 * never holds the retry.
 */
function useUsageLimitWaiting(view: GeneralImageTaskView): boolean {
  const problem = view.terminalReason === 'provider-unavailable' && view.engineProblem?.kind === 'usage-limit' ? view.engineProblem : null;
  const [now, setNow] = useState(() => Date.now());
  const until = problem ? generalImageEngineProblemResetAt(problem, now) : null;
  useEffect(() => {
    if (until === null) return undefined;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [until]);
  return until !== null;
}

/**
 * A failed or partial request: the sentence that says what happened, then the recovery actions. The result panel reads
 * what happened, what to check, then the actions, so it mounts the two halves apart with `part`; without it the card
 * is one block.
 */
export function GeneralImageFailureCard({ part, view, sentence, help, disabled, retryDisabled, retryDisclosure, retryHold, retryBlockedReason, onRetry, onTryOnDevice, onNewRequest, onKeepAndFinish, checkHistory }: Readonly<{
  part?: 'sentence' | 'actions';
  view: GeneralImageTaskView;
  sentence: string;
  help: GeneralImageFailureHelp | null;
  disabled: boolean;
  retryDisabled: boolean;
  retryDisclosure: string | null;
  retryHold: ReactNode;
  retryBlockedReason: string | null;
  onRetry: () => void;
  onTryOnDevice: () => void;
  onNewRequest: () => void;
  onKeepAndFinish?: (tool: GeneralImageFinishTool) => void;
  checkHistory?: string;
}>) {
  const retryDescriptionId = useId();
  const retry = help?.action === 'try-again';
  const waiting = useUsageLimitWaiting(view) && retry;
  const action = retry ? onRetry : help?.action === 'try-on-device' ? onTryOnDevice : onNewRequest;
  // The reassurance is said only where the state guarantees it, and never twice when the sentence already says it.
  const reassurance = /unchanged|nothing was sent/iu.test(sentence) ? null : generalImageFailureReassurance(view);
  const surface = generalImageFailureTone(view) === 'warn' ? WARN_SURFACE_CLASS : NEUTRAL_SURFACE_CLASS;
  const diagnostic = <button type="button" className={QUIET_ACTION_CLASS} aria-label={COPY.download} title={COPY.downloadMeaning}
    onClick={() => downloadGeneralImageDiagnostic(view)}>{COPY.download}</button>;
  // What happened is the card's one headline, with the mark of its kind of stop beside its first line; the reassurance
  // and any History check sit under it, in the text column, as secondary lines.
  const said = <div className="grid grid-cols-[20px_1fr] gap-x-2.5 gap-y-1">
    <EngineStateMark kind={engineStateMarkKind(view)} absent={engineStateMarkAbsent(view)} className={surface === WARN_SURFACE_CLASS ? 'text-warn' : 'text-secondary'} />
    <p data-general-image-attention="true" role="status" className="col-start-2 min-w-0 break-words text-[13px] font-medium leading-5 text-primary">{sentence}</p>
    {reassurance ? <p data-general-image-failure-reassurance="true" className="col-start-2 min-w-0 break-words text-[12px] leading-4 text-secondary">{reassurance}</p> : null}
    {checkHistory ? <p className="col-start-2 min-w-0 break-words text-[12px] leading-4 text-secondary">{checkHistory}</p> : null}
  </div>;
  const actions = <>
    {retry ? <div id={retryDescriptionId} className="grid gap-1 break-words text-[11px] leading-4 text-secondary">
      {retryHold}
      {retryDisclosure ? <p>{retryDisclosure}</p> : null}
      {retryBlockedReason ? <p>{retryBlockedReason}</p> : null}
    </div> : null}
    {/* One primary action, read last; it carries the accent only when it is the one way forward. Finishing by hand
        stays beside it as quiet text, and the support disclosure waits at the far end of the same row. */}
    <div data-general-image-failure-actions="true" className="flex flex-wrap items-start gap-x-3 gap-y-1">
      {help ? <button type="button" data-general-image-failure-action={help.action} data-general-image-failure-action-look={onKeepAndFinish || waiting ? 'quiet' : 'primary'} className={`${onKeepAndFinish || waiting ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS} group inline-flex items-center gap-1.5`}
        aria-describedby={retry ? retryDescriptionId : undefined} disabled={disabled || (retry && retryDisabled) || waiting} onClick={action}><AskGlyph name={retry ? 'retry' : help.action === 'try-on-device' ? 'onDevice' : 'spark'} size={14} motion="twinkle" className="shrink-0" />{help.actionLabel}</button> : null}
      {view.terminalReason === 'provider-unavailable' && view.engineProblem ? <EngineProblemFixRow problem={view.engineProblem} blocking={false} /> : null}
      {onKeepAndFinish ? <>
        <button type="button" className={QUIET_ACTION_CLASS} disabled={disabled} onClick={() => onKeepAndFinish('heal')}>{COPY.keepAndHeal}</button>
        <button type="button" className={QUIET_ACTION_CLASS} disabled={disabled} onClick={() => onKeepAndFinish('clone')}>{COPY.keepAndClone}</button>
      </> : null}
      {/* The diagnostic is a support file, never a next step, so it always waits behind a closed disclosure. */}
      <details data-general-image-diagnostic-disclosure="true" className="group ml-auto">
        <summary className="focus-ring inline-flex min-h-7 w-fit cursor-pointer list-none items-center gap-1 text-[12px] leading-4 text-secondary hover:text-primary [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:min-h-11">
          <ChevronRight aria-hidden="true" size={12} strokeWidth={1.5} absoluteStrokeWidth className="transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" />{COPY.supportDetails}
        </summary>
        <div className="pt-1">{diagnostic}</div>
      </details>
    </div>
  </>;
  if (part === 'sentence') return <div data-general-image-failure-sentence="true" data-general-image-failure-tone={generalImageFailureTone(view)} className={`grid gap-1 ${surface}`}>{said}</div>;
  return <section aria-label={COPY.title} data-general-image-failure-help={help?.action ?? undefined} className={part === 'actions' ? 'grid gap-2 px-3' : `grid gap-2 ${surface}`}>
    {part === 'actions' ? null : <div className="grid gap-1">{said}</div>}
    {actions}
  </section>;
}
