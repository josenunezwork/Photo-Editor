/*
 * IMP39 — the palette's lazy, debounced Agent Run goal verdict.
 *
 * `agentGoalPreflight` is the authority on whether Agent Run can serve an
 * outcome sentence, but it lives in the on-demand agent graph (ADR 0024) and
 * costs real work per call. The palette must stay latency-clean per keystroke,
 * so this hook:
 *
 *  - loads the preflight module dynamically, once, and only after the outcome
 *    heuristic has already said the query might be a goal (so builds and
 *    sessions that never type an outcome never fetch the agent chunk);
 *  - debounces the verdict behind `COMMAND_PALETTE_AGENT_OFFER_DEBOUNCE_MS`,
 *    keeping the synchronous keystroke path free of preflight work entirely;
 *  - admits ONLY the preflight's most positive class, `likely-supported`.
 *    `needs-human-step`, `outside-agent-run`, `too-vague`, and `unsafe-shape`
 *    all resolve to an honest absence — the palette's ordinary results and
 *    empty states stand unchanged.
 *
 * The verdict is advisory and draft-only, exactly as the preflight module
 * itself declares: nothing here runs, prepares, or consents to anything.
 */
import { useEffect, useState } from 'react';

import type { inspectAgentGoalPreflightV1 } from '@/lib/automation/agent/agentGoalPreflight';

export const COMMAND_PALETTE_AGENT_OFFER_DEBOUNCE_MS = 120;

type InspectAgentGoal = typeof inspectAgentGoalPreflightV1;

// One import for the lifetime of the page; every palette open reuses it.
let inspectPromise: Promise<InspectAgentGoal> | null = null;

function loadInspect(): Promise<InspectAgentGoal> {
  inspectPromise ??= import('@/lib/automation/agent/agentGoalPreflight').then(
    (module) => module.inspectAgentGoalPreflightV1,
  );

  return inspectPromise;
}

/**
 * Resolve a candidate goal (from `commandPaletteAgentOfferCandidateGoal`) to
 * the goal the offer row may present, or `null` for an honest absence. The
 * result only ever equals the CURRENT candidate — a stale verdict for an
 * earlier query can never surface a row for the text now in the input.
 */
export function useCommandPaletteAgentOfferGoal(candidateGoal: string | null): string | null {
  const [servableGoal, setServableGoal] = useState<string | null>(null);

  useEffect(() => {
    if (candidateGoal === null) {
      setServableGoal(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      loadInspect()
        .then((inspect) => {
          if (cancelled) {
            return;
          }

          const verdict = inspect(candidateGoal);
          setServableGoal(verdict.admissibility === 'likely-supported' ? candidateGoal : null);
        })
        // A failed chunk load is an honest absence, never an error surface.
        .catch(() => undefined);
    }, COMMAND_PALETTE_AGENT_OFFER_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [candidateGoal]);

  return servableGoal !== null && servableGoal === candidateGoal ? servableGoal : null;
}
