import { CheckCircle2, CircleAlert, CircleStop, Square, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import {
  AUTOPILOT_BLOCKER_DESCRIPTION_ID,
  AUTOPILOT_COPY,
  AUTOPILOT_OPERATION_COPY,
  AUTOPILOT_OUTPUT_DESCRIPTION_ID,
  AUTOPILOT_PREREQUISITE_ACTION_COPY,
  AUTOPILOT_STAGE_COPY,
} from './autopilotCopy';

export type AutopilotAvailabilityV1 = Readonly<{
  /** Name of the current source, or null when the ordinary new-canvas default is used. */
  sourceDocumentName: string | null;
  /** The selected recipient/model label, or null for deterministic local support. */
  providerLabel: string | null;
  /** A concrete setup problem discovered before a task is submitted. */
  unavailableReason: string | null;
}>;

export type AutopilotPrerequisiteActionV1 = Readonly<{
  readonly kind: 'document' | 'project';
  /** Navigation only. It never creates, persists, admits, or starts a run. */
  readonly onOpen: () => void;
}>;

export type AutopilotWorkingStageV1 =
  | 'preparing-output'
  | 'interpreting-task'
  | 'requesting-model'
  | 'applying-edit'
  | 'checking-output';

export type AutopilotOperationV1 =
  | 'inspect-document'
  | 'apply-adjustment'
  | 'apply-look'
  | 'edit-layer'
  | 'update-selection'
  | 'transform-layer'
  | 'create-text'
  | 'resize-canvas'
  | 'verify-output';

export type AutopilotTerminalOutcomeV1 =
  | 'created'
  | 'partial'
  | 'unsupported'
  | 'stopped'
  | 'budget'
  | 'failed'
  | 'uncertain';

export type AutopilotRunStateV1 =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'working'; stage: AutopilotWorkingStageV1; operation: AutopilotOperationV1 | null }>
  | Readonly<{ kind: 'terminal'; outcome: 'created' | 'partial'; outputAvailable: true }>
  | Readonly<{
      kind: 'terminal';
      outcome: Exclude<AutopilotTerminalOutcomeV1, 'created' | 'partial'>;
      outputAvailable: boolean;
    }>;

export interface AutopilotPanelProps {
  readonly availability: AutopilotAvailabilityV1;
  /**
   * OAS M4 (ADR 0088, decision 9) — the disclosure's Output sentence, derived
   * from the rung by `agentIntakeOutputLineV1` in the host. It is a prop and
   * not a local expression because only the host knows what the pace, the
   * marked region and the admitted step list currently say.
   */
  readonly outputLine: string;
  readonly run: AutopilotRunStateV1;
  /** The host's admission latch: one gesture, one submission, before `working`. */
  readonly submitting: boolean;
  /** The host's admission rejected; the intake is re-armed and nothing started. */
  readonly admissionFailed: boolean;
  readonly onStop: () => void;
  /**
   * Dismiss a settled result and re-arm the one prompt. `clearPrompt` is the
   * difference between Make Another (a finished result: start from an empty
   * prompt) and Edit Request (an unfinished one: keep what was typed). The
   * host owns both, because the prompt is the goal field beside this panel.
   */
  readonly onStartAnother: (clearPrompt: boolean) => void;
  /** Opens the active editable result; omitted when the host has no output route. */
  readonly onViewOutput?: () => void;
  /** Focuses the existing run-source control on this same surface. */
  readonly onConfigureModel?: () => void;
  /** Optional host-derived navigation for a known missing local prerequisite. */
  readonly prerequisiteAction?: AutopilotPrerequisiteActionV1;
  /** The intake renders this same blocker beside Make It when a local route can fix it there. */
  readonly showAvailabilityBlocker?: boolean;
}

export function AutopilotAvailabilityBlocker({
  availability,
  onConfigureModel,
  prerequisiteAction,
}: Pick<AutopilotPanelProps, 'availability' | 'onConfigureModel' | 'prerequisiteAction'>) {
  if (availability.unavailableReason === null) return null;
  return <div className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-4 text-primary" id={AUTOPILOT_BLOCKER_DESCRIPTION_ID} role="status">
    <p>{availability.unavailableReason}</p>
    {onConfigureModel ? <button className="focus-ring mt-2 min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={onConfigureModel} type="button">{AUTOPILOT_COPY.configureModel}</button> : null}
    {prerequisiteAction ? <button className="focus-ring mt-2 min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover" data-autopilot-prerequisite-action={prerequisiteAction.kind} onClick={prerequisiteAction.onOpen} type="button">{AUTOPILOT_PREREQUISITE_ACTION_COPY[prerequisiteAction.kind]}</button> : null}
  </div>;
}

function terminalMessage(run: Extract<AutopilotRunStateV1, { kind: 'terminal' }>): string {
  switch (run.outcome) {
    case 'created': return AUTOPILOT_COPY.created;
    case 'partial': return AUTOPILOT_COPY.partial;
    case 'unsupported': return AUTOPILOT_COPY.unsupported;
    case 'stopped': return run.outputAvailable ? AUTOPILOT_COPY.stoppedWithOutput : AUTOPILOT_COPY.stoppedBeforeOutput;
    case 'budget': return run.outputAvailable ? AUTOPILOT_COPY.budget : AUTOPILOT_COPY.budgetBeforeOutput;
    case 'uncertain': return run.outputAvailable ? AUTOPILOT_COPY.uncertain : AUTOPILOT_COPY.uncertainBeforeOutput;
    case 'failed': return run.outputAvailable ? AUTOPILOT_COPY.failedWithOutput : AUTOPILOT_COPY.failedWithoutOutput;
  }
}

function terminalPresentation(outcome: AutopilotTerminalOutcomeV1): Readonly<{
  Icon: LucideIcon;
  className: string;
  iconClassName: string;
}> {
  switch (outcome) {
    case 'created':
      return { Icon: CheckCircle2, className: 'border-success-border bg-success-surface', iconClassName: 'text-success' };
    case 'failed':
      return { Icon: CircleAlert, className: 'border-danger bg-danger-surface', iconClassName: 'text-danger' };
    case 'stopped':
      return { Icon: CircleStop, className: 'border-border bg-panel-raised', iconClassName: 'text-muted' };
    case 'partial':
    case 'unsupported':
    case 'budget':
    case 'uncertain':
      return { Icon: CircleAlert, className: 'border-warn-border bg-warn-surface', iconClassName: 'text-warn' };
  }
}

/**
 * OAS M4 (ADR 0088, root's decisions 7 and 16) — the one intake's SECOND HALF.
 *
 * This component used to be the whole of a second intake: its own textarea,
 * its own character cap, its own Make It and its own submission latch, on the
 * far side of a posture ternary from the reviewed goal field. Decision 7 keeps
 * one prompt — the reviewed goal field — and this panel keeps everything that
 * describes and settles a run beside it: the run's status line, the bounded
 * disclosure (Output / Model / Shares / Limit), Stop while work is factual,
 * the terminal block, and "What this authorizes".
 *
 * The seat that starts a run is NOT here. Exactly one intake element carries
 * `data-agent-run-primary-action` (decision 16) and it lives in the intake
 * region beside the goal field, where the rung it dispatches on is derived.
 *
 * Presentation only, as before. The parent owns admission, output creation,
 * transport, stop/revocation and settlement; this component never infers
 * readiness or mints execution authority from a button press.
 */
export function AutopilotPanel({
  admissionFailed,
  availability,
  onConfigureModel,
  onStartAnother,
  onStop,
  onViewOutput,
  outputLine,
  prerequisiteAction,
  run,
  showAvailabilityBlocker = true,
  submitting,
}: AutopilotPanelProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [resumedTerminalKey, setResumedTerminalKey] = useState<string | null>(null);
  const statusId = useId();
  const terminalStatusRef = useRef<HTMLParagraphElement>(null);
  const stopFocusPendingRef = useRef(false);
  const working = run.kind === 'working' || submitting;
  const unavailable = availability.unavailableReason !== null;
  const runTerminalKey = run.kind === 'terminal' ? `${run.outcome}:${run.outputAvailable}` : null;
  const terminal = run.kind === 'terminal' && runTerminalKey !== resumedTerminalKey ? run : null;
  const terminalStyle = terminal === null ? null : terminalPresentation(terminal.outcome);

  useEffect(() => {
    if (run.kind !== 'terminal') setResumedTerminalKey(null);
  }, [run.kind]);

  useEffect(() => {
    if (!stopFocusPendingRef.current || run.kind !== 'terminal') return;
    stopFocusPendingRef.current = false;
    // Stop removes its own control. Move focus only when that removal left the
    // document body active; a later user or modal focus decision always wins.
    if (document.activeElement === document.body) terminalStatusRef.current?.focus();
  }, [run.kind]);

  const status = terminal
    ? terminalMessage(terminal)
    : admissionFailed
    ? AUTOPILOT_COPY.admissionFailed
    : submitting && run.kind !== 'working'
    ? AUTOPILOT_COPY.preparing
    : run.kind === 'working'
    ? run.operation ? `${AUTOPILOT_STAGE_COPY[run.stage]}: ${AUTOPILOT_OPERATION_COPY[run.operation]}` : AUTOPILOT_STAGE_COPY[run.stage]
    : null;
  const editTerminalRequest = (clearPrompt: boolean, terminalKey: string) => {
    setResumedTerminalKey(terminalKey);
    onStartAnother(clearPrompt);
  };
  // An uncertain run that left an output has View Output to go to; one that left nothing had
  // neither, so the action row rendered empty and the only focusable thing left was the
  // disclosure summary. Editing the request only re-arms the one prompt — it starts nothing.
  const recoveryAction = terminal?.outcome === 'created' || terminal?.outcome === 'partial'
    ? { clearPrompt: true, label: AUTOPILOT_COPY.makeAnother }
    : terminal && (terminal.outcome !== 'uncertain' || !terminal.outputAvailable)
    ? { clearPrompt: false, label: AUTOPILOT_COPY.editRequest }
    : null;

  return (
    <section
      aria-label={AUTOPILOT_COPY.disclosureLabel}
      className="grid gap-2"
      data-autopilot-outcome={terminal?.outcome}
      data-autopilot-panel="true"
      data-autopilot-stage={run.kind}
    >
      {/*
        OAS M6 (root's review, findings 3 and 7) — no visible title: the word
        named a place again. This is the seat's own disclosure, directly under
        it; the section keeps an accessible name and nothing else.
      */}
      {terminal ? (
        <div className={`grid gap-2 rounded border p-2 ${terminalStyle?.className ?? ''}`} data-autopilot-result-card="true">
          <div className="flex gap-2">
            {terminalStyle ? <terminalStyle.Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${terminalStyle.iconClassName}`} /> : null}
            <p aria-live="polite" className="text-[12px] leading-4 text-primary outline-none" id={statusId} ref={terminalStatusRef} role="status" tabIndex={-1}>{status}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {terminal.outputAvailable && onViewOutput ? <button className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white hover:bg-action-hover" onClick={onViewOutput} type="button">
              {AUTOPILOT_COPY.viewOutput}
            </button> : null}
            {recoveryAction ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={() => editTerminalRequest(recoveryAction.clearPrompt, runTerminalKey ?? '')} type="button">
              {recoveryAction.label}
            </button> : null}
          </div>
        </div>
      ) : <>
        {status ? <p aria-live="polite" className="rounded border border-border bg-input p-2 text-[12px] leading-4 text-secondary" id={statusId} role="status">{status}</p> : null}
        {unavailable && showAvailabilityBlocker ? <AutopilotAvailabilityBlocker availability={availability} onConfigureModel={onConfigureModel} prerequisiteAction={run.kind === 'idle' && !submitting ? prerequisiteAction : undefined} /> : null}
        <div className="space-y-1 rounded border border-border bg-input p-2 text-[12px] leading-4 text-secondary">
          <p className="break-words" id={AUTOPILOT_OUTPUT_DESCRIPTION_ID}><span className="font-medium text-primary">{AUTOPILOT_COPY.sourcePrefix}</span> {outputLine}</p>
          {availability.providerLabel ? <p className="break-words"><span className="font-medium text-primary">{AUTOPILOT_COPY.providerPrefix}</span> {availability.providerLabel}.</p> : <p className="break-words"><span className="font-medium text-primary">{AUTOPILOT_COPY.localProcessingPrefix}</span> {AUTOPILOT_COPY.localProcessing}</p>}
          {availability.providerLabel ? <><p className="break-words"><span className="font-medium text-primary">{AUTOPILOT_COPY.sharingPrefix}</span> {AUTOPILOT_COPY.providerSharing}</p><p><span className="font-medium text-primary">{AUTOPILOT_COPY.limitPrefix}</span> {AUTOPILOT_COPY.providerLimits}</p></> : null}
        </div>
        {working ? (
          <div className="flex flex-wrap gap-2">
            <button className="focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded border border-border bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={() => { stopFocusPendingRef.current = true; onStop(); }} type="button">
              <Square aria-hidden="true" className="h-3.5 w-3.5" />{AUTOPILOT_COPY.stop}
            </button>
          </div>
        ) : null}
      </>}
      <details className="rounded border border-border bg-input p-2" onToggle={event => setDetailsOpen(event.currentTarget.open)} open={detailsOpen}>
        <summary className="focus-ring min-h-11 cursor-pointer py-2 text-[12px] font-medium text-primary">{AUTOPILOT_COPY.details}</summary>
        <div className="space-y-2 pb-1 text-[12px] leading-4 text-secondary">
          {terminal ? <p className="break-words"><span className="font-medium text-primary">{AUTOPILOT_COPY.requestedOutputPrefix}</span> <span id={AUTOPILOT_OUTPUT_DESCRIPTION_ID}>{outputLine}</span></p> : null}
          <p>{AUTOPILOT_COPY.capabilityExamples}</p>
          <p>{AUTOPILOT_COPY.boundary}</p>
        </div>
      </details>
    </section>
  );
}
