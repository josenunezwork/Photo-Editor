import type { AgentAcceptedMutationLedgerV1 } from '@/lib/automation/agent/run/agentRunProcedureRecorder';

import {
  agentProposalParameterLabel,
  agentProposalScalarValue,
  humanizeAgentCode,
  PROPOSAL_TARGETING_KEYS,
  type AgentProposalScalar,
} from '@/ui/automation/agentRun/agentProposalHumanization';

/**
 * AX11 — the post-run Refine seed: the operator's prior goal, verbatim, plus
 * the exact bounded values of every kept edit, read from the accepted-mutation
 * ledger the run already recorded.
 *
 * ## What a seed is, structurally
 * A seed is a DRAFT payload and nothing more. Emitting one starts no run,
 * prepares no preview, grants no consent, and transfers no authority — the
 * consumer routes the goal text through the workspace's ordinary goal-edit
 * path, and a fresh exact preview and consent still stand between the draft
 * and any edit (the continuation-seed contract: "This is a new run with a
 * fresh budget… you will review a new exact preview and consent again").
 * `advisoryOnly: true` states that on the record itself, mirroring
 * `AgentGoalPreflightV1.advisoryOnly`.
 *
 * ## No text synthesis
 * The goal travels byte-identically — never rewritten, appended to, or
 * truncated; goal composition belongs to the composer's own lane (AX10, and
 * the brief object's `goalText` term is exactly this verbatim string). The
 * kept parameter values stay a STRUCTURED list beside it; folding them into
 * the goal sentence would be goal-text composition and is refused here.
 *
 * ## Why the ledger, and why the gate is strict
 * `acceptedMutationLedger` holds a verbatim, detached, frozen copy of each
 * accepted proposal's arguments, recorded once per proven mutation in commit
 * order — exactly the "kept parameter deltas" a follow-up needs. It is
 * destroyed the moment run authority detaches (any deferred undo does this),
 * so the builder returns `null` for an empty ledger rather than pretending a
 * seed survives an undo, and `null` for an `overflowed` ledger on the
 * recorder's own refusal discipline: an incomplete ledger must not be
 * presented as the run's kept values.
 *
 * DOM-free, React-free, store-free, deterministic over its arguments.
 */

export interface RunRefineKeptValueV1 {
  /** Closed AGENT_TOOL_NAMES member, exactly as the ledger recorded it. */
  readonly tool: string;
  /** Humanized locally from the closed tool name; never model prose. */
  readonly label: string;
  /** Bounded scalars only, rendered by the shared humanization rules. */
  readonly values: readonly Readonly<{ label: string; value: string }>[];
}

export interface RunRefineSeedV1 {
  readonly version: 'run-refine-seed-v1';
  /** The operator's prior goal, verbatim. Never rewritten, never truncated. */
  readonly goal: string;
  readonly kept: readonly RunRefineKeptValueV1[];
  /** Structural reminder: seeding a draft is not consent and not a run. */
  readonly advisoryOnly: true;
}

function isBoundedScalar(value: unknown): value is AgentProposalScalar {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  // Ledger args are already parser-validated bounded proposal arguments; the
  // length cap is defence in depth for the display list, not a validator.
  return typeof value === 'string' && value.length <= 200;
}

function keptValue(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): RunRefineKeptValueV1 {
  const values: { label: string; value: string }[] = [];
  for (const [parameter, value] of Object.entries(args)) {
    if (PROPOSAL_TARGETING_KEYS.has(parameter)) continue;
    if (!isBoundedScalar(value)) continue;
    values.push(
      Object.freeze({
        label: agentProposalParameterLabel(parameter),
        value: agentProposalScalarValue(parameter, value),
      }),
    );
  }
  const spaced = humanizeAgentCode(tool);
  return Object.freeze({
    tool,
    label: spaced.charAt(0).toUpperCase() + spaced.slice(1),
    values: Object.freeze(values),
  });
}

/** `null` when the ledger is empty or `overflowed`; see the module header. */
export function buildRunRefineSeedV1(
  goal: string,
  ledger: AgentAcceptedMutationLedgerV1,
): RunRefineSeedV1 | null {
  if (ledger.entries.length === 0 || ledger.overflowed) return null;
  return Object.freeze({
    version: 'run-refine-seed-v1',
    goal,
    kept: Object.freeze(
      ledger.entries.map((entry) => keptValue(entry.tool, entry.args)),
    ),
    advisoryOnly: true,
  });
}
