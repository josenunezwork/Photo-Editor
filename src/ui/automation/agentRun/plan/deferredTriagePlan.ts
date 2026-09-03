import type { DeferredMilestoneResult } from '@/ui/automation/agentRun/workspace/types';

/**
 * AX11 — the deferred-triage plan: which milestone cards a batch gesture can
 * act on, and in which order, derived purely from the cards themselves.
 *
 * The one fact this module encodes: the revert mechanism behind "Undo Edit" is
 * the single native undo stack, so an already-committed deferred edit is only
 * provably undoable while it is the most recent step in History. The fence is
 * POSITIONAL, not class-based — every deferred card is already an allowlisted
 * non-destructive ADR 0010/0021 class, and a middle card still refuses. Batch
 * gestures therefore come in exactly two provable shapes:
 *
 * - **Keep** never touches History (keeping removes only the card), so every
 *   passed card can be kept in any order, in one gesture.
 * - **Undo** is only provable as a newest-first suffix: the longest run of
 *   non-passing cards walked backwards from the newest. A non-passing card
 *   sitting BELOW a passing card is unreachable without also undoing the
 *   passed edits above it, and this module refuses to plan that — the sound
 *   route for those cards is the whole-run rollback control mounted directly
 *   below the milestone list, which names exactly what it removes.
 *
 * DOM-free, React-free, store-free, and deterministic over its arguments. It
 * plans presses of the SAME two per-card gestures the workspace already owns;
 * it holds no run, consent, or execution authority, and the workspace still
 * re-verifies its exact document + history fences on every single press.
 */

export type DeferredTriageCardRoleV1 =
  | 'keepable'
  | 'undoable-in-suffix'
  | 'blocked-below-keep';

export interface DeferredTriagePlanV1 {
  /**
   * Cards whose verdict is `pass`, in commit order (oldest first). Keeping is
   * never destructive, so order is irrelevant; commit order keeps the
   * timeline rows readable.
   */
  readonly keepAll: readonly DeferredMilestoneResult[];
  /**
   * The longest newest-first run of non-passing cards, starting from the
   * newest card — in EXECUTION order (newest first), because that is the only
   * order native Undo can prove.
   */
  readonly undoSuffix: readonly DeferredMilestoneResult[];
  /**
   * Non-passing cards below a passing card, in commit order. Unreachable
   * without eating the keeps; they get words, never a button.
   */
  readonly blocked: readonly DeferredMilestoneResult[];
  readonly roleByKey: Readonly<Record<string, DeferredTriageCardRoleV1>>;
}

function passes(card: DeferredMilestoneResult): boolean {
  return card.verdict?.verdict === 'pass';
}

/**
 * Partition `results` (commit order, oldest first, exactly as stored) into
 * the three roles above. The three lists are pairwise disjoint and their
 * union is exactly the input — that partition is pinned by test.
 */
export function planDeferredTriageV1(
  results: readonly DeferredMilestoneResult[],
): DeferredTriagePlanV1 {
  const keepAll: DeferredMilestoneResult[] = [];
  const blocked: DeferredMilestoneResult[] = [];
  const undoSuffix: DeferredMilestoneResult[] = [];
  const roleByKey: Record<string, DeferredTriageCardRoleV1> = {};

  // The suffix walk is deliberately a backwards WALK, not a filter: it stops
  // at the first passing card, because everything older than a kept edit
  // would have to eat that edit on the way down.
  let suffixStart = results.length;
  while (suffixStart > 0 && !passes(results[suffixStart - 1]!)) {
    suffixStart -= 1;
  }

  for (let index = 0; index < results.length; index += 1) {
    const card = results[index]!;
    if (passes(card)) {
      keepAll.push(card);
      roleByKey[card.key] = 'keepable';
    } else if (index >= suffixStart) {
      roleByKey[card.key] = 'undoable-in-suffix';
    } else {
      blocked.push(card);
      roleByKey[card.key] = 'blocked-below-keep';
    }
  }
  for (let index = results.length - 1; index >= suffixStart; index -= 1) {
    undoSuffix.push(results[index]!);
  }

  return Object.freeze({
    keepAll: Object.freeze(keepAll),
    undoSuffix: Object.freeze(undoSuffix),
    blocked: Object.freeze(blocked),
    roleByKey: Object.freeze(roleByKey),
  });
}
