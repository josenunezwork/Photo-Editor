/**
 * The stand-in engine's scripted backend and compute runner: what the real engine service calls in place of a model
 * provider and the Docker sandbox.
 *
 * Nothing here reads a credential, opens a socket or calls `fetch`; every answer is computed from the request and the
 * scenario. The status reports worker id `replay-engine`, which the page already shows as a replay engine, and every
 * summary starts with `STANDIN_LABEL`, so a scripted result cannot pass for real work. Each call is journalled before
 * its answer leaves (journal.ts).
 *
 * `startStandinEngine` starts the real engine service with them. Pairing, the origin and token checks, the scheduler
 * and the spend ledger are the shipped service code, unchanged: this is a caller of the service, like its process
 * tests. The ledger stays in memory (no reservation file), the token is random per start as the real one, and a port
 * that anything already answers on is refused, so the stand-in never shares a port with a real engine.
 */
import { connect } from 'node:net';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageModelReceipt, GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImageProposal, GeneralImageServiceRequest, GeneralImageServiceResult, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { REPLAY_ENGINE_ID } from '../generalImageWorker/replayService';
import { allowedOrigin, createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from '../generalImageWorker/service';
import { createStandinJournal, type StandinJournal } from './journal';
import { standinBehaviourFor, type StandinBehaviour, type StandinScenario } from './scenario';

export const STANDIN_LABEL = 'Stand-in engine — scripted, nothing generated or charged';
const WARM_LAYER_ID = 'standin-warm';

/** Decodes which code-drawn picture a request carries; null when it cannot tell. */
export type StandinPictureIdentifier = (request: GeneralImageModelRequest) => number | null;

export interface StandinBackendOptions {
  readonly scenario: StandinScenario;
  readonly journal: StandinJournal;
  readonly identify?: StandinPictureIdentifier;
}

interface TaskState {
  readonly sendIndex: number;
  readonly behaviour: StandinBehaviour;
  pictureIndex: number | null;
  planned: boolean;
  asked: boolean;
}

/** What the stand-in calls its image service, so the page's "Goes to" lists it as the stand-in, not a provider. */
export const STANDIN_IMAGE_SERVICE_NAME = 'stand-in';

/**
 * The status the real service checks its routing policy against, marked as the replay engine for the page. Its image
 * service is named the stand-in. The planner provider cannot be: the page accepts only real planner provider ids in a
 * routing policy, so it keeps the test policy's.
 */
export function standinStatus(): GeneralImageWorkerStatus {
  const { imageVariants: _retired, ...status } = candidateFixtureStatus;
  return { ...status, workerId: REPLAY_ENGINE_ID, imageService: { ...status.imageService, provider: STANDIN_IMAGE_SERVICE_NAME, model: STANDIN_IMAGE_SERVICE_NAME } };
}

function receiptFor(request: GeneralImageModelRequest, costMicros: number): GeneralImageModelReceipt {
  const route = GENERAL_IMAGE_TEST_POLICY[request.routing.route];
  // Reserving the full ceiling lets any reported cost up to it settle as reported (modelObservedCost.ts).
  return {
    taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId,
    route: request.routing.route, model: route.model, reservedMicros: route.maxCostMicrosPerCall,
    usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: Math.min(costMicros, route.maxCostMicrosPerCall) },
  };
}

/** The layer language has no whole-photo place, so the plan names one scene part together with everything outside it. */
function wholePhoto(part: Readonly<{ id: string }> | undefined, receipt: GeneralImageModelReceipt) {
  if (!part) throw new GeneralImageModelTurnError('invalid-proposal', receipt, 'stand-in needs at least one scene part to name the whole photo');
  return { union: [{ part: part.id }, { not: { part: part.id } }] };
}

function planProposal(request: GeneralImageModelRequest, receipt: GeneralImageModelReceipt): GeneralImageProposal {
  if (request.layerProgram) {
    return {
      kind: 'layer-program-plan',
      intent: [{ id: 'standin-warm-intent', layerId: WARM_LAYER_ID, say: 'Warm the whole photo slightly.' }],
      queries: [],
      pre: [{ id: WARM_LAYER_ID, kind: 'adjust', where: wholePhoto(request.layerProgram.scene.parts[0], receipt), node: { type: 'color-temperature', params: { temperature: 0.2, tint: 0 } } }],
      reframe: null, post: [], summary: STANDIN_LABEL,
    } as GeneralImageProposal;
  }
  if (request.imageServicesAllowed) return { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Warm the whole photo slightly.', explanation: STANDIN_LABEL };
  return { kind: 'finish', outcome: 'unsupported', summary: `${STANDIN_LABEL}: this request allows neither a layer program nor an image edit.`, unmet: [] };
}

function reviewProposal(request: GeneralImageModelRequest, needsLook: boolean): GeneralImageProposal {
  const review = request.layerProgram!.review!;
  if (review.candidateLabels) {
    return { kind: 'layer-program-rank', decision: { winner: review.candidateLabels[0]!, ranking: [...review.candidateLabels], reason: STANDIN_LABEL, defectBox: null } } as GeneralImageProposal;
  }
  return {
    kind: 'layer-program-review',
    findings: needsLook ? review.allowedLayerIds.slice(0, 1).map(layerId => ({
      layerId, primitive: 'intent', about: 'intent', result: 'fail', box: null, preExisting: false, matchesControl: false,
      note: `${STANDIN_LABEL}: scripted to need a look.`,
    })) : [],
    summary: needsLook ? `${STANDIN_LABEL}: scripted to need a look.` : STANDIN_LABEL,
  } as GeneralImageProposal;
}

function critiqueProposal(request: GeneralImageModelRequest, needsLook: boolean): GeneralImageProposal {
  const ids = request.requirements.map(item => item.id);
  const summary = needsLook ? `${STANDIN_LABEL}: scripted to need a look.` : STANDIN_LABEL;
  const views = request.qualityEvidence?.views ?? [];
  const sourceView = views.find(view => view.role === 'source' && view.kind === 'individual-full')?.viewId ?? 'source-full';
  const candidateView = views.find(view => view.role === 'candidate' && view.kind === 'individual-full')?.viewId ?? 'candidate-full';
  return {
    kind: 'critique', verdict: needsLook ? 'revise' : 'accept', summary, issues: needsLook ? [summary] : [],
    metRequirementIds: needsLook ? [] : ids, unmetRequirementIds: needsLook ? ids : [],
    ...(request.qualityEvidence && ids[0] ? { qualityEvidence: {
      version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence.viewSetDigest,
      findings: [{
        requirementId: ids[0], viewIds: [sourceView, candidateView], bbox: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
        category: needsLook ? 'matte-edge' : 'lighting', sourceObservation: 'Scripted.', candidateObservation: summary,
        origin: needsLook ? 'inherited' : 'intentional-or-valid', disposition: needsLook ? 'defect' : 'nonissue',
        severity: needsLook ? 'minor' : 'none', confidence: 'high', suggestedIntervention: needsLook ? 'local-compositing' : 'none',
      }],
    } } : {}),
  } as GeneralImageProposal;
}

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason as Error); return; }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(timer); reject(signal.reason as Error); }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** The scripted backend and runner to pass to `createGeneralImageWorkerService`, plus how many answers are outstanding. */
export function createStandinBackend(options: StandinBackendOptions): Readonly<{ backend: GeneralImageWorkerBackend; runner: GeneralImageComputeRunner; inFlight: () => number }> {
  const { scenario, journal } = options;
  const tasks = new Map<string, TaskState>();
  let sends = 0;
  let inFlight = 0;

  const taskFor = (taskId: string): TaskState => {
    let task = tasks.get(taskId);
    if (!task) {
      sends += 1;
      task = { sendIndex: sends, behaviour: standinBehaviourFor(scenario, sends), pictureIndex: null, planned: false, asked: false };
      tasks.set(taskId, task);
    }
    return task;
  };

  async function propose(request: GeneralImageModelRequest, signal: AbortSignal): Promise<GeneralImageModelTurnResult> {
    const task = taskFor(request.taskId);
    const mode = request.layerProgram?.mode ?? null;
    const planTurn = request.role === 'planner' && (mode === null || mode === 'plan');
    const sent = planTurn && !task.planned;
    if (sent) task.pictureIndex = options.identify?.(request) ?? null;
    const kind = task.behaviour.kind;
    // Refusal, failure, question and wait script the task's first planner turn only; everything after it answers as fine.
    const scripted = sent ? kind : kind === 'needs-look' ? 'needs-look' : 'fine';
    const reportedMicros = scripted === 'fail' ? 0 : scenario.turnCostMicros;
    inFlight += 1;
    try {
      journal.record({
        kind: 'turn', role: request.role, mode, taskId: request.taskId, sendIndex: task.sendIndex,
        sent, pictureIndex: task.pictureIndex, inFlight, behaviour: scripted, reportedMicros,
      });
      if (sent) task.planned = true;
      const receipt = receiptFor(request, reportedMicros);
      const answer = (proposal: GeneralImageProposal): GeneralImageModelTurnResult => ({ proposal, receipt });
      if (task.behaviour.kind === 'slow' && sent) {
        try {
          await waitFor(task.behaviour.ms, signal);
        } catch (error) {
          journal.record({
            kind: 'aborted', role: request.role, mode, taskId: request.taskId, sendIndex: task.sendIndex,
            sent: false, pictureIndex: task.pictureIndex, inFlight, behaviour: scripted, reportedMicros: -reportedMicros,
          });
          throw error;
        }
      }
      if (scripted === 'fail') throw new Error('Stand-in engine: scripted failure.');
      if (scripted === 'refuse') throw new GeneralImageModelTurnError('provider-refused', receipt, 'stand-in scripted refusal', 'provider-rejected');
      if (scripted === 'question' && !task.asked) {
        task.asked = true;
        return answer({ kind: 'question', question: `${STANDIN_LABEL}: should the warm tint be stronger or lighter?`, options: ['Stronger', 'Lighter'] });
      }
      const needsLook = task.behaviour.kind === 'needs-look';
      // A layer-program review arrives with the critic role; it wants a review answer, not a critique (as the replay engine answers).
      if (mode === 'review') return answer(reviewProposal(request, needsLook));
      if (request.role === 'critic') return answer(critiqueProposal(request, needsLook));
      if (mode === 'repair') {
        return answer({ kind: 'layer-program-cannot-meet', layerId: request.layerProgram!.repair!.targetLayerId, reason: `${STANDIN_LABEL}: scripted to stop repairing.`, deliverBestDraft: true, summary: STANDIN_LABEL } as GeneralImageProposal);
      }
      if (mode !== null && mode !== 'plan') throw new GeneralImageModelTurnError('invalid-proposal', receipt, `stand-in has no script for layer-program mode ${mode}`);
      return answer(planProposal(request, receipt));
    } finally {
      inFlight -= 1;
    }
  }

  async function imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult> {
    const task = tasks.get(request.taskId);
    const chargedMicros = Math.min(scenario.imageCostMicros, request.maxCostMicros);
    inFlight += 1;
    try {
      journal.record({
        kind: 'image-edit', role: null, mode: null, taskId: request.taskId,
        sendIndex: task?.sendIndex ?? 0, sent: false, pictureIndex: task?.pictureIndex ?? null, inFlight, behaviour: 'fine', reportedMicros: chargedMicros,
      });
      if (signal.aborted) throw signal.reason as Error;
      const source = decodeGeneralImagePixels(request.source);
      if (!source) throw new Error('Stand-in engine: the image edit carried no readable source.');
      const mask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
      const rgba = new Uint8Array(source);
      for (let offset = 0; offset < rgba.length; offset += 4) if (mask === null || mask[offset + 3]) rgba[offset] = Math.min(255, rgba[offset]! + 25);
      const pixels = encodeGeneralImagePixels(request.source.width, request.source.height, rgba);
      if (!pixels) throw new Error('Stand-in engine: the scripted edit could not be encoded.');
      return { pixels, summary: STANDIN_LABEL, measurements: {}, chargedMicros, costStatus: 'reported' };
    } finally {
      inFlight -= 1;
    }
  }

  const runner: GeneralImageComputeRunner = {
    available: async () => true,
    // No sandbox: a program the planner asks to run is refused the way an unavailable runtime refuses it.
    experiment: async () => ({ kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable', exceptionClass: null, programLine: null } }),
    cancel: async () => {},
  };

  return { backend: { status: async () => standinStatus(), propose, imageEdit }, runner, inFlight: () => inFlight };
}

export const STANDIN_DEFAULT_PORT = 48732;
export const STANDIN_DEFAULT_ORIGIN = 'http://127.0.0.1:5173';
const HOST = '127.0.0.1';

export class StandinPortBusyError extends Error {
  constructor(readonly port: number) {
    super(`Port ${String(port)} on ${HOST} is already in use (a real engine may be running there). Stop it, or start the stand-in with --port and build the page with the same VITE_GENERAL_IMAGE_WORKER_PORT.`);
    this.name = 'StandinPortBusyError';
  }
}

export interface StandinEngineOptions {
  readonly scenario: StandinScenario;
  readonly origin: string;
  readonly port: number;
  /** JSON-lines file the journal mirrors to; null keeps it in memory only. */
  readonly journalPath: string | null;
  readonly identify?: StandinPictureIdentifier;
}

export interface StandinEngine {
  readonly service: GeneralImageWorkerService;
  readonly journal: StandinJournal;
  readonly port: number;
  readonly origin: string;
  /** The link that opens the editor already paired; it carries the pairing token, so treat it as a secret. */
  readonly link: string;
  /** Scripted answers outstanding right now. */
  inFlight(): number;
  close(): Promise<void>;
}

/** Resolves true when something accepts a connection on the loopback port. */
function portAnswers(port: number): Promise<boolean> {
  return new Promise(resolvePromise => {
    const socket = connect({ host: HOST, port });
    const finish = (answered: boolean) => { socket.destroy(); resolvePromise(answered); };
    socket.setTimeout(1000, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export async function startStandinEngine(options: StandinEngineOptions): Promise<StandinEngine> {
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error('The port must be a whole number from 1 to 65535.');
  if (!allowedOrigin(options.origin) || options.origin.startsWith('gimpshop:')) throw new Error('The origin must be an https page or the http page on 127.0.0.1, written as an origin (no path).');
  // The connect probe catches a listener the bind below would not collide with (a wildcard listener on the same port).
  if (await portAnswers(options.port)) throw new StandinPortBusyError(options.port);
  const journal = createStandinJournal(options.journalPath);
  const scripted = createStandinBackend({ scenario: options.scenario, journal, ...(options.identify ? { identify: options.identify } : {}) });
  const service = createGeneralImageWorkerService({ backend: scripted.backend, runner: scripted.runner, origin: options.origin, port: options.port });
  try {
    await service.listen();
  } catch (error) {
    await service.close().catch(() => undefined);
    if ((error as { code?: unknown }).code === 'EADDRINUSE') throw new StandinPortBusyError(options.port);
    throw error;
  }
  return {
    service, journal, port: options.port, origin: options.origin,
    link: `${options.origin}/#engine=${service.token}`,
    inFlight: scripted.inFlight,
    close: () => service.close(),
  };
}
