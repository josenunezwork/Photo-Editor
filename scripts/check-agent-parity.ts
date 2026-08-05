/**
 * Agent-command parity gate (IMP18 Lane A).
 *
 * Every id in `editorCommandCatalogPin.ts` must carry a deliberate, recorded
 * exposure decision in `agentCommandParityDecisions.ts`, and the recorded tier
 * must agree with what the Agent Run tool surface can actually do. Before this
 * gate existed there were 407 pinned commands and 0 recorded decisions, so a new
 * command could be silently unreachable (IMP16 shipped ten) or silently
 * reachable (`editor.filter.lens-correction` became provider-callable the moment
 * it was registered with scalar params and no seed).
 *
 * Rules:
 *  R1. No undecided id and no orphan decision — the pin and the decisions table
 *      cover each other exactly, every tier parses to the closed union, and no
 *      rationale is blank after trimming.
 *  R2. No unreachable `agent-run` — a tier of `agent-run` without a typed
 *      reachability row claims exposure the harness cannot deliver.
 *  R3. No undeclared reachability — a reachability row whose decision is not
 *      `agent-run` is the exposure-by-omission bug itself.
 *  R4. Registry closure — every member of every agent registry is either claimed
 *      by a reachability row or excused with a reason, and no excuse is stale.
 *
 * Reachability means the Agent Run typed tool surface (`AGENT_TOOL_NAMES`, 16
 * tools) can cause a command's effect. The Automation-panel bridge's generic
 * `run-editor-command` is deliberately excluded: it is a human-visible inbox,
 * not a provider tool, and counting it would make all 407 ids "reachable".
 *
 * The gate reads the tree; the tree never reads the gate. If a decision and the
 * code disagree, the decision is wrong until an owner says otherwise — fix the
 * data, never the rules.
 */
import {
  AGENT_COMMAND_PARITY_DECISIONS_V1,
  AGENT_COMMAND_PARITY_TIERS_V1,
  AGENT_COMMAND_REACHABILITY_V1,
  AGENT_OPS_WITHOUT_MENU_COMMANDS_V1,
  AGENT_PARITY_REGISTRY_CLOSURE_V1,
  parseAgentCommandParityTierV1,
  type AgentCommandParityTierV1,
} from '../src/lib/automation/agent/agentCommandParityDecisions';
import { PINNED_EDITOR_COMMANDS } from '../src/lib/automation/recipe/editorCommandCatalogPin';

const OWN = Object.prototype.hasOwnProperty;

export interface AgentParityViolation {
  rule: string;
  subject: string;
  evidence: string;
}

export interface AgentParityRegistryInput {
  readonly surface: string;
  readonly registry: string;
  readonly members: readonly string[];
}

export interface AgentParityInputs {
  readonly pinnedIds: readonly string[];
  readonly decisions: Readonly<Record<string, { readonly tier: string; readonly rationale: string }>>;
  readonly reachability: Readonly<Record<string, { readonly surface: string; readonly op: string }>>;
  readonly excused: Readonly<Record<string, string>>;
  readonly registries: readonly AgentParityRegistryInput[];
}

/** Own-property keys only, so an inherited key can never satisfy a rule. */
function ownKeys(source: Readonly<Record<string, unknown>>): string[] {
  return Object.keys(source).filter((key) => OWN.call(source, key));
}

export function collectAgentParityViolations(inputs: AgentParityInputs): AgentParityViolation[] {
  const violations: AgentParityViolation[] = [];
  const pinned = new Set(inputs.pinnedIds);

  // R1 — every pinned id decided, with a parseable tier and a real rationale.
  for (const id of inputs.pinnedIds) {
    if (!OWN.call(inputs.decisions, id)) {
      violations.push({ rule: 'R1 undecided id', subject: id, evidence: 'pinned command has no parity decision' });
      continue;
    }
    const decision = inputs.decisions[id]!;
    if (parseAgentCommandParityTierV1(decision.tier) === null) {
      violations.push({ rule: 'R1 unparseable tier', subject: id, evidence: `tier ${JSON.stringify(decision.tier)} is outside ${AGENT_COMMAND_PARITY_TIERS_V1.join(' | ')}` });
    }
    if (typeof decision.rationale !== 'string' || decision.rationale.trim().length === 0) {
      violations.push({ rule: 'R1 blank rationale', subject: id, evidence: 'a decision without a reason is the omission this gate exists to end' });
    }
  }

  // R1 — and no decision for a command that no longer exists.
  for (const id of ownKeys(inputs.decisions)) {
    if (!pinned.has(id)) {
      violations.push({ rule: 'R1 orphan decision', subject: id, evidence: 'decision names an id that is not in the pin' });
    }
  }

  // R2/R3 — the tier and the reachability claim must move together.
  for (const id of inputs.pinnedIds) {
    if (!OWN.call(inputs.decisions, id)) continue;
    const tier = inputs.decisions[id]!.tier;
    const reachable = OWN.call(inputs.reachability, id);
    if (tier === 'agent-run' && !reachable) {
      violations.push({ rule: 'R2 unreachable agent-run', subject: id, evidence: 'tier claims exposure the Agent Run tool surface cannot deliver' });
    }
    if (tier !== 'agent-run' && reachable) {
      const row = inputs.reachability[id]!;
      violations.push({ rule: 'R3 undeclared reachability', subject: id, evidence: `reachable via ${row.surface} (${row.op}) but tiered ${tier}` });
    }
  }

  for (const id of ownKeys(inputs.reachability)) {
    if (!pinned.has(id)) {
      violations.push({ rule: 'R3 orphan reachability', subject: id, evidence: 'reachability row names an id that is not in the pin' });
    }
  }

  // R4 — registry closure: claimed, or excused with a reason, never neither.
  const claimed = new Set<string>();
  for (const id of ownKeys(inputs.reachability)) {
    const row = inputs.reachability[id]!;
    claimed.add(`${row.surface}:${row.op}`);
  }
  const registryKeys = new Set<string>();
  for (const registry of inputs.registries) {
    for (const member of registry.members) {
      const key = `${registry.surface}:${member}`;
      registryKeys.add(key);
      if (claimed.has(key)) continue;
      const excuse = OWN.call(inputs.excused, key) ? inputs.excused[key] : undefined;
      if (typeof excuse !== 'string' || excuse.trim().length === 0) {
        violations.push({ rule: 'R4 unclaimed registry member', subject: key, evidence: `${registry.registry} member is neither claimed by a reachability row nor excused` });
      }
    }
  }

  for (const key of ownKeys(inputs.excused)) {
    if (!registryKeys.has(key)) {
      violations.push({ rule: 'R4 stale excuse', subject: key, evidence: 'excuse names something that is not a member of any swept registry' });
    } else if (claimed.has(key)) {
      violations.push({ rule: 'R4 stale excuse', subject: key, evidence: 'excused member is in fact claimed by a reachability row' });
    }
  }

  // R4, the other direction: a claim on a swept surface must name a real
  // registry member. Without this, a row could tier an id `agent-run` against an
  // op the surface does not actually expose, and closure alone would not notice.
  const sweptSurfaces = new Set(inputs.registries.map((registry) => registry.surface));
  for (const id of ownKeys(inputs.reachability)) {
    const row = inputs.reachability[id]!;
    if (!sweptSurfaces.has(row.surface)) continue;
    if (!registryKeys.has(`${row.surface}:${row.op}`)) {
      violations.push({ rule: 'R4 unknown claim', subject: id, evidence: `claims ${row.surface} op ${JSON.stringify(row.op)}, which that surface's registry does not expose` });
    }
  }

  return violations;
}

export function summarizeAgentParityTiers(
  decisions: Readonly<Record<string, { readonly tier: string; readonly rationale: string }>>,
): Record<AgentCommandParityTierV1, number> {
  const totals: Record<AgentCommandParityTierV1, number> = { 'agent-run': 0, 'reviewed-local': 0, 'manual-only': 0 };
  for (const id of ownKeys(decisions)) {
    const tier = parseAgentCommandParityTierV1(decisions[id]!.tier);
    if (tier !== null) totals[tier] += 1;
  }
  return totals;
}

function run(): void {
  const inputs: AgentParityInputs = {
    pinnedIds: PINNED_EDITOR_COMMANDS.map((command) => command.id),
    decisions: AGENT_COMMAND_PARITY_DECISIONS_V1,
    reachability: AGENT_COMMAND_REACHABILITY_V1,
    excused: AGENT_OPS_WITHOUT_MENU_COMMANDS_V1,
    registries: AGENT_PARITY_REGISTRY_CLOSURE_V1,
  };
  const violations = collectAgentParityViolations(inputs);

  if (violations.length > 0) {
    console.error(`check-agent-parity: ${violations.length} violation(s)\n`);
    for (const violation of violations) {
      console.error(`  ${violation.subject}\n    rule: ${violation.rule}\n    ${violation.evidence}\n`);
    }
    process.exit(1);
  }

  const totals = summarizeAgentParityTiers(inputs.decisions);
  const decided = ownKeys(inputs.decisions).length;
  const reachabilityRows = ownKeys(inputs.reachability).length;
  const excusedCount = ownKeys(inputs.excused).length;
  console.log(`check-agent-parity: clean (${decided} decisions · ${totals['agent-run']} agent-run · ${totals['reviewed-local']} reviewed-local · ${totals['manual-only']} manual-only)`);
  console.log(`check-agent-parity: ${reachabilityRows} reachability rows over ${inputs.registries.length} registries (${excusedCount} member(s) excused)`);
}

// CLI entrypoint (vite-node scripts/check-agent-parity.ts). Vitest imports the
// pure collector and drives it with fixtures instead.
if (!process.env.VITEST) run();
