import { useId, type ReactNode } from 'react';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { GeneralImageFailureHelp } from './generalImageFailureHelp';
import { downloadGeneralImageDiagnostic } from './generalImageDiagnostic';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as COPY } from './generalImageFailureCardCopy';

export type GeneralImageFinishTool = 'heal' | 'clone';

export function GeneralImageFailureCard({ view, sentence, help, disabled, retryDisabled, retryDisclosure, retryHold, retryBlockedReason, onRetry, onTryOnDevice, onNewRequest, onKeepAndFinish, checkHistory, diagnosticInDetails = false }: Readonly<{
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
  /** On a keepable partial draft the diagnostic is a support file, not a next step, so it waits behind a disclosure. */
  diagnosticInDetails?: boolean;
}>) {
  const retryDescriptionId = useId();
  const retry = help?.action === 'try-again';
  const action = retry ? onRetry : help?.action === 'try-on-device' ? onTryOnDevice : onNewRequest;
  const diagnostic = <button type="button" className={ASK_CONTROL_CLASS} aria-label={COPY.download} title={COPY.downloadMeaning}
    onClick={() => downloadGeneralImageDiagnostic(view)}>{COPY.download}</button>;
  return <section aria-label={COPY.title} data-general-image-failure-help={help?.action ?? undefined} className="grid gap-2 rounded border border-warn-border bg-warn-surface p-2">
    <p data-general-image-attention="true" role="status" className="text-[12px] leading-5 text-primary">{sentence}</p>
    {checkHistory ? <p className="text-[12px] leading-5 text-secondary">{checkHistory}</p> : null}
    {retry ? <div id={retryDescriptionId} className="grid gap-1 break-words text-[11px] leading-4 text-secondary">
      {retryHold}
      {retryDisclosure ? <p>{retryDisclosure}</p> : null}
      {retryBlockedReason ? <p>{retryBlockedReason}</p> : null}
    </div> : null}
    {help || onKeepAndFinish || !diagnosticInDetails ? <div className="flex flex-wrap items-center gap-2">
      {help ? <button type="button" data-general-image-failure-action={help.action} className={onKeepAndFinish ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS}
        aria-describedby={retry ? retryDescriptionId : undefined} disabled={disabled || (retry && retryDisabled)} onClick={action}>{help.actionLabel}</button> : null}
      {onKeepAndFinish ? <>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={disabled} onClick={() => onKeepAndFinish('heal')}>{COPY.keepAndHeal}</button>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={disabled} onClick={() => onKeepAndFinish('clone')}>{COPY.keepAndClone}</button>
      </> : null}
      {diagnosticInDetails ? null : diagnostic}
    </div> : null}
    {diagnosticInDetails ? <details data-general-image-diagnostic-disclosure="true">
      <summary className="focus-ring w-fit cursor-pointer text-[11px] leading-4 text-secondary hover:text-primary">{COPY.download}</summary>
      <div className="pt-1.5">{diagnostic}</div>
    </details> : null}
  </section>;
}
