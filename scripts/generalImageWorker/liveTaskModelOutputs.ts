/**
 * What a CLI planner/critic answered, for `model-outputs.json`. A CLI turn makes no HTTP call the live task's fetch
 * wrapper could read, so the turn is recorded at the backend boundary from the parsed proposal the provider delivered:
 * role, route, model, the proposal as bounded JSON text, and the critic grades (severity / actionable / pre-existing)
 * found inside it. Only the proposal is read: never an environment, argv or credential.
 */
import { layerProgramTurnUsesSurfaceFacts } from '@/lib/automation/generalImage/layerProgramContract';
import type { GeneralImageLayerProgramContext } from '@/lib/automation/generalImage/layerProgramContract';
import type { AgyCliTurnDiagnostic } from './agyCliProvider';
import { generalImagePlannerUsesCli, type GeneralImageLauncherBackendConfiguration } from './launcherBackend';
import type { GeneralImageWorkerBackend } from './service';

export const MODEL_OUTPUT_TEXT_LIMIT = 16_000;
export const MODEL_OUTPUT_MAX_TURNS = 400;
const GRADE_LIMIT = 64;
/** Caps on the request-side record: at most this many ids, each this long, so a 2 MB request adds a record of a few hundred bytes. */
export const REQUEST_FACT_LIST_LIMIT = 16;
export const REQUEST_FACT_ID_CHARS = 64;
/** The prompt-bytes walk reads at most this many nodes and this many scanned characters of review text. */
const REQUEST_WALK_NODE_LIMIT = 50_000;
const REVIEW_TEXT_SCAN_CHARS = 200_000;
const AGY_INBOX_LIMIT = 64;

export interface LiveCriticGrade { readonly severity?: string; readonly actionable?: boolean; readonly preExisting?: boolean }
/** Request-side facts of one turn: text and counts only, never an image, the prompt text, a key or a header. */
export interface LiveRequestFacts {
  readonly mode: string | null; readonly targetLayerId: string | null; readonly promptTextBytes: number;
  readonly previewCount: number; readonly previewIds: readonly string[];
  readonly failureBriefCodes: readonly string[]; readonly dossierLines: number; readonly uncoveredEntries: number;
  readonly surfaceFactParts: number;
}
/** What the agy provider reported for the turn (retries spent and the envelope outcome); present only for an agy turn. */
export interface LiveAgyTurnFacts {
  readonly invalidJson: number; readonly invalidProposal: number; readonly inactivityRetries: number; readonly protocolErrorRetries: number;
  readonly proposalEnvelope: 'host-wrapped' | 'missing' | null; readonly stage: string; readonly delivery: string;
}
export interface LiveModelOutput {
  readonly startMs: number; readonly role: string; readonly route: string; readonly model: string; readonly kind: string | null;
  readonly text: string; readonly truncated: boolean; readonly grades: readonly LiveCriticGrade[];
  readonly request?: LiveRequestFacts; readonly agy?: LiveAgyTurnFacts;
}
/** The request fields `cliModelOutput` may read: a structural subset of GeneralImageModelRequest, so the shared type is not widened. */
export interface LiveModelRequest {
  readonly role: string; readonly routing: { readonly route: string };
  readonly goal?: string; readonly feedback?: string; readonly userDirections?: readonly string[];
  readonly previews?: readonly { readonly assetId: string }[];
  readonly layerProgram?: GeneralImageLayerProgramContext;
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

const DOSSIER_LINE = /^\[[^\]]+\] (?:Removal witness |Witness hotspot |Product )/u;
const UNCOVERED_LINE = /^(?:Changed regions|Flagged spots) no attached crop shows at 1:1/u;

/** Sums the utf-8 bytes of the request's text, skipping image data URLs, within a node cap. */
function promptTextBytes(request: LiveModelRequest): number {
  let bytes = 0, nodes = 0;
  const walk = (value: unknown, key: string): void => {
    if (++nodes > REQUEST_WALK_NODE_LIMIT || key === 'dataUrl') return;
    if (typeof value === 'string') { if (!value.startsWith('data:')) bytes += Buffer.byteLength(value); return; }
    if (Array.isArray(value)) { for (const item of value) walk(item, ''); return; }
    if (typeof value === 'object' && value !== null) for (const [name, item] of Object.entries(value)) walk(item, name);
  };
  walk(request, '');
  return bytes;
}

/** Counts, from the review text the critic was sent, its dossier lines and the entries of its uncovered-regions line. */
function reviewCounts(instructions: string): { dossierLines: number; uncoveredEntries: number } {
  let dossierLines = 0, uncoveredEntries = 0;
  for (const line of instructions.slice(0, REVIEW_TEXT_SCAN_CHARS).split('\n')) {
    if (DOSSIER_LINE.test(line)) dossierLines++;
    else if (UNCOVERED_LINE.test(line)) {
      uncoveredEntries += (line.match(/\d+,\d+,\d+,\d+/gu) ?? []).length;
      const more = /; and (\d+) more\.$/u.exec(line);
      if (more) uncoveredEntries += Math.min(Number(more[1]), 1_000);
    }
  }
  return { dossierLines, uncoveredEntries };
}

/** The bounded request-side record for a turn. */
export function requestFacts(request: LiveModelRequest): LiveRequestFacts {
  const program = request.layerProgram;
  const { dossierLines, uncoveredEntries } = program?.review ? reviewCounts(program.review.instructions) : { dossierLines: 0, uncoveredEntries: 0 };
  const surfaceFactParts = program && layerProgramTurnUsesSurfaceFacts(program)
    ? program.scene.parts.filter(part => part.luma !== undefined || part.rgb !== undefined || part.periodic !== undefined || part.reflective !== undefined).length : 0;
  const previews = request.previews ?? [];
  return {
    mode: program?.mode ?? null,
    targetLayerId: program?.repair?.targetLayerId.slice(0, REQUEST_FACT_ID_CHARS) ?? null,
    promptTextBytes: promptTextBytes(request),
    previewCount: previews.length,
    previewIds: previews.slice(0, REQUEST_FACT_LIST_LIMIT).map(preview => preview.assetId.slice(0, REQUEST_FACT_ID_CHARS)),
    failureBriefCodes: (program?.repair?.failureBrief ?? []).slice(0, REQUEST_FACT_LIST_LIMIT).map(entry => entry.code),
    dossierLines, uncoveredEntries, surfaceFactParts,
  };
}

/** Holds the agy diagnostics of turns that finished, so each model-outputs record can take its own (a diagnostic is emitted just before the turn returns). */
export function createAgyDiagnosticInbox(): { readonly push: (diagnostic: AgyCliTurnDiagnostic) => void; readonly take: (route: string, taskId?: string) => LiveAgyTurnFacts | undefined } {
  const held: AgyCliTurnDiagnostic[] = [];
  return {
    push: diagnostic => { held.push(diagnostic); if (held.length > AGY_INBOX_LIMIT) held.shift(); },
    take: (route, taskId) => {
      const index = held.map(item => item.route === route && (taskId === undefined || item.taskId === taskId)).lastIndexOf(true);
      if (index < 0) return undefined;
      const [item] = held.splice(index, 1);
      return item && {
        invalidJson: item.invalidJson, invalidProposal: item.invalidProposal, inactivityRetries: item.inactivityRetries,
        protocolErrorRetries: item.protocolErrorRetries, proposalEnvelope: item.proposalEnvelope, stage: item.stage, delivery: item.delivery,
      };
    },
  };
}

export function cliModelOutput(request: LiveModelRequest, result: { readonly proposal: unknown; readonly receipt: { readonly model: string } }, startMs: number, agy?: LiveAgyTurnFacts): LiveModelOutput {
  let json: string;
  try { json = JSON.stringify(result.proposal) ?? ''; } catch { json = ''; }
  const proposal = result.proposal;
  return {
    startMs, role: request.role, route: request.routing.route, model: result.receipt.model,
    kind: isObject(proposal) && typeof proposal.kind === 'string' ? proposal.kind : null,
    text: json.slice(0, MODEL_OUTPUT_TEXT_LIMIT), truncated: json.length > MODEL_OUTPUT_TEXT_LIMIT, grades: criticGrades(proposal),
    request: requestFacts(request), ...(agy ? { agy } : {}),
  };
}

/** Wraps `propose` so each CLI-provider turn (the planner's, or the critic's when it has its own provider) is appended to `sink`, up to the turn cap. API providers are read from their HTTP bodies instead. */
export function captureCliModelTurns(backend: GeneralImageWorkerBackend, configuration: Pick<GeneralImageLauncherBackendConfiguration, 'plannerProvider' | 'criticProvider'>, startClock: () => number, sink: LiveModelOutput[], inbox?: ReturnType<typeof createAgyDiagnosticInbox>): void {
  const propose = backend.propose.bind(backend);
  const criticProvider = configuration.criticProvider ?? configuration.plannerProvider;
  backend.propose = async (request, signal, deadlineAt) => {
    const startMs = startClock();
    let result: Awaited<ReturnType<typeof propose>>;
    try { result = await propose(request, signal, deadlineAt); } catch (error) { inbox?.take(request.routing.route, request.taskId); throw error; }
    if (generalImagePlannerUsesCli(request.role === 'critic' ? criticProvider : configuration.plannerProvider) && sink.length < MODEL_OUTPUT_MAX_TURNS) sink.push(cliModelOutput(request, result, startMs, inbox?.take(request.routing.route, request.taskId)));
    return result;
  };
}
