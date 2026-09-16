import { useCallback, useRef, useState } from 'react';

import type { AgentAutopilotProofRuleV1 } from '@/lib/automation/agent/trust/agentAutopilotTaskGrant';
import type { AgentProcedureTerminalOutcomeProofV3 } from '@/lib/automation/procedure/procedureTerminalOutcomeProofV3';

/*
 * ── OAS M3 (ADR 0088) — the steps pause ──────────────────────────────────────
 *
 * ADR 0088: "A run may pause in place into a reviewed moment — bind a role,
 * approve a span — and the pause mints its own EXISTING one-use capability
 * beside the grant. A pause narrows; it never widens. The run's identity,
 * counters and grant survive the pause; the pause consumes no turn, no
 * provider request and no mutation attempt."
 *
 * This hook is that pause for rung D (`checked-local`), and deliberately
 * nothing else. It holds two facts — whether the pause is open and the
 * display-only advice the host handed it — and it calls back when the pause
 * settles or is cancelled. It reads no counter, no grant, no limit and no
 * provider state, and it has no port that could write one: that is what makes
 * ADR 0088 invariant 2 a property of the code rather than of the caller's
 * discipline.
 *
 * Authority stays exactly where ADR 0005–0007 put it. The one-use activation
 * is minted by `mintAgentProcedureReviewActivationV3` inside
 * `ReviewedProcedureWorkspaceV3`'s exact preview and nowhere else; this hook
 * opens a second door onto that unchanged runner, it does not add a minting
 * site. The grant's `checked-local` rule is neither a prerequisite for that
 * activation nor a substitute for it (ADR 0088 invariant 1).
 */

/** Display-only advice a host may carry into a steps pause. It authorizes nothing. */
export interface StepsPauseAdvice {
  /** The exact prompt the person typed beside the steps, for continuity only. */
  readonly reviewedGoal: string | null;
}

export const EMPTY_STEPS_PAUSE_ADVICE: StepsPauseAdvice = Object.freeze({
  reviewedGoal: null,
});

/**
 * OAS M3 (ADR 0088) — the outcome the Autopilot intake fence returns when a
 * `checked-local` grant opened the steps pause instead of entering a model
 * turn. It is deliberately NOT `'pause'`: the run driver settles an ordinary
 * Autopilot review pause `partial`, and a settlement latches the execution
 * epoch, revokes the grant and writes a terminal receipt to run history. A
 * steps pause must survive all three, because the person has not finished —
 * they have not yet bound a role.
 */
export const AGENT_RUN_STEPS_PAUSE_OUTCOME_V1 = 'steps-pause';

/** The two answers the intake fence can give a `checked-local` grant. */
export type AgentRunStepsIntakeOutcomeV1 = 'steps-unavailable' | 'steps-pause';

/**
 * ADR 0088 invariant 2: "A pause consumes no turn, request, observation or
 * mutation attempt."
 *
 * The site this rule guards is the only place an Autopilot task becomes a
 * provider turn, and a `checked-local` grant may never reach one (invariant 1;
 * M1 made such a grant refuse `deriveAgentAutopilotCallProofV1` outright). So
 * the fence has exactly two answers, and only one of them is a terminal:
 *
 *   • `'steps-unavailable'` — the steps surface cannot mount (no output
 *     document, execution taken, or the V3 coordinator not idle). There is no
 *     model turn to fall back to, so a live task settles `unsupported`, the
 *     honest ADR 0087 terminal. It is NEVER left at `paused`.
 *   • `'steps-pause'` — the pause opened. This answers `null` under every
 *     combination of run state, which is what leaves the epoch unlatched, the
 *     receipt unwritten, the grant alive and the counters where the pause
 *     found them.
 *
 * The rule lives here rather than inline in the driver so that the two answers
 * can be read, and tested, side by side.
 */
export function agentRunStepsPauseSettlementV1(
  outcome: AgentRunStepsIntakeOutcomeV1,
  run: {
    readonly autopilotActive: boolean;
    readonly dispatchPending: boolean;
  },
): 'unsupported' | null {
  if (outcome === AGENT_RUN_STEPS_PAUSE_OUTCOME_V1) return null;
  return run.autopilotActive && !run.dispatchPending ? 'unsupported' : null;
}

/**
 * OAS M3 (ADR 0088) — "the model cannot reach `checked-local` at all"
 * (invariant 1), as a value.
 *
 * A grant minted `checked-local` refuses `deriveAgentAutopilotCallProofV1`
 * outright (M1), so a dispatched turn under that rule could only ever end the
 * run. This is the earlier of the two fences: the dispatch effect asks this
 * before it prepares a turn, and a `checked-local` grant never reaches one.
 * Every other rule answers `false` here and is dispatched exactly as before.
 *
 * It takes the rule the host DECLARED at the minting site, not the grant: an
 * `AgentAutopilotTaskGrantV1` is an opaque branded token with no readable
 * field, which is exactly what makes it unforgeable. The declaration and the
 * mint are the same expression in `AgentRunWorkspace.tsx`, so the two cannot
 * disagree, and this fence narrowing on a stale value could only ever pause a
 * run that was allowed to dispatch — never the reverse.
 */
export function agentRunStepsDispatchSuppressionV1(
  declaredProofRule: AgentAutopilotProofRuleV1 | null,
): boolean {
  return declaredProofRule === 'checked-local';
}

/**
 * OAS M3 (ADR 0088) — the ONE predicate that lets a steps pause end its run
 * as a success, as a value both readers share.
 *
 * ADR 0087 gives a run seven terminal outcomes and none of them is dressable
 * as another; ADR 0088 invariant 1 keeps authority with the runner. So the
 * only thing that may settle a rung-D task `created` is the runner's own
 * terminal proof, and only when that proof says the run completed, proved its
 * settlement, and was accepted by the person at the final exact local review.
 * Every other shape — a reverted span, a stopped run, an uncertain settlement,
 * a run that never started — is refused here, which is why no control the host
 * renders can report a success the runner did not observe.
 *
 * `procedureSkillOutcomeDraft` applies this same head before it records a
 * local outcome exemplar and imports it from here, so the two readers of "the
 * run really succeeded" cannot drift apart. The draft then adds its own
 * narrower memory conditions (no failed assertion, a mutation count inside a
 * known band); those are conditions for REMEMBERING an outcome, not for
 * having reached one, so they are deliberately not part of this predicate.
 *
 * The three fields are literal types, so a conforming proof satisfies this at
 * compile time. It is still checked at runtime because the value crosses a
 * callback boundary from a lazily-imported surface, and a fail-closed check on
 * a settlement is worth more than the branch it costs.
 */
export function agentProcedureTerminalProofSettlesRunV1(
  proof: AgentProcedureTerminalOutcomeProofV3,
): boolean {
  return (
    proof.completion === 'complete' &&
    proof.settlement === 'proven' &&
    proof.humanReview === 'accepted'
  );
}

/** The steps target a pause was opened on. It carries no authority. */
export type StepsPauseTargetResultV1 =
  | { readonly code: 'opened' }
  | { readonly code: 'unavailable' };

export interface StepsPauseTargetPorts {
  /**
   * The V3 run coordinator's phase. Anything but `idle` means a previous run
   * is still settling, recovering or quarantined and the shell cannot acquire.
   */
  readonly coordinatorPhase: () => 'idle' | 'running' | 'settling' | 'recovery-required' | 'quarantined';
  /** The document the run's steps would bind roles against. */
  readonly outputDocument: () => unknown;
  /** The host's synchronous cross-workspace execution exclusion. */
  readonly executionAvailable: () => boolean;
}

/**
 * OAS M3 (ADR 0088) — prepare the target a steps pause mounts on.
 *
 * It answers one question — can the pause actually open? — and it answers it
 * only after every precondition the runner needs has resolved: an output
 * document exists, execution is available to this workspace, and the V3 run
 * coordinator is idle so the shell's first `acquireExecutionLease` can
 * succeed. A host may pause its run on `opened` and on nothing else; every
 * other path returns `unavailable`, so a run is never stranded at `paused`
 * waiting for a surface that will not mount — it takes the base behaviour
 * instead. Nothing here reads or writes a counter, a grant or a limit.
 */
export function openStepsPauseTargetV1(
  ports: StepsPauseTargetPorts,
): StepsPauseTargetResultV1 {
  try {
    if (!ports.outputDocument()) return { code: 'unavailable' };
    if (!ports.executionAvailable()) return { code: 'unavailable' };
    if (ports.coordinatorPhase() !== 'idle') return { code: 'unavailable' };
    return { code: 'opened' };
  } catch {
    return { code: 'unavailable' };
  }
}

/** The only three things a host may ask of the pause, plus what it can read. */
export interface StepsPauseHost {
  readonly advice: StepsPauseAdvice;
  readonly cancelPause: () => void;
  readonly open: boolean;
  readonly openPause: (advice?: Partial<StepsPauseAdvice>) => void;
  /**
   * Called ONLY as the runner's terminal-outcome observer. It takes the proof
   * rather than a gesture because no gesture may settle this run: see
   * `agentProcedureTerminalProofSettlesRunV1`.
   */
  readonly settlePause: (proof: AgentProcedureTerminalOutcomeProofV3) => void;
}

export interface StepsPausePorts {
  readonly onCancelled?: () => void;
  readonly onOpened?: () => void;
  readonly onSettled?: (proof: AgentProcedureTerminalOutcomeProofV3) => void;
}

/**
 * WHICH EFFECT RESUMES A RUN AFTER A STEPS PAUSE, AND UNDER WHICH CONDITION.
 *
 * Nothing re-enters `run()`, and that is the point. A region pause (M2) hands
 * the run back to the model: `onSettled` arms `autopilotDispatchPending` and
 * the effect whose condition is `agentRunDispatchReentryV1` re-enters the run
 * driver. A steps pause never can — ADR 0088 invariant 1 says "the model
 * cannot reach `marked-region` or `checked-local` at all", and M1 made a
 * `checked-local` grant refuse `deriveAgentAutopilotCallProofV1` outright. So:
 *
 *   • SETTLED — the RUNNER emitted its one-way terminal-outcome proof
 *     (`ReviewedProcedureWorkspaceV3`'s `onTerminalOutcomeProof`, delivered at
 *     most once per run and withheld for every non-terminal, reverted,
 *     recovered or uncertain outcome), and that proof passed
 *     `agentProcedureTerminalProofSettlesRunV1`. Only then does the host settle
 *     the Autopilot task `created` in `onSettled`. No control the host renders
 *     can reach this path: there is no finish button, because a person cannot
 *     truthfully report an outcome the runner did not observe (ADR 0087 — seven
 *     terminal outcomes, none dressable as success). The dispatch flag is never
 *     armed, so `agentRunDispatchReentryV1` answers `false` and no turn is
 *     requested. A V1 or V2 procedure emits no such proof (the V1 runner and
 *     the in-file V2 workspace have no terminal-proof port at all), so those
 *     runs can only be closed or stopped — which keeps today's stop outcomes.
 *   • CANCELLED — the person closed the steps without finishing. `onCancelled`
 *     puts the run back to `paused` exactly where the intake found it and arms
 *     nothing, so the person's own Stop control remains the only way out. The
 *     grant is alive and its ceilings are unspent, so re-opening the pause and
 *     finishing is the same run, not a new one.
 *
 * There is no stuck state between the two: the pause is opened only after
 * `openStepsPauseTargetV1` answers `opened`, and the only way to reach `paused`
 * is that answer.
 */
export function useStepsPause(ports: StepsPausePorts = {}): StepsPauseHost {
  const { onCancelled, onOpened, onSettled } = ports;
  const [open, setOpen] = useState(false);
  const [advice, setAdvice] = useState<StepsPauseAdvice>(
    EMPTY_STEPS_PAUSE_ADVICE,
  );
  /*
   * Whether a pause is open, readable synchronously. A settlement is terminal
   * for the run — it latches the epoch, revokes the grant and writes a receipt
   * — so "exactly once" cannot be left to a rerender: this ref is the latch,
   * and the two outcomes clear it before they call back.
   */
  const openRef = useRef(false);

  const openPause = useCallback(
    (next?: Partial<StepsPauseAdvice>) => {
      setAdvice({ ...EMPTY_STEPS_PAUSE_ADVICE, ...next });
      openRef.current = true;
      setOpen(true);
      onOpened?.();
    },
    [onOpened],
  );

  // Both outcomes drop the advice: a pause never leaves a stale reviewed goal
  // behind for the next one to inherit, exactly as the tab's unmount did.
  const settlePause = useCallback(
    (proof: AgentProcedureTerminalOutcomeProofV3) => {
      // Fail closed: a proof that does not state a complete, proven,
      // human-accepted outcome leaves the pause open and the run untouched,
      // so the person's own Stop remains the only way out of it.
      if (!agentProcedureTerminalProofSettlesRunV1(proof)) return;
      if (!openRef.current) return;
      openRef.current = false;
      setAdvice(EMPTY_STEPS_PAUSE_ADVICE);
      setOpen(false);
      onSettled?.(proof);
    },
    [onSettled],
  );

  const cancelPause = useCallback(() => {
    openRef.current = false;
    setAdvice(EMPTY_STEPS_PAUSE_ADVICE);
    setOpen(false);
    onCancelled?.();
  }, [onCancelled]);

  return { advice, cancelPause, open, openPause, settlePause };
}
