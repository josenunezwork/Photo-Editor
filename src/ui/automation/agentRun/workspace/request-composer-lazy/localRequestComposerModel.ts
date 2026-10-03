import { getOpDefinition, type SliderParamSpec } from '@/engine/ops/registry';
import { AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP } from '@/lib/automation/agent/agentGoalPreflight';
import { parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import {
  AGENT_LOCAL_PLANNER_INTENTS_V1,
  AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1,
  buildAgentLocalPlannerProposalV1,
  classifyAgentLocalPlannerMatchedCompoundV1,
  matchAgentLocalPlannerGoalV1,
  segmentAgentLocalPlannerGoalClausesV1,
  type AgentLocalPlannerIntentV1,
} from '@/lib/automation/agent/local/agentLocalPlannerLexicon';
import { isRecord } from '@/lib/guards';
import { localRequestClauseCopy } from './localRequestComposerCopy';

export const LOCAL_REQUEST_MAX_EDITS = AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1;
export const LOCAL_REQUEST_NUMBER_CHAR_CAP = 32;

interface Operation {
  readonly intent: AgentLocalPlannerIntentV1;
  readonly label: string;
  readonly phrase: string;
  readonly fields: readonly SliderParamSpec[];
}

const supportedIds = new Set([
  'adjust-exposure', 'adjust-brightness-contrast', 'adjust-vibrance',
  'adjust-color-temperature', 'adjust-sharpen', 'adjust-vignette',
  'adjust-clarity', 'adjust-posterize', 'adjust-solarize', 'adjust-invert', 'adjust-sepia',
]);

export const LOCAL_REQUEST_OPERATIONS: readonly Operation[] = AGENT_LOCAL_PLANNER_INTENTS_V1
  .filter((intent) => supportedIds.has(intent.id))
  .flatMap((intent) => {
    const op = intent.adjustmentOp ?? intent.effectOp;
    if (!op) return [];
    const definition = getOpDefinition(op);
    const admitted = definition.params.filter((field) => !(op === 'sharpen' && field.name === 'scale'));
    if (admitted.some((field) => field.kind !== 'slider' && field.kind !== 'angle')) return [];
    return [{
      intent,
      label: definition.label,
      phrase: intent.id.slice('adjust-'.length).replace(/-/gu, ' '),
      fields: admitted.filter((field): field is SliderParamSpec => field.kind === 'slider' || field.kind === 'angle'),
    }];
  });

export interface LocalRequestDraft {
  readonly id: string;
  readonly values: Readonly<Record<string, string>>;
}

export function newLocalRequestDraft(id: string): LocalRequestDraft | null {
  const operation = LOCAL_REQUEST_OPERATIONS.find((entry) => entry.intent.id === id);
  if (!operation) return null;
  return { id, values: Object.fromEntries(operation.fields.map((field) => [field.name, String(field.defaultValue)])) };
}

function parseLocalRequestNumber(raw: string | undefined, field: SliderParamSpec): number | null {
  if (raw === undefined || raw.length > LOCAL_REQUEST_NUMBER_CHAR_CAP ||
    !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(raw.trim())) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= field.min && value <= field.max ? value : null;
}

function localRequestNumberLiteral(value: number): string | null {
  // Native numericLiteralPattern binds the number's own spelling, which must
  // also fit the local planner's decimal grammar.
  const literal = value.toString();
  return literal.includes('e') ? null : literal;
}

export function localRequestNumber(raw: string | undefined, field: SliderParamSpec): number | null {
  const value = parseLocalRequestNumber(raw, field);
  return value !== null && localRequestNumberLiteral(value) !== null ? value : null;
}

export interface LocalRequestAdmission {
  readonly text: string | null;
  readonly reason: 'emptyRequest' | 'invalid' | 'representation' | 'refused' | 'noOp' | null;
}

/** Every parsed clause must retain its ordered operation and every exact numeric binding. */
export function admitLocalRequest(drafts: readonly LocalRequestDraft[]): LocalRequestAdmission {
  if (!drafts.length) return { text: null, reason: 'emptyRequest' };
  if (drafts.length > LOCAL_REQUEST_MAX_EDITS || new Set(drafts.map((draft) => draft.id)).size !== drafts.length) {
    return { text: null, reason: 'refused' };
  }
  const clauses: string[] = [];
  let refusal: LocalRequestAdmission['reason'] = null;
  for (const draft of drafts) {
    const operation = LOCAL_REQUEST_OPERATIONS.find((entry) => entry.intent.id === draft.id);
    if (!operation) return { text: null, reason: 'refused' };
    const params: Record<string, number> = {};
    const bindings: string[] = [];
    for (const field of operation.fields) {
      const value = parseLocalRequestNumber(draft.values[field.name], field);
      if (value === null) return { text: null, reason: 'invalid' };
      const literal = localRequestNumberLiteral(value);
      if (literal === null) return { text: null, reason: 'representation' };
      params[field.name] = value;
      const name = field.name.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US');
      bindings.push(`${name} ${literal}`);
    }
    const clause = localRequestClauseCopy(operation.phrase, Boolean(operation.intent.effectOp), bindings);
    clauses.push(clause);
    const match = matchAgentLocalPlannerGoalV1(clause);
    if (match.kind !== 'matched' || match.intent.id !== draft.id) {
      refusal = 'refused';
      continue;
    }
    const built = buildAgentLocalPlannerProposalV1(match.intent, clause, { activeLayer: null, activeLayerHandle: null });
    if (!built.ok) {
      refusal = built.reason === 'no-op' && refusal !== 'refused' ? 'noOp' : 'refused';
      continue;
    }
    const parsed = built.tool === 'gimpshop.add_adjustment'
      ? parseAgentAddAdjustmentV1(built.args) : parseAgentManageEffectV1(built.args);
    const builtParams = built.args.params;
    if (!parsed || built.tool !== operation.intent.tool || built.args.target !== 'document' ||
      built.args.op !== (operation.intent.adjustmentOp ?? operation.intent.effectOp) ||
      !isRecord(builtParams) || Object.keys(builtParams).length !== Object.keys(params).length ||
      Object.entries(params).some(([name, value]) => builtParams[name] !== value)) refusal = 'refused';
  }
  const text = clauses.join('\n');
  if (text.length > AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP) return { text: null, reason: 'refused' };
  const segmented = segmentAgentLocalPlannerGoalClausesV1(text);
  if (!segmented || segmented.length !== drafts.length) return { text, reason: 'refused' };
  const compound = classifyAgentLocalPlannerMatchedCompoundV1(text);
  if (drafts.length === 1 ? compound.kind !== 'not-compound' :
    compound.kind !== 'route-existing-plan' || compound.clauses.length !== drafts.length ||
    compound.clauses.some((clause, index) => clause.intent.id !== drafts[index]?.id)) {
    return { text, reason: 'refused' };
  }
  return { text, reason: refusal };
}
