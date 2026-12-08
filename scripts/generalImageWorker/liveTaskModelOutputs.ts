/**
 * What a CLI planner/critic answered, for `model-outputs.json`. A CLI turn makes no HTTP call the live task's fetch
 * wrapper could read, so the turn is recorded at the backend boundary from the parsed proposal the provider delivered:
 * role, route, model, the proposal as bounded JSON text, and the critic grades (severity / actionable / pre-existing)
 * found inside it. Only the proposal is read: never an environment, argv or credential.
 */
import { generalImagePlannerUsesCli, type GeneralImageLauncherBackendConfiguration } from './launcherBackend';
import type { GeneralImageWorkerBackend } from './service';

export const MODEL_OUTPUT_TEXT_LIMIT = 16_000;
export const MODEL_OUTPUT_MAX_TURNS = 400;
const GRADE_LIMIT = 64;

export interface LiveCriticGrade { readonly severity?: string; readonly actionable?: boolean; readonly preExisting?: boolean }
export interface LiveModelOutput {
  readonly startMs: number; readonly role: string; readonly route: string; readonly model: string; readonly kind: string | null;
  readonly text: string; readonly truncated: boolean; readonly grades: readonly LiveCriticGrade[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every record in the proposal that carries a grade field, in document order. */
export function criticGrades(proposal: unknown): LiveCriticGrade[] {
  const grades: LiveCriticGrade[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (grades.length >= GRADE_LIMIT || depth > 12) return;
    if (Array.isArray(value)) { for (const item of value) walk(item, depth + 1); return; }
    if (!isObject(value)) return;
    const { severity, actionable, preExisting } = value;
    if (typeof severity === 'string' || typeof actionable === 'boolean' || typeof preExisting === 'boolean') {
      grades.push({ ...(typeof severity === 'string' ? { severity: severity.slice(0, 16) } : {}), ...(typeof actionable === 'boolean' ? { actionable } : {}), ...(typeof preExisting === 'boolean' ? { preExisting } : {}) });
    }
    for (const item of Object.values(value)) walk(item, depth + 1);
  };
  walk(proposal, 0);
  return grades;
}

export function cliModelOutput(request: { readonly role: string; readonly routing: { readonly route: string } }, result: { readonly proposal: unknown; readonly receipt: { readonly model: string } }, startMs: number): LiveModelOutput {
  let json: string;
  try { json = JSON.stringify(result.proposal) ?? ''; } catch { json = ''; }
  const proposal = result.proposal;
  return {
    startMs, role: request.role, route: request.routing.route, model: result.receipt.model,
    kind: isObject(proposal) && typeof proposal.kind === 'string' ? proposal.kind : null,
    text: json.slice(0, MODEL_OUTPUT_TEXT_LIMIT), truncated: json.length > MODEL_OUTPUT_TEXT_LIMIT, grades: criticGrades(proposal),
  };
}

/** Wraps `propose` so each CLI-provider turn (the planner's, or the critic's when it has its own provider) is appended to `sink`, up to the turn cap. API providers are read from their HTTP bodies instead. */
export function captureCliModelTurns(backend: GeneralImageWorkerBackend, configuration: Pick<GeneralImageLauncherBackendConfiguration, 'plannerProvider' | 'criticProvider'>, startClock: () => number, sink: LiveModelOutput[]): void {
  const propose = backend.propose.bind(backend);
  const criticProvider = configuration.criticProvider ?? configuration.plannerProvider;
  backend.propose = async (request, signal, deadlineAt) => {
    const startMs = startClock();
    const result = await propose(request, signal, deadlineAt);
    if (generalImagePlannerUsesCli(request.role === 'critic' ? criticProvider : configuration.plannerProvider) && sink.length < MODEL_OUTPUT_MAX_TURNS) sink.push(cliModelOutput(request, result, startMs));
    return result;
  };
}
