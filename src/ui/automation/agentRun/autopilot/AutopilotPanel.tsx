import { Sparkles, Square } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';

import { AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP } from '@/lib/automation/agent/agentGoalPreflight';
import { AUTOPILOT_COPY, AUTOPILOT_OPERATION_COPY, AUTOPILOT_STAGE_COPY } from './autopilotCopy';

export type AutopilotAvailabilityV1 = Readonly<{
  /** Name of the current source, or null when the ordinary new-canvas default is used. */
  sourceDocumentName: string | null;
  /** The selected recipient/model label, or null for deterministic local support. */
  providerLabel: string | null;
  /** A concrete setup problem discovered before a task is submitted. */
  unavailableReason: string | null;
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
  readonly run: AutopilotRunStateV1;
  readonly onSubmit: (prompt: string) => void | Promise<void>;
  readonly onStop: () => void;
  readonly onStartAnother: () => void;
  /** Opens the active editable result; omitted when the host has no output route. */
  readonly onViewOutput?: () => void;
  /** Opens reviewed model setup only when preflight has found it unavailable. */
  readonly onConfigureModel?: () => void;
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

/**
 * Presentation only. The parent owns admission, output creation, transport,
 * stop/revocation, and settlement; this component never infers readiness or
 * mints execution authority from a button press.
 */
export function AutopilotPanel({
  availability,
  onConfigureModel,
  onStartAnother,
  onStop,
  onSubmit,
  onViewOutput,
  run,
}: AutopilotPanelProps) {
  const [prompt, setPrompt] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [admissionFailed, setAdmissionFailed] = useState(false);
  const [resumedTerminalKey, setResumedTerminalKey] = useState<string | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const submissionLockedRef = useRef(false);
  const admissionAttemptRef = useRef(0);
  const statusId = useId();
  const promptId = useId();
  const working = run.kind === 'working' || submitting;
  const unavailable = availability.unavailableReason !== null;
  const runTerminalKey = run.kind === 'terminal' ? `${run.outcome}:${run.outputAvailable}` : null;
  const terminal = run.kind === 'terminal' && runTerminalKey !== resumedTerminalKey ? run : null;
  const canSubmit = !terminal && !working && !unavailable && prompt.trim().length > 0;

  useEffect(() => {
    if (run.kind === 'idle') promptRef.current?.focus({ preventScroll: true });
  }, [run.kind]);
  useEffect(() => {
    if (run.kind !== 'terminal') setResumedTerminalKey(null);
  }, [run.kind]);

  const start = (task: string) => {
    if (!task || !canSubmit || submissionLockedRef.current) return;
    const attempt = admissionAttemptRef.current + 1;
    admissionAttemptRef.current = attempt;
    submissionLockedRef.current = true;
    setSubmitting(true);
    setAdmissionFailed(false);
    // Runtime admission may be asynchronous. The local latch makes one
    // gesture one submission even before the parent has rendered working.
    // An admission failure is presented by the owner; never leave a rejected
    // promise unhandled from an event listener.
    Promise.resolve(onSubmit(task)).catch(() => {
      if (admissionAttemptRef.current === attempt) setAdmissionFailed(true);
    }).finally(() => {
      if (admissionAttemptRef.current !== attempt) return;
      submissionLockedRef.current = false;
      setSubmitting(false);
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    start(prompt.trim());
  };
  const onPromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!event.nativeEvent.isComposing && event.keyCode !== 229 && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      start(prompt.trim());
    }
  };

  const sourceText = availability.sourceDocumentName
    ? AUTOPILOT_COPY.outputFromDocument(availability.sourceDocumentName)
    : AUTOPILOT_COPY.outputNewCanvas;
  const status = terminal
    ? terminalMessage(terminal)
    : admissionFailed
    ? AUTOPILOT_COPY.admissionFailed
    : submitting && run.kind !== 'working'
    ? AUTOPILOT_COPY.preparing
    : run.kind === 'working'
    ? run.operation ? `${AUTOPILOT_STAGE_COPY[run.stage]}: ${AUTOPILOT_OPERATION_COPY[run.operation]}` : AUTOPILOT_STAGE_COPY[run.stage]
    : terminal ? terminalMessage(terminal) : null;
  const editTerminalRequest = (clearPrompt: boolean, terminalKey: string) => {
    onStartAnother();
    setResumedTerminalKey(terminalKey);
    if (clearPrompt) setPrompt('');
    setAdmissionFailed(false);
    requestAnimationFrame(() => promptRef.current?.focus({ preventScroll: true }));
  };
  const stop = () => {
    admissionAttemptRef.current += 1;
    submissionLockedRef.current = false;
    setSubmitting(false);
    onStop();
  };
  // An uncertain run that left an output has View Output to go to; one that left nothing had
  // neither, so the action row rendered empty and the only focusable thing left was the
  // disclosure summary. Editing the request only re-arms this form — it starts nothing.
  const recoveryAction = terminal?.outcome === 'created' || terminal?.outcome === 'partial'
    ? { clearPrompt: true, label: AUTOPILOT_COPY.makeAnother }
    : terminal && (terminal.outcome !== 'uncertain' || !terminal.outputAvailable)
    ? { clearPrompt: false, label: AUTOPILOT_COPY.editRequest }
    : null;

  return (
    <section
      aria-label={AUTOPILOT_COPY.title}
      className="border-b border-strong bg-panel p-3"
      data-autopilot-outcome={terminal?.outcome}
      data-autopilot-panel="true"
      data-autopilot-stage={run.kind}
    >
      <div className="flex items-center gap-2">
        <Sparkles aria-hidden="true" className="h-4 w-4 text-accent" />
        <h2 className="text-[13px] font-semibold text-primary">{AUTOPILOT_COPY.title}</h2>
      </div>
      <p className="mt-1 text-[12px] leading-4 text-secondary">{AUTOPILOT_COPY.detailsSummary}</p>
      {status ? <p aria-live="polite" className="mt-3 rounded border border-border bg-input p-2 text-[12px] leading-4 text-secondary" id={statusId} role="status">{status}</p> : null}
      {terminal ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {terminal.outputAvailable && onViewOutput ? <button className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white hover:bg-action-hover" onClick={onViewOutput} type="button">
            {AUTOPILOT_COPY.viewOutput}
          </button> : null}
          {recoveryAction ? <button className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={() => editTerminalRequest(recoveryAction.clearPrompt, runTerminalKey ?? '')} type="button">
            {recoveryAction.label}
          </button> : null}
        </div>
      ) : <form className="mt-3" onSubmit={submit}>
        <label className="block text-[12px] font-medium text-primary" htmlFor={promptId}>
          {AUTOPILOT_COPY.promptLabel}
        </label>
        <textarea
          aria-describedby={status ? statusId : undefined}
          className="focus-ring mt-1 min-h-20 w-full resize-y rounded border border-control bg-input p-2 text-[13px] text-primary placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60"
          disabled={unavailable}
          data-autopilot-prompt="true"
          id={promptId}
          onChange={event => setPrompt(event.target.value)}
          onKeyDown={onPromptKeyDown}
          placeholder={AUTOPILOT_COPY.promptPlaceholder}
          readOnly={working}
          ref={promptRef}
          maxLength={AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}
          value={prompt}
        />
        {prompt.length > 0 ? <p className="mt-1 text-right text-[11px] tabular-nums text-muted">{AUTOPILOT_COPY.characterCount(prompt.length, AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP)}</p> : null}
        {unavailable ? <div className="mt-2 rounded border border-warn-border bg-warn-surface p-2 text-[12px] leading-4 text-primary" role="status">
          <p>{availability.unavailableReason}</p>
          {onConfigureModel ? <button className="focus-ring mt-2 min-h-11 rounded border border-border bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={onConfigureModel} type="button">{AUTOPILOT_COPY.configureModel}</button> : null}
        </div> : null}
        <div className="mt-2 space-y-1 rounded border border-border bg-input p-2 text-[12px] leading-4 text-secondary">
          <p className="break-words"><span className="font-medium text-primary">{AUTOPILOT_COPY.sourcePrefix}</span> {sourceText}</p>
          <p className="break-words"><span className="font-medium text-primary">{AUTOPILOT_COPY.providerPrefix}</span> {availability.providerLabel ?? AUTOPILOT_COPY.noConfiguredModel}.</p>
          {availability.providerLabel ? <><p className="break-words"><span className="font-medium text-primary">{AUTOPILOT_COPY.sharingPrefix}</span> {AUTOPILOT_COPY.providerSharing}</p><p><span className="font-medium text-primary">{AUTOPILOT_COPY.limitPrefix}</span> {AUTOPILOT_COPY.providerLimits}</p></> : null}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {working ? (
            <button className="focus-ring inline-flex min-h-11 items-center justify-center gap-2 rounded border border-border bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={stop} type="button">
              <Square aria-hidden="true" className="h-3.5 w-3.5" />{AUTOPILOT_COPY.stop}
            </button>
          ) : (
            <button className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45" data-agent-run-primary-action="true" disabled={!canSubmit} type="submit">
              {AUTOPILOT_COPY.makeIt}
            </button>
          )}
        </div>
      </form>}
      <details className="mt-3 rounded border border-border bg-input p-2" onToggle={event => setDetailsOpen(event.currentTarget.open)} open={detailsOpen}>
        <summary className="focus-ring min-h-11 cursor-pointer py-2 text-[12px] font-medium text-primary">{AUTOPILOT_COPY.details}</summary>
        <div className="space-y-2 pb-1 text-[12px] leading-4 text-secondary">
          <p>{sourceText}</p>
          <p>{AUTOPILOT_COPY.capabilityExamples}</p>
          <p>{AUTOPILOT_COPY.boundary}</p>
        </div>
      </details>
    </section>
  );
}
