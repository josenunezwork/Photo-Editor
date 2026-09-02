/**
 * Provider-free Agent Run storyboard planning.
 *
 * This module asks the shipped deterministic local planner what it would
 * propose on turn one. It captures no pixels, opens no branch, writes no
 * store, and has no transport dependency. Composite recipe arguments are
 * recovered only from the same uniquely matched frozen lexicon entry and are
 * round-tripped through the ordinary proposal parser before they can become a
 * later ghost-stage input.
 */
import { buildAgentObservationV1 } from '@/lib/automation/agent/review/agentObservation';
import {
  AGENT_LOCAL_PLANNER_VERSION,
  planLocalTurn,
  type AgentLocalPlannerRefusalCodeV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import {
  matchAgentLocalPlannerCompositeGoalV1,
  type AgentLocalPlannerExpectationPredictionV1,
  type AgentLocalPlannerUnservedClauseV1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';
import {
  parseAgentProposalV1,
  type AgentPlanStepV1,
  type AgentProposalV1,
  type AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson, sha256Text } from '@/lib/automation/core/digest';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';

const GHOST_RUN_ID_DIGEST_DOMAIN = 'gimpshop.agent-ghost-run-id.v1';
const GHOST_STAGE_DIGEST_DOMAIN = 'gimpshop.agent-ghost-stage-acts.v1';

export type AgentGhostToolCallProposalV1 = Extract<
  AgentProposalV1,
  { kind: 'tool-call' }
>;

/** One concrete, parser-validated proposal aligned to its visible plan row. */
export interface AgentGhostStageProposalV1 {
  readonly planIndex: number;
  readonly proposal: AgentGhostToolCallProposalV1;
}

export interface AgentGhostPlanIdentityV1 {
  readonly actionDigest: string;
  readonly goalDigest: string;
  readonly plannerVersion: typeof AGENT_LOCAL_PLANNER_VERSION;
  readonly stagingDigest: string;
  readonly syntheticRunId: string;
}

export type AgentGhostPlanV1 =
  | Readonly<{
      readonly kind: 'refused';
      readonly reasonCode: AgentLocalPlannerRefusalCodeV1;
      readonly copy: string;
      readonly detail?: string;
    }>
  | Readonly<
      AgentGhostPlanIdentityV1 & {
        readonly kind: 'storyboard';
        readonly steps: readonly AgentPlanStepV1[];
        readonly predictions: readonly (
          readonly AgentLocalPlannerExpectationPredictionV1[]
        )[];
        readonly unservedClauses: readonly AgentLocalPlannerUnservedClauseV1[];
        readonly stagingProposals: readonly AgentGhostStageProposalV1[];
      }
    >
  | Readonly<
      AgentGhostPlanIdentityV1 & {
        readonly kind: 'single-step';
        readonly proposal: AgentProposalV1;
        readonly stagingProposals: readonly AgentGhostStageProposalV1[];
      }
    >;

export interface PreviewAgentGhostPlanInputV1 {
  readonly goal: string;
  readonly status: AutomationEditorStatus;
  readonly budget: AgentRunBudgetV1;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}

function goalSlug(goal: string): string {
  const slug = goal
    .normalize('NFKD')
    .toLocaleLowerCase('en-US')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 32);
  return slug || 'goal';
}

async function ghostIdentity(
  goalDigest: string,
  actionDigest: string,
  stagingProposals: readonly AgentGhostStageProposalV1[],
  syntheticRunId: string,
): Promise<AgentGhostPlanIdentityV1> {
  const stagingDigest = await digestCanonicalJson(
    stagingProposals.map((entry) => ({
      planIndex: entry.planIndex,
      proposal: entry.proposal,
    })),
    AUTOMATION_CORE_BUDGETS.agentRunProtocol,
    { domain: GHOST_STAGE_DIGEST_DOMAIN },
  );
  return frozen({
    actionDigest,
    goalDigest,
    plannerVersion: AGENT_LOCAL_PLANNER_VERSION,
    stagingDigest,
    syntheticRunId,
  });
}

function compositeStageProposals(
  goal: string,
  planSteps: readonly AgentPlanStepV1[],
): readonly AgentGhostStageProposalV1[] {
  const recipe = matchAgentLocalPlannerCompositeGoalV1(goal);
  if (!recipe) return frozen([]);

  const firstMutationIndex =
    planSteps[0]?.tool === 'gimpshop.inspect_image' ? 1 : 0;
  if (planSteps.length - firstMutationIndex !== recipe.steps.length) {
    return frozen([]);
  }

  const output: AgentGhostStageProposalV1[] = [];
  for (let index = 0; index < recipe.steps.length; index += 1) {
    const recipeStep = recipe.steps[index];
    const planIndex = firstMutationIndex + index;
    const planStep = planSteps[planIndex];
    if (
      !recipeStep ||
      !planStep ||
      planStep.tool !== recipeStep.tool ||
      planStep.targetKind !== recipeStep.targetKind ||
      planStep.operation !== recipeStep.operation
    ) {
      return frozen([]);
    }
    const proposal = parseAgentProposalV1({
      kind: 'tool-call',
      tool: recipeStep.tool,
      args: recipeStep.args,
    });
    if (!proposal || proposal.kind !== 'tool-call') return frozen([]);
    output.push(frozen({ planIndex, proposal }));
  }
  return frozen(output);
}

/**
 * Produces one deterministic, local-only turn-one storyboard.
 *
 * `planArmed` is intentionally false: the live composer does not know the
 * operator's Plan Mode checkbox. Composite offers remain available under the
 * accepted ADR 0013 amendment; a simple goal mirrors the ordinary unarmed
 * run instead of previewing authority the operator did not grant.
 */
export async function previewAgentGhostPlanV1(
  input: PreviewAgentGhostPlanInputV1,
): Promise<AgentGhostPlanV1> {
  const goalDigest = await sha256Text(input.goal, {
    domain: GHOST_RUN_ID_DIGEST_DOMAIN,
  });
  const runId = `ghost-${goalSlug(input.goal)}-${goalDigest.slice(0, 16)}`;
  const observation = await buildAgentObservationV1(
    input.status,
    [],
    undefined,
    undefined,
    undefined,
  );
  const turn = await planLocalTurn({
    goal: input.goal,
    runId,
    turn: 1,
    budget: input.budget,
    observation,
    journal: [],
    readResults: [],
    planArmed: false,
  });

  if (turn.kind === 'refusal') {
    return frozen({
      kind: 'refused' as const,
      reasonCode: turn.reasonCode,
      copy: turn.copy,
      ...(turn.detail === undefined ? {} : { detail: turn.detail }),
    });
  }

  const { actionDigest, proposal } = turn.envelope;
  if (proposal.kind === 'plan-proposal') {
    const stagingProposals = compositeStageProposals(input.goal, proposal.steps);
    const identity = await ghostIdentity(
      goalDigest,
      actionDigest,
      stagingProposals,
      runId,
    );
    const predictions =
      turn.planPredictions?.length === proposal.steps.length
        ? turn.planPredictions
        : proposal.steps.map(() => frozen([]));
    return frozen({
      ...identity,
      kind: 'storyboard' as const,
      steps: frozen([...proposal.steps]),
      predictions: frozen([...predictions]),
      unservedClauses: frozen([...(turn.unservedClauses ?? [])]),
      stagingProposals,
    });
  }

  const stagingProposals =
    proposal.kind === 'tool-call'
      ? frozen([frozen({ planIndex: 0, proposal })])
      : frozen([]);
  const identity = await ghostIdentity(
    goalDigest,
    actionDigest,
    stagingProposals,
    runId,
  );
  return frozen({
    ...identity,
    kind: 'single-step' as const,
    proposal,
    stagingProposals,
  });
}
