import { RefreshCw } from 'lucide-react';

import { BusyMark } from '@/ui/primitives/BusyMark';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import type { AutomationJobControlOutcomeRecord } from './automationJobControlOutcomes';
import {
  AUTOMATION_JOB_CONTROL_OUTCOME_COPY,
  automationJobSavedStateTime,
} from './automationJobControlOutcomeCopy';
import { automationJobStatusLabel } from './automationJobsDialogModel';

export function AutomationJobControlOutcome({ outcome, latest = false, pending = false, onCheckSavedState }: {
  readonly outcome: AutomationJobControlOutcomeRecord;
  readonly latest?: boolean;
  readonly pending?: boolean;
  readonly onCheckSavedState?: (jobId: string, jobName: string) => Promise<void>;
}) {
  const acknowledgement = outcome.acknowledgement;
  const inspection = outcome.inspection;
  const saved = inspection?.state;
  const uncertain = acknowledgement?.phase === 'unconfirmed';
  return (
    <section
      aria-busy={acknowledgement?.phase === 'pending' || inspection?.phase === 'pending'}
      aria-label={latest ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.latestHeading : undefined}
      className={`mt-3 rounded-floating p-3 text-[11px] leading-4 ${uncertain ? 'border border-warn-border bg-warn-surface' : 'bg-control-fill'}`}
      data-automation-job-control-outcome={outcome.jobId}
    >
      {latest ? <>
        <h2 className="text-[12px] font-medium text-primary">{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.latestHeading}</h2>
        <p className="mt-1 break-words font-medium text-primary">{outcome.jobName}</p>
      </> : null}
      {acknowledgement ? <p className="mt-1 text-secondary">{acknowledgement.text}</p> : null}
      {inspection ? <p className="mt-2 text-secondary">{inspection.text}</p> : null}
      {inspection && uncertain ? <p className="mt-1 text-secondary">{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.priorUnconfirmed}</p> : null}
      {saved ? <>
        <h3 className="mt-2 font-medium text-primary">{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.savedHeading}</h3>
        <dl className="mt-1 grid gap-x-3 gap-y-1 text-secondary sm:grid-cols-[auto_1fr]">
          <dt>{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.status}</dt><dd>{saved.outcomeLabel ?? automationJobStatusLabel(saved.status)}</dd>
          <dt>{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.control}</dt><dd>{saved.control === 'none'
            ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.noControl : saved.control === 'pause'
              ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.pauseControl : AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelControl}</dd>
          <dt>{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.pinned}</dt><dd>{saved.pinned ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.pinOn : AUTOMATION_JOB_CONTROL_OUTCOME_COPY.pinOff}</dd>
          <dt>{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.startFloor}</dt><dd>{saved.notBeforeAt === null
            ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.noStartFloor : automationJobSavedStateTime(saved.notBeforeAt)}</dd>
          <dt>{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.updated}</dt><dd>{automationJobSavedStateTime(saved.updatedAt)}</dd>
          <dt>{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.acknowledgement}</dt><dd>{saved.attentionReviewedAt === null
            ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.noAcknowledgement : automationJobSavedStateTime(saved.attentionReviewedAt)}</dd>
          <dt>{AUTOMATION_JOB_CONTROL_OUTCOME_COPY.attention}</dt><dd>{saved.needsAttention
            ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.attentionUnresolved : AUTOMATION_JOB_CONTROL_OUTCOME_COPY.attentionResolved}</dd>
        </dl>
      </> : null}
      {onCheckSavedState ? <button
        aria-busy={inspection?.phase === 'pending'}
        className="btn btn-quiet focus-ring mo-press mt-2 inline-flex min-h-11 items-center gap-1 rounded border border-transparent bg-button-fill px-3 text-[11px] font-medium text-primary hover:bg-button-fill-hover"
        disabled={pending}
        onClick={() => void onCheckSavedState(outcome.jobId, outcome.jobName)}
        type="button"
      >
        {inspection?.phase === 'pending' ? <BusyMark />
          : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}
        <SteadyLabel busy={inspection?.phase === 'pending'} rest={AUTOMATION_JOB_CONTROL_OUTCOME_COPY.check} working={AUTOMATION_JOB_CONTROL_OUTCOME_COPY.checking} />
      </button> : null}
    </section>
  );
}
