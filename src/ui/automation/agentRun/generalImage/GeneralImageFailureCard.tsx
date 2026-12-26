import { ChevronRight } from 'lucide-react';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { useId, type ReactNode } from 'react';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { GeneralImageFailureHelp } from './generalImageFailureHelp';
import { EngineStateMark, engineStateMarkAbsent, engineStateMarkKind } from './EngineStateMark';
import { downloadGeneralImageDiagnostic } from './generalImageDiagnostic';
import { EngineFailureCard } from './EngineProblemFixRow';
import { engineFailureForTask } from './engineFailureView';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as COPY } from './generalImageFailureCardCopy';
import { generalImageFailureReassurance, generalImageFailureTone } from './generalImageRecoveryContext';

export type GeneralImageFinishTool = 'heal' | 'clone';

/** Ask's raised card surface; the warning surface only when the photo itself is in question. */
export const NEUTRAL_SURFACE_CLASS = 'rounded bg-panel-raised p-3';
const WARN_SURFACE_CLASS = 'rounded border border-warn-border bg-warn-surface p-3';
/** A secondary action as quiet text: 28 px on fine pointers, the 44 px floor kept on coarse ones. */
const QUIET_ACTION_CLASS = 'focus-ring inline-flex min-h-7 w-fit items-center rounded px-0.5 text-[12px] leading-4 text-secondary underline-offset-2 transition-colors duration-150 ease-pro hover:text-primary hover:underline disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:no-underline disabled:hover:text-[var(--button-disabled-text)] [@media(pointer:coarse)]:min-h-11';

/**
 * A failed or partial request: the sentence that says what happened, then the recovery actions. The result panel reads
 * what happened, what to check, then the actions, so it mounts the two halves apart with `part`; without it the card
 * is one block.
 */
export function GeneralImageFailureCard({ part, view, sentence, help, disabled, retryDisabled, retryDisclosure, retryHold, retryBlockedReason, onRetry, onTryOnDevice, onNewRequest, longerWay, onKeepAndFinish, checkHistory, engineGone = false, canTryOnDevice = false, onOpenEngineDoor }: Readonly<{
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
  /** After one picture that gave nothing: what the planner's way does and may cost, and its press. */
  longerWay?: Readonly<{ cost: string; onPress: () => void }>;
  onKeepAndFinish?: (tool: GeneralImageFinishTool) => void;
  checkHistory?: string;
  /** The engine this request went to was stopped or replaced since, so what it said of itself is moot and only pairing again helps. */
  engineGone?: boolean;
  /** The request's words can be done on this device, so a usage limit offers that as its quiet second action. */
  canTryOnDevice?: boolean;
  /** The engine door; without one Fix in Image Engine… falls back to desktop Accounts or a connection check. */
  onOpenEngineDoor?: () => void;
}>) {
  const retryDescriptionId = useId();
  const retry = help?.action === 'try-again';
  const stop = onKeepAndFinish || engineGone ? null : engineFailureForTask(view, retry);
  // A draft to keep comes before a used-up plan's wait; the sentence beside it already says when the plan is back.
  const engineFailure = view.directPicture && view.phase === 'unsupported' || stop?.kind === 'usage-limit' && help === null ? null : stop;
  const longer = help?.action === 'longer-way' ? longerWay : undefined;
  // A new scene that did not come needs other words, which Ask's box takes: no button for that here.
  const offered = view.directPicture && help?.action === 'change-request' ? null : help;
  const action = retry ? onRetry : help?.action === 'try-on-device' ? onTryOnDevice : longer ? longer.onPress : onNewRequest;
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
    {longer ? <p id={retryDescriptionId} data-one-picture-longer-way="true" className="break-words text-[12px] leading-4 text-secondary">{longer.cost}</p> : null}
    {/* One primary action, read last; it carries the accent only when it is the one way forward. Finishing by hand
        stays beside it as quiet text, and the support disclosure waits at the far end of the same row. */}
    <div data-general-image-failure-actions="true" className="flex flex-wrap items-start gap-x-3 gap-y-1">
      {offered ? <button type="button" data-general-image-failure-action={offered.action} data-general-image-failure-action-look={onKeepAndFinish || longer ? 'quiet' : 'primary'} className={`${onKeepAndFinish || longer ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS} group inline-flex items-center gap-1.5`}
        aria-describedby={retry || longer ? retryDescriptionId : undefined} disabled={disabled || (retry && retryDisabled)} onClick={action}><AskGlyph name={retry ? 'retry' : offered.action === 'try-on-device' ? 'onDevice' : 'spark'} size={14} motion="twinkle" className="shrink-0" />{offered.actionLabel}</button> : null}
      {onKeepAndFinish ? <>
        <button type="button" className={QUIET_ACTION_CLASS} disabled={disabled} onClick={() => onKeepAndFinish('heal')}>{COPY.keepAndHeal}</button>
        <button type="button" className={QUIET_ACTION_CLASS} disabled={disabled} onClick={() => onKeepAndFinish('clone')}>{COPY.keepAndClone}</button>
      </> : null}
      {/* The diagnostic is a support file, never a next step, so it always waits behind a closed disclosure. */}
      <details data-general-image-diagnostic-disclosure="true" className="group ml-auto">
        <summary className="focus-ring inline-flex min-h-7 w-fit cursor-pointer list-none items-center gap-1.5 rounded px-1.5 text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:min-h-11">
          <ChevronRight aria-hidden="true" size={14} strokeWidth={1.5} absoluteStrokeWidth className="shrink-0 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" />{COPY.supportDetails}
        </summary>
        <div className="pt-1">{diagnostic}</div>
      </details>
    </div>
  </>;
  // An engine failure is one whole card where the sentence goes; its actions live inside it, so the actions slot is empty.
  if (engineFailure) {
    if (part === 'actions') return null;
    return <EngineFailureCard failure={engineFailure} className={surface}
      mark={<EngineStateMark kind={engineStateMarkKind(view)} absent={engineStateMarkAbsent(view)} className={surface === WARN_SURFACE_CLASS ? 'text-warn' : 'text-secondary'} />}
      reassurance={generalImageFailureReassurance(view)} busy={disabled} startRefused={retryDisabled} resend={retry} onDevice={canTryOnDevice}
      consent={retry && (retryHold || retryDisclosure || retryBlockedReason) ? <>{retryHold}{retryDisclosure ? <p>{retryDisclosure}</p> : null}{retryBlockedReason ? <p>{retryBlockedReason}</p> : null}</> : null}
      details={diagnostic} onTryAgain={onRetry} onSendAgain={onRetry} onReword={onNewRequest} onOnDevice={onTryOnDevice} onOpenEngineDoor={onOpenEngineDoor} />;
  }
  if (part === 'sentence') return <div data-general-image-failure-sentence="true" data-general-image-failure-tone={generalImageFailureTone(view)} className={`grid gap-1 ${surface}`}>{said}</div>;
  return <section aria-label={COPY.title} data-general-image-failure-help={help?.action ?? undefined} className={part === 'actions' ? 'grid gap-2 px-3' : `grid gap-2 ${surface}`}>
    {part === 'actions' ? null : <div className="grid gap-1">{said}</div>}
    {actions}
  </section>;
}
