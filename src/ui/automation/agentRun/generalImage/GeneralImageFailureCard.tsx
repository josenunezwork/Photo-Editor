import { useId, type ReactNode } from 'react';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { GeneralImageFailureHelp } from './generalImageFailureHelp';
import { downloadGeneralImageDiagnostic } from './generalImageDiagnostic';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as COPY } from './generalImageFailureCardCopy';

export type GeneralImageFinishTool = 'heal' | 'clone';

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
  const action = retry ? onRetry : help?.action === 'try-on-device' ? onTryOnDevice : onNewRequest;
  const diagnostic = <button type="button" className={ASK_CONTROL_CLASS} aria-label={COPY.download} title={COPY.downloadMeaning}
    onClick={() => downloadGeneralImageDiagnostic(view)}>{COPY.download}</button>;
  const said = <>
    <p data-general-image-attention="true" role="status" className="text-[12px] leading-5 text-primary">{sentence}</p>
    {checkHistory ? <p className="text-[12px] leading-5 text-secondary">{checkHistory}</p> : null}
  </>;
  const actions = <>
    {retry ? <div id={retryDescriptionId} className="grid gap-1 break-words text-[11px] leading-4 text-secondary">
      {retryHold}
      {retryDisclosure ? <p>{retryDisclosure}</p> : null}
      {retryBlockedReason ? <p>{retryBlockedReason}</p> : null}
    </div> : null}
    {/* The recovery action is read last; it carries the accent only when it is the one way forward. */}
    {help || onKeepAndFinish ? <div className="flex flex-wrap items-center gap-2">
      {onKeepAndFinish ? <>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={disabled} onClick={() => onKeepAndFinish('heal')}>{COPY.keepAndHeal}</button>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={disabled} onClick={() => onKeepAndFinish('clone')}>{COPY.keepAndClone}</button>
      </> : null}
      {help ? <button type="button" data-general-image-failure-action={help.action} className={onKeepAndFinish ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS}
        aria-describedby={retry ? retryDescriptionId : undefined} disabled={disabled || (retry && retryDisabled)} onClick={action}>{help.actionLabel}</button> : null}
    </div> : null}
    {/* The diagnostic is a support file, never a next step, so it always waits behind a closed disclosure. */}
    <details data-general-image-diagnostic-disclosure="true">
      <summary className="focus-ring w-fit cursor-pointer text-[11px] leading-4 text-secondary hover:text-primary">{COPY.supportDetails}</summary>
      <div className="pt-1.5">{diagnostic}</div>
    </details>
  </>;
  if (part === 'sentence') return <div data-general-image-failure-sentence="true" className="grid gap-2 rounded border border-warn-border bg-warn-surface p-2">{said}</div>;
  return <section aria-label={COPY.title} data-general-image-failure-help={help?.action ?? undefined} className={part === 'actions' ? 'grid gap-2' : 'grid gap-2 rounded border border-warn-border bg-warn-surface p-2'}>
    {part === 'actions' ? null : said}
    {actions}
  </section>;
}
