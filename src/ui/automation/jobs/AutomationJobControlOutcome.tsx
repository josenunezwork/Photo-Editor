import type { CSSProperties } from 'react';
import { RefreshCw } from 'lucide-react';

import { EnergyMark } from '@/ui/primitives/energyEdge';
import { energyView, type EnergyView } from '@/ui/primitives/energy';

import type { AutomationJobControlOutcomeRecord } from './automationJobControlOutcomes';
import {
  AUTOMATION_JOB_CONTROL_OUTCOME_COPY,
  automationJobSavedStateTime,
} from './automationJobControlOutcomeCopy';
import { automationJobStatusLabel } from './automationJobsViewModel';

const BUSY_VIEW = energyView('working');
/** Batch work is not Ask's: the mark takes the accent, never the Ask hue, and reads at 14 px or scaled to `size`. */
const ACCENT_HUE = { '--ask': 'var(--accent)' } as CSSProperties;
/** On a filled action button the accent would vanish into the fill, so the mark is white there. */
const FILL_HUE = { '--ask': '#fff', '--border-control': 'rgba(255,255,255,0.35)' } as CSSProperties;

/** The neutral waiting mark for jobs and export: a still ring with an orbiting comet, or a filling ring when `progress` is known. */
export function BusyMark({ size = 14, progress = null, onFill = false }: Readonly<{ size?: number; progress?: number | null; onFill?: boolean }>) {
  const hue = onFill ? FILL_HUE : ACCENT_HUE;
  const view: EnergyView = progress === null ? BUSY_VIEW : energyView('working', progress);
  return <span aria-hidden="true" data-busy-mark={progress === null ? 'unknown' : 'known'} className="inline-flex shrink-0 items-center justify-center"
    style={size === 14 ? hue : { ...hue, width: size, height: size }}>
    <span className="inline-flex" style={size === 14 ? undefined : { transform: `scale(${String(size / 14)})` }}><EnergyMark view={view} ask={false} /></span>
  </span>;
}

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
      className={`mt-3 rounded border p-3 text-[11px] leading-4 ${uncertain ? 'border-warn-border bg-warn-surface' : 'border-border bg-input'}`}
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
        className="focus-ring mt-2 inline-flex min-h-11 items-center gap-1 rounded border border-border bg-panel px-3 text-[11px] text-primary hover:bg-hover"
        disabled={pending}
        onClick={() => void onCheckSavedState(outcome.jobId, outcome.jobName)}
        type="button"
      >
        {inspection?.phase === 'pending' ? <BusyMark />
          : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}
        {inspection?.phase === 'pending' ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.checking : AUTOMATION_JOB_CONTROL_OUTCOME_COPY.check}
      </button> : null}
    </section>
  );
}
