/**
 * What a CLI planner/critic answered, for `model-outputs.json`. A CLI turn makes no HTTP call the live task's fetch
 * wrapper could read, so the turn is recorded at the backend boundary from the parsed proposal the provider delivered:
 * role, route, model, the proposal as bounded JSON text, and the critic grades (severity / actionable / pre-existing)
 * found inside it. Only the proposal is read: never an environment, argv or credential.
 */
import { layerProgramTurnUsesSurfaceFacts } from '@/lib/automation/generalImage/layerProgramContract';
import type { GeneralImageLayerProgramContext } from '@/lib/automation/generalImage/layerProgramContract';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { formatGeneralImageProposalDiagnostic } from '@/lib/automation/generalImage/proposalDiagnostic';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import type { AgyCliTurnDiagnostic } from './agyCliProvider';
import { projectAgyRequest } from './agyCliProtocol';
import { generalImagePlannerUsesCli, type GeneralImageLauncherBackendConfiguration } from './launcherBackend';
import type { GeneralImageWorkerBackend } from './service';

export const MODEL_OUTPUT_TEXT_LIMIT = 16_000;
export const MODEL_OUTPUT_MAX_TURNS = 400;
const GRADE_LIMIT = 64;
/** Bound on the validator sentence kept on a refused turn. */
export const REFUSAL_DETAIL_LIMIT = 512;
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
  readonly mode: string | null; readonly targetLayerId: string | null; readonly requestStringBytes: number;
  /** utf-8 bytes of the text agy is sent (system append plus every text block of `projectAgyRequest`, images excluded); null off the agy route or when the request cannot be projected. */
  readonly projectedPromptBytes: number | null;
  readonly previewCount: number; readonly previewIds: readonly string[];
  readonly failureBriefCodes: readonly string[]; readonly dossierLines: number; readonly uncoveredEntries: number;
  readonly surfaceFactParts: number;
}
/** What the agy provider reported for the turn (retries spent and the envelope outcome); present only for an agy turn. */
export interface LiveAgyTurnFacts {
  readonly invalidJson: number; readonly invalidProposal: number; readonly inactivityRetries: number; readonly protocolErrorRetries: number;
  readonly proposalEnvelope: 'host-wrapped' | 'missing' | null; readonly stage: string; readonly delivery: string;
  /**
   * Opt-in session reuse (GIA_AGY_SESSION_REUSE=task-role): whether the turn ran under a (task, role) key, reused a warm
   * session, and sent only the continuation blocks. All false on the default stateless route.
   */
  readonly sessionKeyed: boolean; readonly sessionReused: boolean; readonly continuationSent: boolean;
  /**
   * The turn's input tokens served from cache, and the rest (fresh plus cache-written). Total input grows with session
   * history, so the uncached count is the one that shows what reuse saved. Null when the turn reported no usage.
   */
  readonly cachedInputTokens: number | null; readonly uncachedInputTokens: number | null;
}
export interface LiveModelOutput {
  readonly startMs: number; readonly role: string; readonly route: string; readonly model: string; readonly kind: string | null;
  readonly text: string; readonly truncated: boolean; readonly grades: readonly LiveCriticGrade[];
  readonly request?: LiveRequestFacts; readonly agy?: LiveAgyTurnFacts;
  /**
   * Present only on a turn that threw: the provider's closed failure reason (never its text). The entry then has no reply
   * text. `detail` is the validator's operator sentence (it names the failing check, never provider text; bounded) and
   * `diagnostic` its closed path + reason, so a refused plan in this private receipt says which contract check fired.
   */
  readonly refusal?: { readonly reason: string; readonly detail?: string; readonly diagnostic?: string };
}
/** The request fields `cliModelOutput` may read: a structural subset of GeneralImageModelRequest, so the shared type is not widened. */
export interface LiveModelRequest {
  readonly role: string; readonly routing: { readonly route: string };
  readonly taskId?: string;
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

/** Sums the utf-8 bytes of every string in the raw request (ids and fields the agy projection drops included), skipping image data URLs, within a node cap. It is not the prompt size: see `projectedPromptBytes`. */
function requestStringBytes(request: LiveModelRequest): number {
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

/** The utf-8 bytes of the text agy really receives, from the same projection the provider calls on the same request; null when it refuses the request. */
function projectedPromptBytes(request: LiveModelRequest): number | null {
  try {
    const projected = projectAgyRequest(request as unknown as GeneralImageModelRequest);
    let bytes = Buffer.byteLength(projected.systemAppend);
    for (const block of projected.promptBlocks) if (block.type === 'text') bytes += Buffer.byteLength(block.text);
    return bytes;
  } catch { return null; }
}

/** The bounded request-side record for a turn; `projectAgy` adds the projected prompt size (agy turns only). */
export function requestFacts(request: LiveModelRequest, projectAgy = false): LiveRequestFacts {
  const program = request.layerProgram;
  const { dossierLines, uncoveredEntries } = program?.review ? reviewCounts(program.review.instructions) : { dossierLines: 0, uncoveredEntries: 0 };
  const surfaceFactParts = program && layerProgramTurnUsesSurfaceFacts(program)
    ? program.scene.parts.filter(part => part.luma !== undefined || part.rgb !== undefined || part.periodic !== undefined || part.reflective !== undefined).length : 0;
  const previews = request.previews ?? [];
  return {
    mode: program?.mode ?? null,
    targetLayerId: program?.repair?.targetLayerId.slice(0, REQUEST_FACT_ID_CHARS) ?? null,
    requestStringBytes: requestStringBytes(request),
    projectedPromptBytes: projectAgy ? projectedPromptBytes(request) : null,
    previewCount: previews.length,
    previewIds: previews.slice(0, REQUEST_FACT_LIST_LIMIT).map(preview => preview.assetId.slice(0, REQUEST_FACT_ID_CHARS)),
    failureBriefCodes: (program?.repair?.failureBrief ?? []).slice(0, REQUEST_FACT_LIST_LIMIT).map(entry => entry.code),
    dossierLines, uncoveredEntries, surfaceFactParts,
  };
}

/**
 * Holds the agy diagnostics of turns that finished (emitted in the provider's `finally`, so before `propose` settles),
 * so each model-outputs record can take its own. `mark()` is taken before a turn starts and `take(.., since)` only reads
 * diagnostics pushed after it, so a turn that threw before the provider's `finally` (abort, halted, route mismatch,
 * allowance, in-flight cap) cannot take a sibling's earlier diagnostic; the match is route + task id + pushed since the mark.
 */
export function createAgyDiagnosticInbox(): { readonly push: (diagnostic: AgyCliTurnDiagnostic) => void; readonly mark: () => number; readonly take: (route: string, taskId?: string, since?: number) => LiveAgyTurnFacts | undefined } {
  const held: { seq: number; diagnostic: AgyCliTurnDiagnostic }[] = [];
  let seq = 0;
  return {
    push: diagnostic => { held.push({ seq: ++seq, diagnostic }); if (held.length > AGY_INBOX_LIMIT) held.shift(); },
    mark: () => seq,
    take: (route, taskId, since = 0) => {
      const index = held.map(({ seq: at, diagnostic }) => at > since && diagnostic.route === route && (taskId === undefined || diagnostic.taskId === taskId)).lastIndexOf(true);
      if (index < 0) return undefined;
      const [entry] = held.splice(index, 1);
      const item = entry?.diagnostic;
      return item && {
        invalidJson: item.invalidJson, invalidProposal: item.invalidProposal, inactivityRetries: item.inactivityRetries,
        protocolErrorRetries: item.protocolErrorRetries, proposalEnvelope: item.proposalEnvelope, stage: item.stage, delivery: item.delivery,
        sessionKeyed: item.sessionKeyed === true, sessionReused: item.sessionReused === true, continuationSent: item.continuationSent === true,
        cachedInputTokens: item.usage ? item.usage.cachedInputTokens : null,
        uncachedInputTokens: item.usage ? Math.max(0, item.usage.inputTokens - item.usage.cachedInputTokens) : null,
      };
    },
  };
}

export function cliModelOutput(request: LiveModelRequest, result: { readonly proposal: unknown; readonly receipt: { readonly model: string } }, startMs: number, agy?: LiveAgyTurnFacts, projectAgy = false): LiveModelOutput {
  let json: string;
  try { json = JSON.stringify(result.proposal) ?? ''; } catch { json = ''; }
  const proposal = result.proposal;
  return {
    startMs, role: request.role, route: request.routing.route, model: result.receipt.model,
    kind: isObject(proposal) && typeof proposal.kind === 'string' ? proposal.kind : null,
    text: json.slice(0, MODEL_OUTPUT_TEXT_LIMIT), truncated: json.length > MODEL_OUTPUT_TEXT_LIMIT, grades: criticGrades(proposal),
    request: requestFacts(request, projectAgy), ...(agy ? { agy } : {}),
  };
}

/** The record of a turn that threw: request facts, the agy block when one belongs to this turn, the closed failure reason with the validator's detail, and no reply text. */
export function cliRefusedModelOutput(request: LiveModelRequest, error: unknown, startMs: number, agy?: LiveAgyTurnFacts, projectAgy = false): LiveModelOutput {
  const turnError = error instanceof GeneralImageModelTurnError ? error : null;
  const reason = turnError ? turnError.reason : error instanceof Error && error.name === 'AbortError' ? 'aborted' : 'other';
  const model = turnError?.receipt ? turnError.receipt.model : 'unknown';
  const detail = turnError?.detail?.trim();
  return {
    startMs, role: request.role, route: request.routing.route, model, kind: null, text: '', truncated: false, grades: [],
    request: requestFacts(request, projectAgy), ...(agy ? { agy } : {}),
    refusal: {
      reason,
      ...(detail ? { detail: detail.slice(0, REFUSAL_DETAIL_LIMIT) } : {}),
      ...(turnError?.diagnostic ? { diagnostic: formatGeneralImageProposalDiagnostic(turnError.diagnostic) } : {}),
    },
  };
}

/** Wraps `propose` so each CLI-provider turn (the planner's, or the critic's when it has its own provider) is appended to `sink`, up to the turn cap. API providers are read from their HTTP bodies instead. */
export function captureCliModelTurns(backend: GeneralImageWorkerBackend, configuration: Pick<GeneralImageLauncherBackendConfiguration, 'plannerProvider' | 'criticProvider'>, startClock: () => number, sink: LiveModelOutput[], inbox?: ReturnType<typeof createAgyDiagnosticInbox>): void {
  const propose = backend.propose.bind(backend);
  const criticProvider = configuration.criticProvider ?? configuration.plannerProvider;
  backend.propose = async (request, signal, deadlineAt) => {
    const startMs = startClock();
    const since = inbox?.mark() ?? 0;
    const provider = request.role === 'critic' ? criticProvider : configuration.plannerProvider;
    const record = (make: (agy: LiveAgyTurnFacts | undefined, projectAgy: boolean) => LiveModelOutput): void => {
      const agy = inbox?.take(request.routing.route, request.taskId, since);
      if (generalImagePlannerUsesCli(provider) && sink.length < MODEL_OUTPUT_MAX_TURNS) sink.push(make(agy, provider === 'agy-cli'));
    };
    let result: Awaited<ReturnType<typeof propose>>;
    try { result = await propose(request, signal, deadlineAt); } catch (error) { record((agy, projectAgy) => cliRefusedModelOutput(request, error, startMs, agy, projectAgy)); throw error; }
    record((agy, projectAgy) => cliModelOutput(request, result, startMs, agy, projectAgy));
    return result;
  };
}
