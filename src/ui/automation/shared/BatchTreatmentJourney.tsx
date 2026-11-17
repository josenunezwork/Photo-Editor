import { countNoun } from '@/lib/shell/copyFormat';

export type BatchTreatmentJourneyStep = 'scope' | 'plan' | 'test' | 'run';

export interface BatchTreatmentJourneyProps {
  complete?: boolean;
  workflow?: 'reviewed' | 'recipe';
  current: BatchTreatmentJourneyStep;
  targetCount?: number | null;
  adaptiveEnvelope?: { readonly operations: readonly string[]; readonly maxTargets: number; readonly maxMutationsPerTarget: number } | null;
}

export interface BatchTreatmentJourneyItem {
  id: BatchTreatmentJourneyStep;
  label: string;
  state: 'complete' | 'current' | 'upcoming';
}

const BATCH_TREATMENT_STEPS: readonly Readonly<{
  id: BatchTreatmentJourneyStep;
  label: string;
}>[] = Object.freeze([
  Object.freeze({ id: 'scope', label: 'Scope' }),
  Object.freeze({ id: 'plan', label: 'Plan' }),
  Object.freeze({ id: 'test', label: 'Test & Review' }),
  Object.freeze({ id: 'run', label: 'Run' }),
]);

/**
 * Presentation only. This progress model cannot grant planning, canary,
 * approval, queue, or Jobs authority.
 */
export function batchTreatmentJourneyItems(
  current: BatchTreatmentJourneyStep,
  complete = false,
  workflow: 'reviewed' | 'recipe' = 'reviewed',
): readonly BatchTreatmentJourneyItem[] {
  const steps = workflow === 'recipe' ? BATCH_TREATMENT_STEPS.filter(step => step.id !== 'test') : BATCH_TREATMENT_STEPS;
  const currentIndex = steps.findIndex(
    (step) => step.id === current,
  );
  return Object.freeze(
    steps.map((step, index) =>
      Object.freeze({
        ...step,
        state:
          complete || index < currentIndex
            ? 'complete'
            : index === currentIndex
              ? 'current'
              : 'upcoming',
      }),
    ),
  );
}

function stepClass(state: BatchTreatmentJourneyItem['state']): string {
  if (state === 'current') return 'border-accent bg-accent-surface text-primary';
  if (state === 'complete')
    return 'border-accent-muted bg-accent-surface text-secondary';
  return 'border-border bg-input text-muted';
}

/** A compact, non-interactive progress rail for one Batch Treatment review. */
export function BatchTreatmentJourney({
  complete = false,
  workflow = 'reviewed',
  current,
  targetCount = null,
  adaptiveEnvelope = null,
}: BatchTreatmentJourneyProps) {
  const items = batchTreatmentJourneyItems(current, complete, workflow);
  return (
    <section
      aria-label={
        complete ? 'Batch Treatment complete' : 'Batch Treatment progress'
      }
      className="rounded border border-border bg-panel p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[11px] font-medium text-primary">Batch Treatment</p>
        {targetCount !== null ? (
          <p className="text-[10px] text-secondary">
            {targetCount.toLocaleString()}{' '}
            {targetCount === 1 ? 'target' : 'targets'}
          </p>
        ) : null}
      </div>
      <ol className={`mt-2 grid grid-cols-2 gap-2 text-[11px] ${workflow === 'recipe' ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}>
        {items.map((item, index) => (
          <li
            aria-current={item.state === 'current' ? 'step' : undefined}
            className={`min-w-0 rounded border px-2 py-2 ${stepClass(item.state)}`}
            key={item.id}
          >
            <span aria-hidden="true" className="mr-1 text-[10px]">
              {item.state === 'complete' ? '✓' : index + 1}
            </span>
            <span className="font-medium">{item.label}</span>
            <span className="sr-only">
              {item.state === 'complete'
                ? ', complete'
                : item.state === 'current'
                  ? ', current step'
                  : ', upcoming'}
            </span>
          </li>
        ))}
      </ol>
      {adaptiveEnvelope ? (
        <aside className="mt-3 rounded border border-accent-muted bg-accent-surface p-2 text-[11px] leading-5 text-secondary" aria-label="Adaptive Goal Envelope">
          <p className="font-medium text-primary">Adaptive Goal Envelope</p>
          <p>Local-only resolution: {adaptiveEnvelope.operations.join(', ')}. Up to {countNoun(adaptiveEnvelope.maxTargets, 'target')} and {countNoun(adaptiveEnvelope.maxMutationsPerTarget, 'mutation')} per target.</p>
          <p>Reviewed canary, bounded measurements, resolved parameters, and postconditions are recorded before any target side effect.</p>
        </aside>
      ) : null}
    </section>
  );
}
