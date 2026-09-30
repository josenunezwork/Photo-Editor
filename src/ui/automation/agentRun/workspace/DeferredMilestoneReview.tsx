import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { Check, TriangleAlert, Undo2 } from 'lucide-react';

import { AgentDiffViewer } from '@/ui/automation/agentRun/AgentDiffViewer';
import {
  AGENT_MILESTONE_REVIEW_AUTHORITY_COPY,
  AGENT_MILESTONE_UNDO_RECOMMENDED_COPY,
  AGENT_MILESTONE_UNDO_ORDER_COPY,
  agentDeferredMilestoneWaitingSentenceV1,
} from './copy';
import { planDeferredTriageV1 } from '@/ui/automation/agentRun/plan/deferredTriagePlan';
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
 * AX11 batch triage. The bar above the list plans over `deferredTriagePlan.ts`
 * and repeats the SAME two per-card human gestures — N presses of `onKeep`, or
 * N presses of `onUndo` in the only order the workspace's history fence can
 * prove (newest first). No new revert mechanism, no new port, no relaxed
 * fence; every press is still re-verified by the workspace, and rejecting an
 * edit returns no run budget. The list itself deliberately keeps rendering in
 * commit order, newest first, and is NOT re-sorted by verdict: a verdict sort
 * would put the visual order at odds with the only order undo can execute in,
 * which is exactly how a person ends up pressing Undo on a card that refuses.
 * Do not "fix" the ordering.
 *
 * The run is stopped waiting on a person, so the section wears the
 * foundation's waiting-on-the-operator treatment: a full accent border. Within
 * each card the two answers do not read as a matched pair: Keep Edit is the
 * accent primary because keeping changes nothing, and Undo Edit — which
 * discards an applied edit — gains the destructive border, glyph, and focus
 * ring while staying at secondary weight, so it is unmistakable without
 * becoming the eye's default.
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
  const reviewId = useId();
  const plan = planDeferredTriageV1(results);
  const newestKey =
    results.length > 0 ? results[results.length - 1]!.key : null;

  /**
   * The batch-undo confirmation, two presses on the whole-run control's own
   * destructive grammar: a reveal, then a confirmation naming exactly what
   * will happen. It stores the count it named so it is withdrawn the moment
   * the plan changes, rather than left actionable over a different list.
   */
  const [confirmingUndoCount, setConfirmingUndoCount] = useState<number | null>(
    null,
  );
  const revealRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const gestureFocusRef = useRef<{
    readonly origin: HTMLButtonElement;
    readonly count: number | null;
  } | null>(null);
  useEffect(() => {
    if (
      confirmingUndoCount !== null &&
      plan.undoSuffix.length !== confirmingUndoCount
    )
      setConfirmingUndoCount(null);
  }, [confirmingUndoCount, plan.undoSuffix.length]);

  /**
   * The in-flight batch undo: one `onUndo` per commit, driven off the
   * shrinking `results` prop rather than a synchronous loop, because the
   * workspace mutates the list, detaches run authority, and can REFUSE a
   * press (a refused card stays in the list) — and pressing on past a refusal
   * would press native Undo blind. The effect below advances only when the
   * pressed card has provably left the list, and cancels on anything else.
   */
  const [batchUndo, setBatchUndo] = useState<{
    readonly pressedKey: string;
    readonly remaining: number;
  } | null>(null);
  const resultsRef = useRef(results);
  useEffect(() => {
    const previous = resultsRef.current;
    resultsRef.current = results;
    if (!batchUndo || previous === results) return;
    const pressedStillListed = results.some(
      (card) => card.key === batchUndo.pressedKey,
    );
    if (pressedStillListed) {
      // The workspace refused the press (its copy explains why) or the list
      // changed under us some other way. Either way: stop, never press blind.
      setBatchUndo(null);
      return;
    }
    const next = planDeferredTriageV1(results).undoSuffix[0];
    if (batchUndo.remaining === 0 || !next) {
      setBatchUndo(null);
      return;
    }
    setBatchUndo({ pressedKey: next.key, remaining: batchUndo.remaining - 1 });
    onUndo(next);
  }, [batchUndo, onUndo, results]);

  const keepAllPassed = () => {
    setBatchUndo(null);
    setConfirmingUndoCount(null);
    // Keeping changes nothing in the document or History, so a synchronous
    // pass over the plan is safe; oldest first keeps the timeline readable.
    for (const card of plan.keepAll) onKeep(card);
  };

  const confirmBatchUndo = () => {
    setConfirmingUndoCount(null);
    const first = plan.undoSuffix[0];
    if (!first) return;
    setBatchUndo({ pressedKey: first.key, remaining: plan.undoSuffix.length - 1 });
    onUndo(first);
  };

  const singleKeep = (card: DeferredMilestoneResult) => {
    setBatchUndo(null);
    onKeep(card);
  };
  const singleUndo = (card: DeferredMilestoneResult) => {
    setBatchUndo(null);
    onUndo(card);
  };

  const undoCount = plan.undoSuffix.length;

  useLayoutEffect(() => {
    const gesture = gestureFocusRef.current;
    gestureFocusRef.current = null;
    if (
      !gesture || gesture.count !== confirmingUndoCount || undoCount === 0 ||
      (confirmingUndoCount !== null && confirmingUndoCount !== undoCount)
    ) return;
    const active = document.activeElement;
    if (
      active === gesture.origin || active === null ||
      active === document.body || !active.isConnected
    ) (confirmingUndoCount === null ? revealRef : cancelRef).current?.focus();
  }, [confirmingUndoCount, undoCount]);

  // The gesture owns only its local replacement button; newer focus stays put.
  const changeConfirmation = (count: number | null, origin: HTMLButtonElement) => {
    gestureFocusRef.current = document.activeElement === origin ? { origin, count } : null;
    setConfirmingUndoCount(count);
  };

  return (
    <section
      aria-label="Milestone review"
      className="cq-inline mt-3 rounded border border-accent bg-panel p-4"
    >
      <h3 className="text-[13px] font-medium text-primary">
        Milestone Review — Deferred Edits
      </h3>
      <p className="mt-2 text-[12px] leading-5 text-secondary">
        {AGENT_MILESTONE_REVIEW_AUTHORITY_COPY}
      </p>
      <p
        className="mt-1 text-[12px] leading-5 text-secondary"
        data-testid="agent-run-milestone-block-reason"
      >
        {agentDeferredMilestoneWaitingSentenceV1(results.length)}
      </p>
      <div className="mt-3 grid gap-2">
        {plan.keepAll.length > 0 ? (
          <button
            className="focus-ring flex min-h-11 items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[13px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover"
            data-testid="agent-run-milestone-keep-all"
            onClick={keepAllPassed}
            type="button"
          >
            <Check aria-hidden="true" className="h-4 w-4 shrink-0" />
            {`Keep All Passed (${plan.keepAll.length})`}
          </button>
        ) : null}
        {undoCount > 0 && confirmingUndoCount === null ? (
          <button
            className="focus-ring-danger flex min-h-11 items-center justify-center gap-2 rounded border border-danger bg-transparent px-3 text-[13px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]"
            data-testid="agent-run-milestone-undo-newest"
            onClick={(event) => changeConfirmation(undoCount, event.currentTarget)}
            ref={revealRef}
            type="button"
          >
            <Undo2
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-danger"
            />
            {undoCount === 1
              ? 'Undo the Newest Edit…'
              : `Undo the Newest ${undoCount} Edits…`}
          </button>
        ) : null}
        {confirmingUndoCount !== null ? (
          <div className="rounded border border-border border-l-2 border-l-danger bg-panel p-3">
            <p className="flex items-start gap-2 text-[12px] leading-5 text-primary">
              <TriangleAlert
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-danger"
              />
              <span className="min-w-0">
                {`Undoing will press native Undo ${
                  confirmingUndoCount === 1
                    ? 'once'
                    : `${confirmingUndoCount} times`
                }, newest first, removing the newest ${
                  confirmingUndoCount === 1
                    ? 'deferred edit'
                    : `${confirmingUndoCount} deferred edits`
                } from the document and this list. The run they came from will be closed, and no run budget comes back. Each undone edit stays available to native Redo in History.`}
              </span>
            </p>
            <div className="mt-3 grid gap-2">
              <button
                className="focus-ring-danger flex min-h-11 items-center justify-center gap-2 rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[13px] font-medium text-white transition-[filter] duration-150 ease-pro hover:bg-danger-action-hover"
                data-testid="agent-run-milestone-undo-newest-confirm"
                onClick={confirmBatchUndo}
                type="button"
              >
                <Undo2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                {confirmingUndoCount === 1
                  ? 'Confirm: Undo the Newest Edit'
                  : `Confirm: Undo the Newest ${confirmingUndoCount} Edits`}
              </button>
              <button
                className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
                onClick={(event) => changeConfirmation(null, event.currentTarget)}
                ref={cancelRef}
                type="button"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
        {plan.blocked.length > 0 ? (
          // Words, never a button: these cards sit below a passed edit, and
          // the only mechanism that can remove them without eating the keeps
          // does not exist here (see deferredTriagePlan.ts). The sound route
          // that removes them is the whole-run control below this list.
          <p
            className="text-[12px] leading-5 text-muted"
            data-testid="agent-run-milestone-blocked"
          >
            {`${
              plan.blocked.length === 1
                ? 'One of these edits sits'
                : `${plan.blocked.length} of these edits sit`
            } below a passed edit, so undoing ${
              plan.blocked.length === 1 ? 'it' : 'them'
            } on ${
              plan.blocked.length === 1 ? 'its' : 'their'
            } own would also undo the passed edits above. The one route that removes ${
              plan.blocked.length === 1 ? 'it' : 'them'
            } is Undo This Entire Run, directly below this list.`}
          </p>
        ) : null}
      </div>
      <ol className="mt-3 space-y-3">
        {[...results].reverse().map((card, index) => (
          <li
            className="rounded border border-border bg-panel-raised p-3"
            key={card.key}
          >
            <p
              className="text-[13px] font-medium leading-5 text-primary"
              id={`${reviewId}-edit-${index}`}
            >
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
              <div className="cq-grid-pair mt-3 grid min-w-0 gap-2">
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
                {AGENT_MILESTONE_UNDO_RECOMMENDED_COPY}
              </p>
            ) : null}
            {/*
             * AX33: container-driven, not viewport-driven. `sm:` is a 640px
             * VIEWPORT query and this section lives in the 380–640px Agent
             * Run column (or the 323px sheet at 375), where it is always
             * true beside the canvas — so the Keep/Undo consent pair was
             * rendering as a fixed two-up at ~154px per button. `.cq-grid-pair`
             * (src/index.css) goes two-up only when THIS section is ≥480px
             * wide; `cq-inline` on the root above is what makes the query
             * resolve. Pinned by containerQueryLayout.test.ts.
             */}
            <div className="cq-grid-pair mt-3 grid gap-2">
              <button
                aria-labelledby={`${reviewId}-keep-${index} ${reviewId}-edit-${index}`}
                className="focus-ring flex min-h-11 items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[13px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover"
                onClick={() => singleKeep(card)}
                type="button"
              >
                <Check aria-hidden="true" className="h-4 w-4 shrink-0" />
                <span id={`${reviewId}-keep-${index}`}>Keep Edit</span>
              </button>
              <button
                aria-labelledby={`${reviewId}-undo-${index} ${reviewId}-edit-${index}`}
                className="focus-ring-danger flex min-h-11 items-center justify-center gap-2 rounded border border-danger bg-transparent px-3 text-[13px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]"
                onClick={() => singleUndo(card)}
                type="button"
              >
                <Undo2 aria-hidden="true" className="h-4 w-4 shrink-0 text-danger" />
                <span id={`${reviewId}-undo-${index}`}>Undo Edit</span>
              </button>
            </div>
            {card.key !== newestKey ? (
              // AX11 — the position fact BEFORE the press, quoting the rule
              // the workspace's refusal copy already states. The button stays
              // enabled: a disabled mystery button is the named anti-pattern,
              // and the workspace re-verifies every press anyway.
              <p
                className="mt-1 text-[11px] leading-4 text-muted"
                data-testid="agent-run-milestone-undo-position"
              >
                {AGENT_MILESTONE_UNDO_ORDER_COPY}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
