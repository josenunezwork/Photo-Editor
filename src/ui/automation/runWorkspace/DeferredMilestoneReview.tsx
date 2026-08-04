import { AgentDiffViewer } from "../AgentDiffViewer";
import { OutcomeVerdictBadge } from "./OutcomeVerdictBadge";
import type { DeferredMilestoneResult } from "./types";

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
      className="mt-2 rounded border border-accent/40 bg-panel p-3"
    >
      <h3 className="text-[12px] font-medium text-primary">
        Milestone Review — Deferred Edits
      </h3>
      <p className="mt-1 text-[11px] leading-4 text-secondary">
        These allowlisted non-destructive edits were applied with their
        checkpoints and journal receipts, and their exact review was
        deferred to this milestone. Keep or undo each edit before this
        run can finish. Undo works newest first.
      </p>
      <ol className="mt-2 space-y-2">
        {[...results].reverse().map((card) => (
          <li
            className="rounded border border-border bg-panel-raised p-3"
            key={card.key}
          >
            <p className="text-[12px] font-medium text-primary">
              Turn {card.turn} · {card.title}
            </p>
            {card.beforeDataUrl && card.afterDataUrl ? (
              <div className="mt-2 min-w-0">
                <AgentDiffViewer
                  afterDataUrl={card.afterDataUrl}
                  beforeDataUrl={card.beforeDataUrl}
                  heatmapDataUrl={card.diff.heatmapDataUrl}
                  parameterDeltas={card.diff.parameterDeltas}
                  {...(typeof card.diff.width === "number" &&
                  typeof card.diff.height === "number"
                    ? {
                        height: card.diff.height,
                        width: card.diff.width,
                      }
                    : {})}
                />
              </div>
            ) : (
              <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">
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
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                className="focus-ring min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover"
                onClick={() => onKeep(card)}
                type="button"
              >
                Keep Edit
              </button>
              <button
                className="focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[12px] text-primary hover:bg-hover"
                onClick={() => onUndo(card)}
                type="button"
              >
                Undo Edit
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
