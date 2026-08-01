/** Browser boundary for optional, same-device Procedure skill parameter advice. */
import { AGENT_LAYER_BLEND_MODE_IDS } from '../agent/agentDocumentGraph';
import { snapshotPlainData } from '../core/planningGoalSafety';
import { inspectPlanningGoalSafety } from '../core/planningGoalSafety';
import { AUTOMATION_CORE_BUDGETS } from '../core/budgets';
import { digestCanonicalJson, type Sha256Hex } from '../core/digest';
import { localAiCompanionNonce, LOCAL_AI_COMPANION_NONCE_HEADER } from './aiTreatmentCompanion';
import { readBoundedJsonResponseText } from './boundedJsonResponse';
import type { ProcedureSkillProviderParameterV1, ProcedureSkillProviderSummaryV1 } from '../project/memory/procedureSkillRetrieval';

export const LOCAL_PROCEDURE_SKILL_COMPANION_PATH = '/__gimpshop/local-ai/procedure-skill-assignments';
export const PROCEDURE_SKILL_COMPANION_VERSION = 1 as const;
export const PROCEDURE_SKILL_COMPANION_KIND = 'procedure-skill-parameter-advice-v1' as const;
const MAX_BYTES = 16 * 1024;
const MAX_GOAL = 12_000;
const MAX_PARAMETERS = 16;

export interface ProcedureSkillCompanionRequestV1 { readonly version: typeof PROCEDURE_SKILL_COMPANION_VERSION; readonly kind: typeof PROCEDURE_SKILL_COMPANION_KIND; readonly allowRemoteContent: true; readonly goal: string; readonly summary: ProcedureSkillProviderSummaryV1; readonly summaryDigest: Sha256Hex; }
export interface ProcedureSkillAssignmentAdviceV1 { readonly ref: string; readonly value: boolean | number | string; }
export interface ProcedureSkillCompanionResponseV1 { readonly applicability: 'applicable' | 'not-applicable'; readonly assignments: readonly ProcedureSkillAssignmentAdviceV1[]; }

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): boolean { return Object.keys(value).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key)); }
function scalar(parameter: ProcedureSkillProviderParameterV1, value: unknown): value is boolean | number | string {
  if (parameter.type === 'boolean') return typeof value === 'boolean';
  if (parameter.type === 'basis-points') return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;
  return typeof value === 'string' && (AGENT_LAYER_BLEND_MODE_IDS as readonly string[]).includes(value);
}
function summary(value: unknown): ProcedureSkillProviderSummaryV1 | null {
  const source = object(value);
  if (!source || !exact(source, ['operationClasses', 'roleCount', 'targetSetCount', 'worstCase', 'parameters'])
    || !Array.isArray(source.operationClasses) || source.operationClasses.length > 2
    || !source.operationClasses.every((item) => item === 'inspect-image' || item === 'set-layer-properties')
    || !Number.isSafeInteger(source.roleCount) || (source.roleCount as number) < 1 || (source.roleCount as number) > 16
    || !Number.isSafeInteger(source.targetSetCount) || (source.targetSetCount as number) < 0 || (source.targetSetCount as number) > 16
    || !Array.isArray(source.parameters) || source.parameters.length > MAX_PARAMETERS) return null;
  const worst = object(source.worstCase);
  if (!worst || !exact(worst, ['assertions', 'executions', 'inspections', 'mutations'])
    || !Object.values(worst).every((item) => Number.isSafeInteger(item) && typeof item === 'number' && item >= 0 && item <= 64)) return null;
  const parameters: ProcedureSkillProviderParameterV1[] = [];
  for (let index = 0; index < source.parameters.length; index += 1) {
    const parameter = object(source.parameters[index]);
    if (!parameter || !exact(parameter, ['ref', 'type', 'value']) || parameter.ref !== `p${index + 1}`
      || (parameter.type !== 'boolean' && parameter.type !== 'basis-points' && parameter.type !== 'blend-mode')) return null;
    const parsed = { ref: parameter.ref, type: parameter.type, value: parameter.value } as ProcedureSkillProviderParameterV1;
    if (!scalar(parsed, parameter.value)) return null;
    parameters.push(Object.freeze(parsed));
  }
  const roleCount = source.roleCount as number; const targetSetCount = source.targetSetCount as number;
  return Object.freeze({ operationClasses: Object.freeze([...source.operationClasses] as ProcedureSkillProviderSummaryV1['operationClasses']), roleCount, targetSetCount, worstCase: Object.freeze({ assertions: worst.assertions as number, executions: worst.executions as number, inspections: worst.inspections as number, mutations: worst.mutations as number }), parameters: Object.freeze(parameters) });
}

export function parseProcedureSkillCompanionRequestV1(value: unknown): ProcedureSkillCompanionRequestV1 | null {
  const snapshot = snapshotPlainData(value); const source = snapshot.ok ? object(snapshot.value) : null;
  if (!source || !exact(source, ['version', 'kind', 'allowRemoteContent', 'goal', 'summary', 'summaryDigest']) || source.version !== PROCEDURE_SKILL_COMPANION_VERSION || source.kind !== PROCEDURE_SKILL_COMPANION_KIND || source.allowRemoteContent !== true
    || typeof source.goal !== 'string' || source.goal.length < 1 || source.goal.length > MAX_GOAL || !/^[a-f0-9]{64}$/.test(String(source.summaryDigest))) return null;
  if (!inspectPlanningGoalSafety(source.goal).safe) return null;
  const parsedSummary = summary(source.summary);
  return parsedSummary ? Object.freeze({ version: PROCEDURE_SKILL_COMPANION_VERSION, kind: PROCEDURE_SKILL_COMPANION_KIND, allowRemoteContent: true, goal: source.goal, summary: parsedSummary, summaryDigest: source.summaryDigest as Sha256Hex }) : null;
}

export async function procedureSkillCompanionSummaryDigestV1(summary: ProcedureSkillProviderSummaryV1): Promise<Sha256Hex> {
  return digestCanonicalJson(summary, AUTOMATION_CORE_BUDGETS.parser, { domain: PROCEDURE_SKILL_COMPANION_KIND });
}
export async function createProcedureSkillCompanionRequestV1(goal: unknown, summaryValue: unknown): Promise<ProcedureSkillCompanionRequestV1 | null> {
  if (typeof goal !== 'string' || !inspectPlanningGoalSafety(goal).safe) return null;
  const parsedSummary = summary(summaryValue); if (!parsedSummary) return null;
  return Object.freeze({ version: PROCEDURE_SKILL_COMPANION_VERSION, kind: PROCEDURE_SKILL_COMPANION_KIND, allowRemoteContent: true, goal, summary: parsedSummary, summaryDigest: await procedureSkillCompanionSummaryDigestV1(parsedSummary) });
}
export async function verifyProcedureSkillCompanionRequestV1(value: unknown): Promise<ProcedureSkillCompanionRequestV1 | null> {
  const parsed = parseProcedureSkillCompanionRequestV1(value); if (!parsed || !inspectPlanningGoalSafety(parsed.goal).safe) return null;
  return (await procedureSkillCompanionSummaryDigestV1(parsed.summary)) === parsed.summaryDigest ? parsed : null;
}

export function parseProcedureSkillCompanionResponseV1(value: unknown, expected: ProcedureSkillProviderSummaryV1): ProcedureSkillCompanionResponseV1 | null {
  const source = object(value);
  if (!source || !exact(source, ['applicability', 'assignments']) || (source.applicability !== 'applicable' && source.applicability !== 'not-applicable') || !Array.isArray(source.assignments) || source.assignments.length > MAX_PARAMETERS) return null;
  if (source.applicability === 'not-applicable' && source.assignments.length !== 0) return null;
  const byRef = new Map(expected.parameters.map((parameter) => [parameter.ref, parameter]));
  const seen = new Set<string>(); const assignments: ProcedureSkillAssignmentAdviceV1[] = [];
  for (const item of source.assignments) {
    const assignment = object(item); if (!assignment || !exact(assignment, ['ref', 'value']) || typeof assignment.ref !== 'string') return null;
    const parameter = byRef.get(assignment.ref); if (!parameter || seen.has(parameter.ref) || !scalar(parameter, assignment.value)) return null;
    seen.add(parameter.ref); assignments.push(Object.freeze({ ref: parameter.ref, value: assignment.value }));
  }
  return Object.freeze({ applicability: source.applicability, assignments: Object.freeze(assignments) });
}

/** This request only returns scalar advice. It never creates a binding or execution grant. */
export async function requestProcedureSkillCompanionAdviceV1(request: ProcedureSkillCompanionRequestV1, options: { documentRef?: Pick<Document, 'querySelector'>; fetcher?: typeof fetch; locationRef?: Pick<Location, 'origin'>; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<ProcedureSkillCompanionResponseV1> {
  const parsed = await verifyProcedureSkillCompanionRequestV1(request); if (!parsed) throw new TypeError('Invalid Procedure skill companion request.');
  const nonce = localAiCompanionNonce(options.documentRef ?? document); if (!nonce) throw new Error('Local AI companion is not enabled for this development server.');
  if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Cancelled.', 'AbortError');
  const controller = new AbortController(); let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, options.timeoutMs ?? 15_000));
  const cancel = () => controller.abort(options.signal?.reason); options.signal?.addEventListener('abort', cancel, { once: true });
  try {
    const fetcher = options.fetcher ?? fetch; const origin = (options.locationRef ?? window.location).origin;
    const response = await fetcher(new URL(LOCAL_PROCEDURE_SKILL_COMPANION_PATH, origin), { method: 'POST', credentials: 'same-origin', signal: controller.signal, headers: { Accept: 'application/json', 'Content-Type': 'application/json', [LOCAL_AI_COMPANION_NONCE_HEADER]: nonce }, body: JSON.stringify(parsed) });
    const text = await readBoundedJsonResponseText(response, { maxBytes: MAX_BYTES, signal: controller.signal });
    let wire: unknown = null; try { wire = text === null ? null : JSON.parse(text); } catch { /* closed below */ }
    const advice = response.ok ? parseProcedureSkillCompanionResponseV1(wire, parsed.summary) : null;
    if (!advice) throw new Error('Invalid Procedure skill companion response.');
    return advice;
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Cancelled.', 'AbortError');
    if (timedOut) throw new DOMException('Timed out.', 'TimeoutError');
    throw error;
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', cancel); }
}
