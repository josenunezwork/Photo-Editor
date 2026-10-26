import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageCanvasPort,
  type GeneralImageExperimentDiagnostic,
  type GeneralImageExperimentOutcome,
  type GeneralImageInspectionRect,
  type GeneralImageJournalEntry,
  type GeneralImageMeasurement,
  type GeneralImageModelRequest,
  type GeneralImageObservation,
  type GeneralImageProgramReport,
  type GeneralImagePixels,
  type GeneralImagePreview,
  type GeneralImageProposal,
  type GeneralImagePublication,
  type GeneralImageTaskController,
  type GeneralImageTaskInput,
  type GeneralImageTaskPhase,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import {
  createGeneralImagePreviewCrop,
  createGeneralImagePreview,
  decodeGeneralImagePixels,
  encodeGeneralImagePixels,
  measureGeneralImageCandidate,
} from '@/lib/automation/generalImage/pixels';
import { GeneralImageModelTurnError, isRepairableGeneralImageModelTurnFailure } from '@/lib/automation/generalImage/errors';

export interface GeneralImageTaskControllerOptions {
  readonly now?: () => number;
  readonly createTaskId?: () => string;
  readonly createPreview?: typeof createGeneralImagePreview;
}

const ACTIVE_PHASES = new Set<GeneralImageTaskPhase>(['planning', 'experimenting', 'reviewing', 'publishing']);
const PREVIOUS_CANDIDATE_ID = 'previous-candidate';

function createInitialView(): GeneralImageTaskView {
  return {
    taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, transitionPending: false, phase: 'idle', goal: '', journal: [], candidates: [], selectedCandidateId: null,
    question: null, summary: '', unmet: [], experiments: 0, modelCalls: 0, imageCostMicros: 0, observations: [], inspections: 0, error: null,
  };
}

function taskId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `general-image-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function cloneView(view: GeneralImageTaskView): GeneralImageTaskView {
  return Object.freeze({
    ...view,
    journal: Object.freeze([...view.journal]),
    candidates: Object.freeze([...view.candidates]),
    observations: Object.freeze(view.observations.map(observation => Object.freeze('report' in observation
      ? { sequence: observation.sequence, report: Object.freeze({ summary: observation.report.summary, measurements: Object.freeze({ ...observation.report.measurements }) }) }
      : { sequence: observation.sequence, diagnostic: Object.freeze({ ...observation.diagnostic }) }))),
    question: view.question === null ? null : Object.freeze({ text: view.question.text, options: Object.freeze([...view.question.options]) }),
    unmet: Object.freeze([...view.unmet]),
    requirements: Object.freeze(view.requirements.map(requirement => Object.freeze({ ...requirement }))),
    steps: Object.freeze(view.steps.map(step => Object.freeze({ ...step, requirementIds: Object.freeze([...step.requirementIds]) }))),
  });
}

function isValidAsset(asset: GeneralImageAsset): boolean {
  return Number.isSafeInteger(asset.width) && Number.isSafeInteger(asset.height) && asset.width > 0 && asset.height > 0
    && asset.width * asset.height <= GENERAL_IMAGE_LIMITS.maxPixels && decodeGeneralImagePixels(asset) !== null;
}

function sourceAsset(assets: readonly GeneralImageAsset[]): GeneralImageAsset | null {
  const sources = assets.filter((asset) => asset.role === 'source');
  return sources.length === 1 ? sources[0]! : null;
}

function maskAsset(assets: readonly GeneralImageAsset[]): GeneralImageAsset | null {
  const masks = assets.filter((asset) => asset.role === 'mask');
  return masks.length === 0 ? null : masks.length === 1 ? masks[0]! : null;
}

function proposalError(proposal: GeneralImageProposal, assets: readonly GeneralImageAsset[], imageServicesAllowed: boolean): string | null {
  if (proposal.kind === 'critique') return 'The planner returned a critic response.';
  if (proposal.kind === 'inspect') return null;
  if (proposal.kind === 'experiment') {
    return proposal.program.length === 0 || proposal.program.length > GENERAL_IMAGE_LIMITS.maxProgramCharacters ? 'The proposed experiment is outside the program limit.' : null;
  }
  if (proposal.kind === 'image-edit') {
    if (!imageServicesAllowed) return 'Image editing is not enabled for this task.';
    const source = assets.find((asset) => asset.id === proposal.sourceAssetId && asset.role === 'source');
    const mask = proposal.maskAssetId === null ? null : assets.find((asset) => asset.id === proposal.maskAssetId && asset.role === 'mask');
    return source === undefined || (proposal.maskAssetId !== null && mask === undefined) || proposal.prompt.trim().length === 0 || proposal.prompt.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
      ? 'The image-edit proposal has invalid admitted inputs.' : null;
  }
  if (proposal.kind === 'question') return proposal.question.trim().length === 0 || proposal.options.length > 8 ? 'The clarification is invalid.' : null;
  return proposal.summary.trim().length === 0 ? 'The completion response is invalid.' : null;
}

function criticError(proposal: GeneralImageProposal): string | null {
  return proposal.kind !== 'critique' ? 'The critic returned a planner response.' : null;
}

function pixelsEqualShape(source: GeneralImageAsset, candidate: GeneralImagePixels): boolean {
  return candidate.width === source.width && candidate.height === source.height && decodeGeneralImagePixels(candidate) !== null;
}

function detachAsset(asset: GeneralImageAsset): GeneralImageAsset {
  return Object.freeze({ ...asset });
}

function detachPixels(pixels: GeneralImagePixels): GeneralImagePixels | null {
  const rgba = decodeGeneralImagePixels(pixels);
  return rgba === null ? null : encodeGeneralImagePixels(pixels.width, pixels.height, rgba);
}

function explanationForMeasurement(measurement: GeneralImageMeasurement): string {
  if (measurement.maxOutsideMaskDelta !== null && measurement.maxOutsideMaskDelta > 0) {
    return 'The result changed protected pixels outside the submitted mask.';
  }
  return `The browser measured ${measurement.changedPixels} changed pixels.`;
}

/** Coordinates the bounded, non-publishing investigation loop for one submitted image task. */
export function createGeneralImageTaskController(
  worker: GeneralImageWorkerPort,
  canvas: GeneralImageCanvasPort,
  options: GeneralImageTaskControllerOptions = {},
): GeneralImageTaskController {
  const now = options.now ?? Date.now;
  const makeTaskId = options.createTaskId ?? taskId;
  const makePreview = options.createPreview ?? createGeneralImagePreview;
  const listeners = new Set<() => void>();
  let view: GeneralImageTaskView = createInitialView();
  let input: GeneralImageTaskInput | null = null;
  let status: GeneralImageWorkerStatus | null = null;
  let abort: AbortController | null = null;
  let epoch = 0;
  let deadline = 0;
  let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  let candidateSequence = 0;
  let lastCandidate: GeneralImageCandidate | null = null;
  let lastProgram = '';
  let lastQuestion = '';
  let userDirections: readonly string[] = [];
  let running = false;
  let keeping = false;
  let disposed = false;

  const emit = () => { for (const listener of listeners) listener(); };
  const set = (next: Partial<GeneralImageTaskView>) => { view = { ...view, ...next }; emit(); };
  const live = (run: number): boolean => !disposed && run === epoch && abort !== null && !abort.signal.aborted && now() < deadline;
  const activeTaskId = () => view.taskId;

  const journal = (stage: GeneralImageJournalEntry['stage'], summary: string, candidateId?: string, measurement?: GeneralImageMeasurement) => {
    const entry: GeneralImageJournalEntry = { sequence: view.journal.length === 0 ? 1 : view.journal[view.journal.length - 1]!.sequence + 1, stage, summary, ...(candidateId === undefined ? {} : { candidateId }), ...(measurement === undefined ? {} : { measurement }) };
    set({ journal: Object.freeze([...view.journal, entry].slice(-GENERAL_IMAGE_LIMITS.maxHistory)) });
  };

  const retainObservation = (observation: Readonly<{ report: GeneralImageProgramReport }> | Readonly<{ diagnostic: GeneralImageExperimentDiagnostic }>) => {
    const entry: GeneralImageObservation = Object.freeze({ sequence: view.observations.length === 0 ? 1 : view.observations[view.observations.length - 1]!.sequence + 1, ...observation });
    set({ observations: Object.freeze([...view.observations, entry].slice(-GENERAL_IMAGE_LIMITS.maxHistory)) });
    return entry;
  };

  const browserChecks = (candidate: GeneralImageCandidate) => `Browser-created candidate measurements: ${explanationForMeasurement(candidate.measurement)}`;

  const plannerObservations = (): readonly GeneralImageObservation[] => Object.freeze(view.observations.filter(observation => 'diagnostic' in observation || input?.sharePreviews));

  const diagnosticText = (diagnostic: GeneralImageExperimentDiagnostic): string => `The local program was refused during ${diagnostic.stage}: ${diagnostic.code}.`;

  const endDeadline = () => { if (deadlineTimer !== null) { clearTimeout(deadlineTimer); deadlineTimer = null; } };

  const armDeadline = (task: string) => {
    endDeadline();
    const remaining = deadline - now();
    if (remaining > 0) deadlineTimer = setTimeout(() => stopForDeadline(task), remaining);
  };

  const abortWorker = () => {
    const id = activeTaskId();
    if (id !== null) void worker.cancel(id).catch(() => undefined);
  };

  const stopForDeadline = (task: string) => {
    if (disposed || view.taskId !== task || abort === null || abort.signal.aborted) return;
    abort?.abort(); abortWorker(); epoch += 1; running = false; endDeadline();
    set({ phase: 'expired', summary: 'The task time limit was reached.', unmet: Object.freeze([...view.unmet, 'Task time limit reached.']), question: null });
    journal('failure', 'The task time limit was reached.');
  };

  const fail = (run: number, error: string, phase: Extract<GeneralImageTaskPhase, 'failed' | 'partial' | 'unsupported'> = 'failed') => {
    if (run !== epoch || disposed) return;
    running = false; endDeadline();
    set({ phase, error: phase === 'failed' ? error : null, summary: phase === 'failed' ? '' : error, unmet: phase === 'failed' ? view.unmet : Object.freeze([...view.unmet, error]), question: null });
    journal('failure', error);
  };

  const reserveModelCall = (): boolean => {
    if (view.modelCalls >= GENERAL_IMAGE_LIMITS.maxModelCalls) return false;
    set({ modelCalls: view.modelCalls + 1 }); return true;
  };

  const proposeWithOneRepair = async (run: number, request: GeneralImageModelRequest): Promise<GeneralImageProposal | null> => {
    let repairs = 0;
    let current = request;
    while (live(run)) {
      try { return await worker.propose(current, abort!.signal); }
      catch (error) {
        if (!(error instanceof GeneralImageModelTurnError) || !isRepairableGeneralImageModelTurnFailure(error.reason) || repairs >= GENERAL_IMAGE_LIMITS.maxModelRepairsPerTurn || !reserveModelCall() || !live(run)) throw error;
        repairs += 1;
        current = { ...current, feedback: `${current.feedback}\nReturn one valid ${current.role} proposal using the required response shape.`.trim() };
        journal('failure', `The model response was incomplete or malformed (${error.reason}); one repair was requested.`);
      }
    }
    return null;
  };

  const previews = async (run: number, candidate: GeneralImagePixels | null, candidateAssetId = 'candidate'): Promise<readonly GeneralImagePreview[] | null> => {
    if (input === null || !input.sharePreviews) return [];
    const selected = input.assets.filter((asset) => asset.role === 'source' || asset.role === 'reference');
    const result = await Promise.all([
      ...selected.map((asset) => makePreview(asset, asset.id, asset.role === 'source' ? 'source' : 'reference')),
      ...(candidate === null ? [] : [makePreview(candidate, candidateAssetId, 'candidate')]),
    ]);
    return live(run) ? result : null;
  };

  const experimentAssets = (): readonly GeneralImageAsset[] => {
    if (input === null || lastCandidate === null) return input?.assets ?? [];
    return Object.freeze([...input.assets, Object.freeze({ id: PREVIOUS_CANDIDATE_ID, name: 'Previous candidate', role: 'reference' as const, ...lastCandidate.pixels })]);
  };

  const plannerRequest = async (run: number, feedback: string, crops: readonly GeneralImagePreview[] = []): Promise<GeneralImageModelRequest | null> => {
    if (input === null) return null;
    const shared = await previews(run, lastCandidate?.pixels ?? null, PREVIOUS_CANDIDATE_ID);
    if (shared === null || !live(run)) return null;
    return {
      version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, role: 'planner', goal: view.goal,
      assets: input.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })), journal: [], previews: Object.freeze([...shared, ...crops]), feedback: `${lastCandidate === null ? '' : 'A full-resolution prior result is available to experiments as reference asset “previous-candidate”.\n'}${lastQuestion.length === 0 ? '' : `Previous clarification request: ${lastQuestion}\n`}${feedback.slice(0, 6000)}`.trim(), previousProgram: lastProgram.length > 0 ? lastProgram : null, remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments,
      imageServicesAllowed: status?.runtime === 'ready' && status.imageService !== null && input.maxImageCostMicros > view.imageCostMicros,
      maxImageCostMicros: input.maxImageCostMicros,
      shareEvidence: input.sharePreviews,
      remainingInspections: GENERAL_IMAGE_LIMITS.maxInspections - view.inspections,
      observations: plannerObservations(),
      userDirections,
      requirements: Object.freeze([{ id: 'req-1', text: view.goal, status: 'open' as const }]),
      step: 1,
    };
  };

  const criticRequest = async (run: number, candidate: GeneralImageCandidate, crops: readonly GeneralImagePreview[] = []): Promise<GeneralImageModelRequest | null> => {
    if (input === null) return null;
    const shared = await previews(run, candidate.pixels, candidate.id);
    if (shared === null || !live(run)) return null;
    return {
      version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, role: 'critic', goal: view.goal,
      assets: input.assets.map(({ id, name, role, width, height }) => ({ id, name, role, width, height })), journal: [], previews: Object.freeze([...shared, ...crops]), previousProgram: null,
      feedback: browserChecks(candidate), remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments - view.experiments,
      imageServicesAllowed: false, maxImageCostMicros: input.maxImageCostMicros,
      shareEvidence: true, remainingInspections: GENERAL_IMAGE_LIMITS.maxInspections - view.inspections,
      observations: [], userDirections,
      requirements: Object.freeze([{ id: 'req-1', text: view.goal }]),
      step: 1,
    };
  };

  const criticCandidate = async (run: number, candidate: GeneralImageCandidate): Promise<GeneralImageProposal | null> => {
    if (input === null || !input.sharePreviews) return null;
    if (!reserveModelCall()) { updateCandidate(candidate, 'unreviewed', 'The visual critic could not be reached within task limits.'); fail(run, 'The model-call limit was reached.', 'partial'); return null; }
    set({ phase: 'reviewing' });
    let crops: readonly GeneralImagePreview[] = [];
    while (live(run)) {
      const request = await criticRequest(run, candidate, crops);
      if (request === null) return null;
      try {
        const proposal = await proposeWithOneRepair(run, request);
        if (proposal === null) return null;
        if (!live(run)) return null;
        if (proposal.kind !== 'inspect') return proposal;
        const nextCrops = await inspectionPreviews(run, proposal, candidate);
        if (nextCrops === null) { updateCandidate(candidate, 'unreviewed', 'The visual critic could not complete review within task limits.'); fail(run, 'The requested close-up evidence is outside the task limits.', 'partial'); return null; }
        if (!reserveModelCall()) { updateCandidate(candidate, 'unreviewed', 'The visual critic could not complete review within task limits.'); fail(run, 'The model-call limit was reached.', 'partial'); return null; }
        crops = nextCrops;
      } catch {
        if (live(run)) { updateCandidate(candidate, 'unreviewed', 'The visual critic was unavailable.'); set({ phase: 'ready', summary: 'The visual critic was unavailable.', question: null }); running = false; }
        return null;
      }
    }
    return null;
  };

  const inspectionPreviews = async (run: number, proposal: Extract<GeneralImageProposal, { kind: 'inspect' }>, candidate: GeneralImageCandidate | null, candidateAssetId = candidate?.id): Promise<readonly GeneralImagePreview[] | null> => {
    if (input === null || !input.sharePreviews || proposal.views.length === 0 || proposal.views.length > GENERAL_IMAGE_LIMITS.maxInspectionViews || view.inspections >= GENERAL_IMAGE_LIMITS.maxInspections) return null;
    const admitted = new Map<string, Readonly<{ pixels: GeneralImagePixels; role: 'source' | 'reference' | 'candidate' }>>();
    input.assets.filter(asset => asset.role === 'source' || asset.role === 'reference').forEach(asset => admitted.set(asset.id, { pixels: asset, role: asset.role as 'source' | 'reference' }));
    if (candidate !== null && candidateAssetId !== undefined) admitted.set(candidateAssetId, { pixels: candidate.pixels, role: 'candidate' });
    try {
      const crops = await Promise.all(proposal.views.map(({ assetId, rect }) => {
        const asset = admitted.get(assetId);
        if (asset === undefined) throw new Error('unadmitted inspection asset');
        return createGeneralImagePreviewCrop(asset.pixels, assetId, asset.role, rect as GeneralImageInspectionRect);
      }));
      if (!live(run)) return null;
      set({ inspections: view.inspections + 1 });
      journal('plan', 'The model requested read-only close-up evidence.');
      return Object.freeze(crops);
    } catch {
      return null;
    }
  };

  const addCandidate = (result: Extract<GeneralImageExperimentOutcome, { kind: 'candidate' }>, source: GeneralImageAsset, mask: GeneralImageAsset | null): GeneralImageCandidate | null => {
    if (!pixelsEqualShape(source, result.pixels)) return null;
    const detached = detachPixels(result.pixels);
    if (detached === null) return null;
    const measurement = measureGeneralImageCandidate(source, detached, mask);
    if (measurement === null) return null;
    const candidate: GeneralImageCandidate = Object.freeze({
      id: `candidate-${++candidateSequence}`, pixels: detached, summary: result.report.summary, measurement,
      hardChecks: measurement.maxOutsideMaskDelta === 0 || measurement.maxOutsideMaskDelta === null ? 'passed' : 'failed',
      review: measurement.maxOutsideMaskDelta === 0 || measurement.maxOutsideMaskDelta === null ? input?.sharePreviews ? 'pending' : 'unreviewed' : 'rejected',
      reviewSummary: measurement.maxOutsideMaskDelta !== null && measurement.maxOutsideMaskDelta > 0 ? explanationForMeasurement(measurement) : input?.sharePreviews ? 'The model is reviewing the shared evidence.' : 'No visual evidence was shared with the model.',
      requirementIds: Object.freeze([]),
      metRequirementIds: Object.freeze([]),
    });
    set({ candidates: Object.freeze([...view.candidates, candidate].slice(-GENERAL_IMAGE_LIMITS.maxCandidates)), selectedCandidateId: candidate.hardChecks === 'passed' ? candidate.id : view.selectedCandidateId });
    journal('experiment', 'A candidate was returned and measured locally.', candidate.id, measurement);
    return candidate;
  };

  const updateCandidate = (candidate: GeneralImageCandidate, review: GeneralImageCandidate['review'], reviewSummary: string) => {
    const changed = Object.freeze({ ...candidate, review, reviewSummary });
    set({ candidates: Object.freeze(view.candidates.map((entry) => entry.id === candidate.id ? changed : entry)), selectedCandidateId: review === 'accepted' ? candidate.id : view.selectedCandidateId });
    return changed;
  };

  const run = async (runEpoch: number, initialFeedback: string) => {
    let feedback = initialFeedback;
    let plannerCrops: readonly GeneralImagePreview[] = [];
    while (live(runEpoch)) {
      if (!reserveModelCall()) { fail(runEpoch, 'The model-call limit was reached.', 'partial'); return; }
      set({ phase: 'planning', question: null });
      const request = await plannerRequest(runEpoch, feedback, plannerCrops);
      plannerCrops = [];
      if (request === null || !live(runEpoch)) return;
      let proposal: GeneralImageProposal;
      try { const response = await proposeWithOneRepair(runEpoch, request); if (response === null) return; proposal = response; }
      catch (error) { if (live(runEpoch)) fail(runEpoch, `The planner request failed: ${error instanceof Error ? error.message : 'unknown error'}`); return; }
      if (!live(runEpoch)) return;
      const invalid = proposalError(proposal, input!.assets, request.imageServicesAllowed);
      if (invalid !== null) { fail(runEpoch, invalid); return; }
      if (proposal.kind === 'inspect') {
        const crops = await inspectionPreviews(runEpoch, proposal, lastCandidate, PREVIOUS_CANDIDATE_ID);
        if (crops === null) { fail(runEpoch, 'The requested close-up evidence is outside the task limits.', 'partial'); return; }
        plannerCrops = crops;
        feedback = 'Requested close-up evidence is attached. Continue with an admitted task action.';
        continue;
      }
      if (proposal.kind === 'critique') { fail(runEpoch, 'The planner returned a critic response.'); return; }
      if (proposal.kind === 'question') {
        lastQuestion = proposal.question;
        journal('question', proposal.question); set({ phase: 'needs-input', question: Object.freeze({ text: proposal.question, options: Object.freeze([...proposal.options]) }) }); running = false; return;
      }
      if (proposal.kind === 'finish') {
        const phase = proposal.outcome === 'complete' ? 'partial' : proposal.outcome;
        set({ phase, summary: proposal.summary, unmet: Object.freeze([...proposal.unmet, ...(proposal.outcome === 'complete' ? ['No reviewed candidate was accepted.'] : [])]), question: null });
        journal('plan', proposal.summary); running = false; return;
      }
      const source = sourceAsset(input!.assets)!;
      const mask = maskAsset(input!.assets);
      let result: GeneralImageExperimentOutcome;
      if (proposal.kind === 'experiment') {
        if (view.experiments >= GENERAL_IMAGE_LIMITS.maxExperiments) { fail(runEpoch, 'The experiment limit was reached.', 'partial'); return; }
        lastProgram = proposal.program.slice(0, GENERAL_IMAGE_LIMITS.maxProgramCharacters);
        set({ phase: 'experimenting', experiments: view.experiments + 1 }); journal('plan', proposal.explanation);
        try { result = await worker.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, program: proposal.program, assets: experimentAssets() }, abort!.signal); }
        catch { if (live(runEpoch)) { journal('failure', 'The experiment failed.'); feedback = 'The local program did not return an admissible result. Propose a different bounded method.'; continue; } return; }
      } else if (proposal.kind === 'image-edit') {
        const serviceCeiling = status?.imageService?.maxCostMicrosPerCall ?? 0;
        const remaining = input!.maxImageCostMicros - view.imageCostMicros;
        if (serviceCeiling <= 0 || remaining < serviceCeiling) { feedback = 'The image-service allowance cannot cover another disclosed call. Use a local experiment or finish.'; continue; }
        const reserved = serviceCeiling;
        set({ phase: 'experimenting', imageCostMicros: view.imageCostMicros + reserved }); journal('plan', proposal.explanation);
        const serviceSource = input!.assets.find((asset) => asset.id === proposal.sourceAssetId)!;
        const serviceMask = proposal.maskAssetId === null ? null : input!.assets.find((asset) => asset.id === proposal.maskAssetId)!;
        try {
          const service = await worker.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: view.taskId!, prompt: proposal.prompt, source: serviceSource, mask: serviceMask, maxCostMicros: reserved }, abort!.signal);
          if (!live(runEpoch)) return;
          if (service.chargedMicros < 0 || service.chargedMicros > reserved) { fail(runEpoch, 'The image service returned an invalid charge.'); return; }
          if (service.costStatus === 'reported') set({ imageCostMicros: view.imageCostMicros - reserved + service.chargedMicros });
          result = { kind: 'candidate', pixels: service.pixels, report: { summary: service.summary, measurements: service.measurements } };
        } catch { if (live(runEpoch)) { journal('failure', 'The image-service call failed; its reservation remains spent.'); feedback = 'The image-service call failed. Its disclosed allowance remains reserved.'; continue; } return; }
      } else { fail(runEpoch, 'The planner returned an unsupported response.'); return; }
      if (!live(runEpoch)) return;
      if (result.kind === 'observation') {
        retainObservation({ report: result.report });
        journal('experiment', 'The local program returned findings without a candidate.');
        feedback = input!.sharePreviews ? 'Local program findings are available for the next method.' : 'The local program completed an observation without a candidate.';
        continue;
      }
      if (result.kind === 'refused') {
        retainObservation({ diagnostic: result.diagnostic });
        const summary = diagnosticText(result.diagnostic);
        journal('failure', summary);
        feedback = summary;
        continue;
      }
      retainObservation({ report: result.report });
      const candidate = addCandidate(result, source, mask);
      if (candidate === null) { journal('failure', 'The worker returned malformed candidate pixels.'); feedback = 'The candidate was rejected because its dimensions or bytes were invalid.'; continue; }
      lastCandidate = candidate;
      if (candidate.hardChecks === 'failed') { feedback = candidate.reviewSummary; continue; }
      if (!input!.sharePreviews) { set({ phase: 'ready', summary: candidate.reviewSummary, question: null }); running = false; return; }
      const critique = await criticCandidate(runEpoch, candidate);
      if (critique === null || !live(runEpoch)) return;
      const critiqueInvalid = criticError(critique);
      if (critiqueInvalid !== null) { fail(runEpoch, critiqueInvalid); return; }
      if (critique.kind !== 'critique') { fail(runEpoch, 'The critic returned a planner response.'); return; }
      journal('review', critique.summary, candidate.id, candidate.measurement);
      if (critique.verdict === 'accept') { updateCandidate(candidate, 'accepted', critique.summary); set({ phase: 'ready', summary: critique.summary, question: null }); running = false; return; }
      updateCandidate(candidate, critique.verdict === 'revise' ? 'revise' : 'rejected', critique.summary);
      feedback = `${critique.summary} ${critique.issues.join(' ')}`.trim();
    }
  };

  const begin = async (feedback: string) => {
    if (view.taskId !== null && now() >= deadline) { stopForDeadline(view.taskId); return; }
    const runEpoch = ++epoch;
    abort = new AbortController(); running = true;
    armDeadline(view.taskId!);
    set({ phase: 'planning', question: null });
    try {
      status = await worker.status(abort.signal);
      if (!live(runEpoch)) return;
      if (status.version !== GENERAL_IMAGE_PROTOCOL || status.runtime !== 'ready' || !status.providerReady) { fail(runEpoch, 'The paired worker is unavailable.'); return; }
      await run(runEpoch, feedback);
    } catch (error) { if (live(runEpoch)) fail(runEpoch, `The worker status check failed: ${error instanceof Error ? error.message : 'unknown error'}`); }
  };

  return {
    getSnapshot: () => cloneView(view),
    subscribe(listener) { if (disposed) return () => undefined; listeners.add(listener); return () => { listeners.delete(listener); }; },
    async start(nextInput) {
      if (disposed || ACTIVE_PHASES.has(view.phase) || running) return;
      const source = sourceAsset(nextInput.assets); const mask = maskAsset(nextInput.assets);
      const maskCount = nextInput.assets.filter((asset) => asset.role === 'mask').length;
      const totalPixels = nextInput.assets.reduce((total, asset) => total + asset.width * asset.height, 0);
      const ids = new Set(nextInput.assets.map((asset) => asset.id));
      if (nextInput.goal.trim().length === 0 || nextInput.goal.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters || source === null || maskCount > 1 || ids.has(PREVIOUS_CANDIDATE_ID) || ids.size !== nextInput.assets.length || nextInput.assets.length > GENERAL_IMAGE_LIMITS.maxAssets - 1 || totalPixels + (source?.width ?? 0) * (source?.height ?? 0) > GENERAL_IMAGE_LIMITS.maxTotalPixels || nextInput.assets.some((asset) => !isValidAsset(asset)) || (mask !== null && (mask.width !== source.width || mask.height !== source.height)) || nextInput.binding === null || !Number.isSafeInteger(nextInput.maxImageCostMicros) || nextInput.maxImageCostMicros < 0 || nextInput.maxImageCostMicros > 100_000_000) {
        set({ phase: 'failed', error: 'The submitted task has invalid assets, source binding, or limits.' }); return;
      }
      input = Object.freeze({
        ...nextInput,
        goal: nextInput.goal.trim(),
        assets: Object.freeze(nextInput.assets.map(detachAsset)),
        binding: nextInput.binding,
      });
      candidateSequence = 0; lastCandidate = null; lastProgram = ''; lastQuestion = ''; userDirections = []; status = null; view = { ...createInitialView(), taskId: makeTaskId(), assignmentId: makeTaskId(), step: 1, source: input.assets.find(asset => asset.role === 'source') ?? null, goal: input.goal }; emit();
      deadline = now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs;
      const scheduledTaskId = view.taskId!;
      armDeadline(scheduledTaskId);
      await begin('Start from the submitted goal.');
    },
    async answer(answer) {
      if (disposed || running || view.phase !== 'needs-input' || input === null || answer.trim().length === 0 || answer.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) return;
      if (now() >= deadline) { stopForDeadline(view.taskId!); return; }
      userDirections = Object.freeze([...userDirections, `Regarding “${view.question?.text ?? 'the task'}”, the user answered “${answer.trim()}”.`].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      journal('plan', `Clarification received: ${answer.trim()}`); await begin(`Clarification: ${answer.trim()}`);
    },
    async correct(correction) {
      if (disposed || running || input === null || !['ready', 'partial', 'unsupported', 'needs-input'].includes(view.phase) || correction.trim().length === 0 || correction.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) return;
      if (now() >= deadline) { stopForDeadline(view.taskId!); return; }
      userDirections = Object.freeze([...userDirections, correction.trim()].slice(-GENERAL_IMAGE_LIMITS.maxHistory));
      journal('plan', `Correction received: ${correction.trim()}`); await begin(`Correction: ${correction.trim()}`);
    },
    selectCandidate(id) { if (!running && !keeping && view.candidates.some((candidate) => candidate.id === id)) set({ selectedCandidateId: id }); },
    async keep(review): Promise<GeneralImagePublication> {
      if (disposed || keeping || running || input === null || !['ready', 'partial', 'unsupported'].includes(view.phase) || view.selectedCandidateId === null || abort === null || abort.signal.aborted || now() >= deadline) return { status: 'invalid' };
      const candidate = view.candidates.find((entry) => entry.id === view.selectedCandidateId);
      const acceptedByModel = candidate?.review === 'accepted';
      const acceptedByHuman = review === 'human' && candidate !== undefined && candidate.hardChecks === 'passed' && candidate.review !== 'accepted';
      if (candidate === undefined || (!acceptedByModel && !acceptedByHuman) || input.binding === null) return { status: 'invalid' };
      keeping = true; const keepEpoch = epoch; set({ phase: 'publishing' });
      try {
        const result = await canvas.publish({ binding: input.binding, pixels: candidate.pixels, name: 'General image candidate', form: 'replacement', signal: abort.signal });
        if (keepEpoch !== epoch || disposed || abort.signal.aborted) return { status: 'cancelled' };
        if (result.status === 'published') { set({ phase: 'published', summary: candidate.reviewSummary }); journal('publish', acceptedByHuman ? 'The candidate was published after human review.' : 'The accepted candidate was published.', candidate.id, candidate.measurement); endDeadline(); }
        else if (result.status === 'uncertain') { set({ phase: 'failed', error: 'Publication is uncertain and cannot be retried automatically.' }); journal('failure', 'Publication is uncertain.'); }
        else if (result.status === 'stale') set({ phase: 'failed', error: 'The source changed before publication. Capture a new source before retrying.' });
        else set({ phase: 'ready' });
        return result;
      } catch { if (keepEpoch === epoch && !disposed) { set({ phase: 'failed', error: 'Publication failed.' }); journal('failure', 'Publication failed.'); } return { status: 'failed' }; }
      finally { keeping = false; }
    },
    async continueAssignment() { return; },
    stop() {
      if (disposed || view.taskId === null) return;
      epoch += 1; abort?.abort(); abortWorker(); running = false; endDeadline();
      set({ phase: 'stopped', question: null }); journal('failure', 'The task was stopped.');
    },
    dispose() { if (disposed) return; disposed = true; epoch += 1; abort?.abort(); abortWorker(); endDeadline(); listeners.clear(); },
  };
}
