import type { InteractiveRecoveryOutcome } from '@/ui/automation/agentRun/hooks/useInteractiveRecoveryOutcome';

import {
  INTERACTIVE_RECOVERY_OUTCOME_COPY,
  INTERACTIVE_RECOVERY_OUTCOME_DESCRIPTION,
} from './interactiveRecoveryOutcomeCopy';

interface InteractiveRecoveryOutcomeNoticeProps {
  readonly outcome: InteractiveRecoveryOutcome | null;
  readonly onShowSavedJob: (expected: InteractiveRecoveryOutcome) => boolean;
  readonly onDismiss: (expected: InteractiveRecoveryOutcome) => boolean;
  readonly presentation: 'boxed' | 'workspace';
}

function focusOutsideRecoveryNotice(button: HTMLButtonElement) {
  const notice = button.closest('section');
  const host = notice?.closest('[data-automation-workspace-host="true"]');
  // Ordinary intake and Ask resolve a visible native control at explicit
  // retirement, without retaining an opener or queuing focus across a change.
  const controls = host?.querySelectorAll<HTMLElement>('textarea, input, button, [tabindex="0"]');
  if (!controls) return;
  for (const control of controls) {
    if (
      notice?.contains(control) ||
      control.matches(':disabled, [aria-disabled="true"]') ||
      control.closest('[hidden], [inert], [aria-hidden="true"]') ||
      control.getClientRects().length === 0
    ) continue;
    control.focus();
    break;
  }
}

/** Historical recovery evidence; its controls only navigate or dismiss. */
export function InteractiveRecoveryOutcomeNotice({
  outcome,
  onShowSavedJob,
  onDismiss,
  presentation,
}: InteractiveRecoveryOutcomeNoticeProps) {
  if (outcome === null) return null;
  return (
    <section
      aria-label={INTERACTIVE_RECOVERY_OUTCOME_COPY.title}
      className={`rounded border border-warn-border bg-warn-surface p-3 text-[12px] leading-4 text-secondary ${presentation === 'workspace' ? 'mx-4 mt-3' : 'mt-2'}`}
    >
      <p className="font-medium text-primary">
        {INTERACTIVE_RECOVERY_OUTCOME_COPY.title}
      </p>
      <p className="mt-1" role="status" aria-atomic="true">
        {INTERACTIVE_RECOVERY_OUTCOME_DESCRIPTION[outcome.code]}
      </p>
      <p className="mt-1">{INTERACTIVE_RECOVERY_OUTCOME_COPY.navigation}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          className="focus-ring min-h-11 rounded border border-border-control bg-panel px-3 text-primary transition-colors hover:bg-hover"
          onClick={(event) => {
            if (onShowSavedJob(outcome)) focusOutsideRecoveryNotice(event.currentTarget);
          }}
          type="button"
        >
          {INTERACTIVE_RECOVERY_OUTCOME_COPY.showSavedJob}
        </button>
        <button
          className="focus-ring min-h-11 rounded border border-border-control px-3 text-primary transition-colors hover:bg-hover"
          onClick={(event) => {
            if (!onDismiss(outcome)) return;
            focusOutsideRecoveryNotice(event.currentTarget);
          }}
          type="button"
        >
          {INTERACTIVE_RECOVERY_OUTCOME_COPY.dismiss}
        </button>
      </div>
    </section>
  );
}
