import { Check, Undo2 } from 'lucide-react';

import { AgentDiffViewer } from '../AgentDiffViewer';
import { OutcomeVerdictBadge } from './OutcomeVerdictBadge';
import type { DeferredMilestoneResult } from './types';

/**
 * ADR 0010 milestone gate: the already-committed, allowlisted reversible edits
 * whose exact human review was deferred to this milestone. Each card shows only
 * locally derived before/after evidence and the advisory outcome verdict; the
 * Keep/Undo decision itself stays with the workspace, which re-verifies the
 * exact document + history fences before it acts.
 *
 * Presentation only. The list never keeps, reverts, or authorizes anything and
 * holds no run, consent, or execution authority of its own. Cards render newest
 * first because undo is only provable newest first.
 *
 * IMP30 lane D presentation. The run is stopped waiting on a person, so the
 * section wears the foundation's waiting-on-the-operator treatment: a full
 * accent border (the pre-IMP30 `border-accent/40` emitted no CSS at all —
 * Tailwind cannot put an opacity modifier on a bare `var(--accent)` — so the
 * card had been rendering a default grey border). Within each card the two
 * answers no longer read as a matched pair: Keep Edit stays the accent primary
 * because keeping changes nothing, and Undo Edit — which discards an applied
 * edit — gains the destructive border, glyph, and focus ring while staying at
 * secondary weight, so it is unmistakable without becoming the eye's default.
 * Its label stays `--text-primary` per this codebase's danger-card rule:
 * `--danger` is only 3.39:1 as text on the dark panel.
 */
export function DeferredMilestoneReview({
  onKeep,
  onUndo,
  results,
}: {
  readonly onKeep: (card: DeferredMilestoneResult) => void;
  readonly onUndo: (card: DeferredMilestoneResult) => void;
  readonly results: readonly DeferredMilestoneResult[];
}) {
  return (
    <section
      aria-label="Milestone review"
      className="mt-3 rounded border border-accent bg-panel p-4"
    >
      <h3 className="text-[13px] font-medium text-primary">
        Milestone Review — Deferred Edits
      </h3>
      <p className="mt-2 text-[12px] leading-5 text-secondary">
        These allowlisted non-destructive edits were applied with their
        checkpoints and journal receipts, and their exact review was
        deferred to this milestone. Keep or undo each edit before this
        run can finish. Undo works newest first.
      </p>
      <ol className="mt-3 space-y-3">
        {[...results].reverse().map((card) => (
          <li
            className="rounded border border-border bg-panel-raised p-3"
            key={card.key}
          >
            <p className="text-[13px] font-medium leading-5 text-primary">
              Turn {card.turn} · {card.title}
            </p>
            {card.beforeDataUrl && card.afterDataUrl ? (
              <div className="mt-3 min-w-0">
                <AgentDiffViewer
                  afterDataUrl={card.afterDataUrl}
                  beforeDataUrl={card.beforeDataUrl}
                  heatmapDataUrl={card.diff.heatmapDataUrl}
                  parameterDeltas={card.diff.parameterDeltas}
                  {...(typeof card.diff.width === 'number' &&
                  typeof card.diff.height === 'number'
                    ? {
                        height: card.diff.height,
                        width: card.diff.width,
                      }
                    : {})}
                />
              </div>
            ) : (
              <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2">
                {card.beforeDataUrl ? (
                  <img
                    alt="Before local edit"
                    className="aspect-video w-full rounded border border-border object-contain"
                    src={card.beforeDataUrl}
                  />
                ) : null}
                {card.afterDataUrl ? (
                  <img
                    alt="After local edit"
                    className="aspect-video w-full rounded border border-border object-contain"
                    src={card.afterDataUrl}
                  />
                ) : null}
              </div>
            )}
            {card.verdict ? (
              <OutcomeVerdictBadge evaluation={card.verdict} />
            ) : null}
            {card.verdict?.verdict === 'fail' ? (
              /*
               * IMP35 (slate 3.2, copy-only form). Words only, deliberately:
               * the salience flip — making Undo visually primary on a fail
               * card — was REJECTED in the slate's Owner decisions, because
               * promoting the advisory badge through visual hierarchy would
               * grant it de facto authority the manual explicitly denies it
               * (a verdict measures the claim, not the picture). Keep Edit
               * stays the accent primary below. Do not "fix" this.
               */
              <p
                className="mt-2 text-[12px] leading-5 text-secondary"
                data-testid="agent-run-milestone-fail-advice"
              >
                Undo is the recommended answer for this card.
              </p>
            ) : null}
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <button
                className="focus-ring flex min-h-11 items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[13px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover"
                onClick={() => onKeep(card)}
                type="button"
              >
                <Check aria-hidden="true" className="h-4 w-4 shrink-0" />
                Keep Edit
              </button>
              <button
                className="focus-ring-danger flex min-h-11 items-center justify-center gap-2 rounded border border-danger bg-transparent px-3 text-[13px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]"
                onClick={() => onUndo(card)}
                type="button"
              >
                <Undo2 aria-hidden="true" className="h-4 w-4 shrink-0 text-danger" />
                Undo Edit
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
