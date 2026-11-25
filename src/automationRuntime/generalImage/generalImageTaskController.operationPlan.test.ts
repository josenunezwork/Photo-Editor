import { expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_OPERATION_COPY } from '@/lib/automation/generalImage/operationPlanCopy';
import { generalImageAdmissibleOperationKinds } from '@/lib/automation/generalImage/operationRegistry';
import { GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID, generalImageRecolorRepairProgram } from '@/lib/automation/generalImage/operationSkillSupport';
import { createHash } from 'node:crypto';
import { GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE } from '@/lib/automation/generalImage/criticCoverageKernel';
import { GENERAL_IMAGE_VERIFICATION_OVERVIEW_CHARACTERS } from '@/lib/automation/generalImage/boundedVerification';
import { GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT, GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE } from '@/lib/automation/generalImage/types';
import { operationTestPhoto } from '@/lib/automation/generalImage/operationTestFixtures';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REMOVAL_PROGRAM_ID, generalImageRemovalWindow } from '@/lib/automation/generalImage/operationRemoval';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestImplementation } from '@/test/generalImageModelFixture';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';

const framingGoal = 'Center the locker cleanly inside a balanced square frame for the storefront.';
const operations = [
  { kind: 'frame', parameters: { width: 0, height: 0, square: true, margin: 0.1, marginPixels: 0 } },
] as const;
const framingPlan = { kind: 'operation-plan', operations } as const;
const partialGoal = 'Remove the red sticker and center the locker cleanly inside a square frame for the storefront.';
const oldRoute = { kind: 'finish', outcome: 'unsupported', summary: 'Legacy route.', unmet: [] } as const;
const mark = { kind: 'remove-mark', parameters: { left: 3850, top: 3900, right: 4850, bottom: 4900 } } as const;
const markPlan = { kind: 'operation-plan', operations: [mark] } as const;
const markGoal = 'Remove the price sticker on the panel and leave the rest alone.';

const accept = (request: GeneralImageModelRequest): GeneralImageProposal =>
  ({ kind: 'critique', verdict: 'accept', summary: 'Looks complete.', issues: [], metRequirementIds: request.requirements.map(({ id }) => id) });

function fixture(reply: (request: GeneralImageModelRequest) => GeneralImageProposal | Promise<GeneralImageProposal>, followup = false, removal = false,
  review: (request: GeneralImageModelRequest) => GeneralImageProposal | Promise<GeneralImageProposal> = accept,
  glassPaneCount?: NonNullable<GeneralImageWorkerPort['glassPaneCount']>,
  extraOptions: Partial<import('./generalImageTaskController').GeneralImageTaskControllerOptions> = {}) {
  const propose = vi.fn(generalImageTestImplementation(async request => request.operationScene ? reply(request) : request.role === 'critic' ? review(request) : oldRoute));
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', operationPlan: true,
      ...(removal ? { markRemoval: true as const } : {}),
      ...(glassPaneCount ? { regionCapabilities: [{ modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
        scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }] } : {}),
      provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null })),
    propose, imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async () => {}), ...(glassPaneCount ? { glassPaneCount } : {}),
  };
  const publish = vi.fn<import('@/lib/automation/generalImage/types').GeneralImageCanvasPort['publish']>(async () => ({ status: 'cancelled' }));
  const readOperationCrop = vi.fn(async (_binding, crop: { width: number; height: number }) => new Uint8Array(crop.width * crop.height * 4).fill(255));
  const canvas = { capture: vi.fn(), publish, readOperationCrop };
  const onRetainedFrame = vi.fn();
  const upscale = vi.fn(async (source: GeneralImagePixels, target: { width: number; height: number }) => {
    const rgba = decodeGeneralImagePixels(source)!;
    const output = new Uint8Array(target.width * target.height * 4);
    for (let y = 0; y < target.height; y++) for (let x = 0; x < target.width; x++) {
      const i = (Math.floor(y * source.height / target.height) * source.width + Math.floor(x * source.width / target.width)) * 4;
      output.set(rgba.subarray(i, i + 4), (y * target.width + x) * 4);
    }
    return encodeGeneralImagePixels(target.width, target.height, output)!;
  });
  const create = () => createGeneralImageTaskController(worker, canvas, { onRetainedFrame, upscale, ...extraOptions });
  const controller = followup ? createGeneralImageFollowupController(create, canvas) : create();
  const start = (goal: string, restrictions = {}) => controller.start({ goal, assets: [operationTestPhoto(false)], sourceKey: null,
    binding: { documentId: 'photo', revision: 1, generation: 1 }, sharePreviews: true, maxImageCostMicros: 0,
    maxModelCostMicros: 100_000, ...restrictions });
  return { controller, worker, propose, publish, onRetainedFrame, upscale, start, readOperationCrop };
}

const glassBankGoal = 'Make the objects in all the display case windows look like they are behind real glass.';

it('keeps up-front glass stop disabled by default so multi-pane glass requests proceed to the ordinary route', async () => {
  const measure = vi.fn(async () => 8);
  const run = fixture(() => framingPlan, false, false, accept, measure);
  await run.start(glassBankGoal);
  expect(measure).not.toHaveBeenCalled();
  expect(run.propose).toHaveBeenCalledOnce();
  expect(run.propose.mock.calls[0]![0].operationScene).toBeUndefined();
  expect(run.controller.getSnapshot().summary).toBe(oldRoute.summary);
  run.controller.dispose();
});

it('stops on a measured multi-pane glass request when upFrontGlassStop is opted in and leaves nothing for Keep to publish', async () => {
  const measure = vi.fn(async () => 8);
  const run = fixture(() => framingPlan, false, false, accept, measure, { upFrontGlassStop: true });
  await run.start(glassBankGoal);
  expect(measure).toHaveBeenCalledOnce();
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', modelCalls: 0, candidates: [],
    selectedCandidateId: null, summary: GENERAL_IMAGE_OPERATION_COPY.multipleGlassPanes });
  await run.controller.keep('human');
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.propose).not.toHaveBeenCalled();
  expect(run.worker.experiment).not.toHaveBeenCalled();
  expect(run.worker.imageEdit).not.toHaveBeenCalled();
  expect(run.onRetainedFrame).not.toHaveBeenCalled();
  run.controller.dispose();
});

it.each([
  ['Make the left window look like real glass. Leave the other panes alone.', 8, true, false],
  ['Make only the contents inside the lockers’ upper-left aperture look real behind glass.', 8, true, false],
  [glassBankGoal, 1, true, true],
  [glassBankGoal, null, true, true],
  [glassBankGoal, 8, false, false],
] as const)('keeps the ordinary route for %s with count %s and sharing %s when upFrontGlassStop is opted in', async (goal, count, sharePreviews, measures) => {
  const measure = vi.fn(async () => count);
  const run = fixture(() => ({ kind: 'operation-cannot' }), false, false, accept, measure, { upFrontGlassStop: true });
  await run.start(goal, { sharePreviews });
  expect(measure).toHaveBeenCalledTimes(Number(measures));
  expect(run.propose).toHaveBeenCalled();
  expect(run.controller.getSnapshot().summary).toBe(oldRoute.summary);
  run.controller.dispose();
});

it('discards a pane count that returns after Stop when upFrontGlassStop is opted in', async () => {
  let finish!: (count: number) => void;
  const measure = vi.fn(() => new Promise<number>(resolve => { finish = resolve; }));
  const run = fixture(() => framingPlan, false, false, accept, measure, { upFrontGlassStop: true });
  const started = run.start(glassBankGoal);
  await vi.waitFor(() => expect(measure).toHaveBeenCalledOnce());
  run.controller.stop();
  finish(8);
  await started;
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.propose).not.toHaveBeenCalled();
  run.controller.dispose();
});

it.each([
  'Remove the old logo badge. Keep the locker as it is.',
  'Make this locker dark blue. Keep everything else the same.',
  'Ground the full locker base with a subtle contact shadow and blend the cutout seam into the concrete.',
  'Isolate the blue locker bank on pure white.',
  'Brighten only the product. Leave the background unchanged.',
])('skips the typed-plan turn for gated-off family request: %s', async goal => {
  const run = fixture(() => framingPlan, false, true);
  await run.start(goal, { assets: [operationTestPhoto(true)] });
  expect(run.propose).toHaveBeenCalledOnce();
  expect(run.propose.mock.calls[0]![0].operationScene).toBeUndefined();
  expect(run.controller.getSnapshot().summary).toBe(oldRoute.summary);
  expect(run.onRetainedFrame).not.toHaveBeenCalled();
  run.controller.dispose();
});

it('admits compound corner-badge removal + framing on the typed route only when opted in and a corner mark is detected', async () => {
  const compoundPlan = {
    kind: 'operation-plan' as const,
    operations: [
      { kind: 'remove-corner-mark' as const, parameters: { corner: 'bottom-right' as const } },
      { kind: 'frame' as const, parameters: { width: 400, height: 400, square: true, margin: 0.08, marginPixels: 0 } },
    ],
  };
  const goal = 'Remove the bottom-right badge and frame the product 400 × 400 square with 8% margins.';
  // Default off: compound badge + framing stays off the typed route until opted in.
  const defaultOff = fixture(() => compoundPlan, false, true);
  await defaultOff.start(goal, { assets: [operationTestPhoto(true)] });
  expect(defaultOff.propose).toHaveBeenCalledOnce();
  expect(defaultOff.propose.mock.calls[0]![0].operationScene).toBeUndefined();
  defaultOff.controller.dispose();

  // Opted in: admits remove-corner-mark + frame when a corner mark is detected.
  const run = fixture(() => compoundPlan, false, true, accept, undefined, { enabledTypedFamilies: ['compound-corner-framing'] });
  const baseStatus = await run.worker.status(new AbortController().signal);
  vi.mocked(run.worker.status).mockResolvedValue({ ...baseStatus, enabledTypedFamilies: ['compound-corner-framing'] });
  await run.start(goal, { assets: [operationTestPhoto(true)] });
  expect(run.propose).toHaveBeenCalledTimes(2);
  expect(run.propose.mock.calls[0]![0].operationScene?.corners).toEqual(['bottom-right']);
  expect(run.controller.getSnapshot()).toMatchObject({
    phase: 'ready',
    delivery: { basis: 'accepted' },
    candidates: [{ hardChecks: 'passed', review: 'accepted', pixels: { width: 400, height: 400 } }],
  });
  run.controller.dispose();

  // Without a detected corner mark, compound badge + framing still falls through cleanly even when opted in.
  const noCorner = fixture(() => compoundPlan, false, true, accept, undefined, { enabledTypedFamilies: ['compound-corner-framing'] });
  const noCornerStatus = await noCorner.worker.status(new AbortController().signal);
  vi.mocked(noCorner.worker.status).mockResolvedValue({ ...noCornerStatus, enabledTypedFamilies: ['compound-corner-framing'] });
  await noCorner.start(goal, { assets: [operationTestPhoto(false)] });
  expect(noCorner.propose).toHaveBeenCalledOnce();
  expect(noCorner.propose.mock.calls[0]![0].operationScene).toBeUndefined();
  noCorner.controller.dispose();
});

it('shows a keepable draft before one routine critic decides whether it is ready', async () => {
  let complete!: (proposal: GeneralImageProposal) => void;
  const run = fixture(() => framingPlan, false, false, () => new Promise(resolve => { complete = resolve; }));
  const status = await run.worker.status(new AbortController().signal);
  vi.mocked(run.worker.status).mockResolvedValue({ ...status, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } });
  const started = run.start(framingGoal);
  await vi.waitFor(() => expect(run.propose).toHaveBeenCalledTimes(2));
  expect(run.propose).toHaveBeenNthCalledWith(1, expect.objectContaining({
    operationScene: expect.objectContaining({ backdrop: 'plain' }), role: 'planner', shareEvidence: true,
    previews: [expect.objectContaining({ role: 'source' })],
  }), expect.any(AbortSignal));
  const [request] = run.propose.mock.calls[0]!;
  expect(parseGeneralImageModelRequest(JSON.parse(JSON.stringify(request)))?.operationScene).toEqual(request.operationScene);
  const critique = run.propose.mock.calls[1]![0];
  expect(critique).toMatchObject({ role: 'critic', routing: { route: 'critic' }, remainingInspections: 0, shareEvidence: true, imageServicesAllowed: false });
  expect(critique.qualityEvidence).toBeUndefined();
  expect(parseGeneralImageModelRequest(JSON.parse(JSON.stringify(critique)))).not.toBeNull();
  expect(run.controller.getSnapshot()).toMatchObject({ modelCalls: 2, phase: 'reviewing', selectedCandidateId: expect.any(String), candidates: [
    { hardChecks: 'passed', review: 'unreviewed',
      pixels: { width: 300, height: 300 } },
  ] });
  expect(run.publish).not.toHaveBeenCalled();
  complete(accept(critique));
  await started;
  expect(run.propose).toHaveBeenCalledTimes(2);
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ review: 'accepted' }], delivery: { basis: 'accepted' } });
  expect(run.worker.imageEdit).not.toHaveBeenCalled();
  expect(run.worker.experiment).not.toHaveBeenCalled();
  expect(run.onRetainedFrame).toHaveBeenCalledOnce();
  run.controller.dispose();
});

it('uses the negotiated larger critic overviews for a measured draft on a different grid', async () => {
  const run = fixture(() => framingPlan);
  const base = operationTestPhoto(false);
  const pixels = await run.upscale(base, { width: 640, height: 600 });
  const status = await run.worker.status(new AbortController().signal);
  vi.mocked(run.worker.status).mockResolvedValue({ ...status, namedContinuation: true,
    qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } });
  await run.start(framingGoal, { assets: [{ ...base, ...pixels }] });
  const [planner, critic] = run.propose.mock.calls.map(([request]) => request);
  expect(planner?.operationScene?.working).toEqual({ width: 640, height: 600 });
  expect(critic?.previews).toEqual([
    expect.objectContaining({ role: 'source', width: 640, height: 600 }),
    expect.objectContaining({ role: 'candidate', width: 600, height: 600 }),
  ]);
  expect(critic?.qualityEvidence).toBeUndefined();
  expect(critic?.remainingInspections).toBe(0);
  expect(parseGeneralImageModelRequest(JSON.parse(JSON.stringify(critic)))?.previews).toHaveLength(2);
  expect(run.controller.getSnapshot().phase).toBe('ready');
  run.controller.dispose();
});

it('passes a cited defect to the existing planner without marking the draft ready', async () => {
  const issue = 'The replacement has a visible rim.';
  const run = fixture(() => framingPlan, false, false, () => ({ kind: 'critique', verdict: 'revise', summary: 'One defect remains.', issues: [issue] }));
  await run.start(framingGoal);
  expect(run.propose.mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'critic', 'routine']);
  expect(run.propose.mock.calls[2]![0].feedback).toContain(issue);
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', candidates: [{ review: 'revise' }] });
  expect(run.publish).not.toHaveBeenCalled();
  run.controller.dispose();
});

it('leaves a keepable draft when the single review is unavailable', async () => {
  const run = fixture(() => framingPlan, false, false, () => { throw new Error('Review unavailable.'); });
  await run.start(framingGoal);
  expect(run.propose).toHaveBeenCalledTimes(2);
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'partial', candidates: [{ review: 'unreviewed' }], delivery: { basis: 'best-effort' } });
  expect(run.publish).not.toHaveBeenCalled();
  await run.controller.keep('human');
  expect(run.publish).toHaveBeenCalledOnce();
  run.controller.dispose();
});

it('keeps an uncertain verdict advisory without asking another critic', async () => {
  const run = fixture(() => framingPlan, false, false, () => ({
    kind: 'critique', verdict: 'uncertain', uncertainReason: 'ambiguous-result', summary: 'The edge is hard to see.', issues: [],
  }));
  await run.start(framingGoal);
  expect(run.propose.mock.calls.map(([request]) => request.routing.route)).toEqual(['routine', 'critic']);
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'partial', candidates: [{ review: 'unreviewed' }] });
  run.controller.dispose();
});

it('ignores a critic reply after Keep takes ownership of the draft', async () => {
  let complete!: (proposal: GeneralImageProposal) => void;
  const run = fixture(() => framingPlan, false, false, () => new Promise(resolve => { complete = resolve; }));
  const started = run.start(framingGoal);
  await vi.waitFor(() => expect(run.propose).toHaveBeenCalledTimes(2));
  await run.controller.keep('human');
  complete(accept(run.propose.mock.calls[1]![0]));
  await started;
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'partial', candidates: [{ review: 'unreviewed' }] });
  expect(run.publish).toHaveBeenCalledOnce();
  expect(run.propose).toHaveBeenCalledTimes(2);
  run.controller.dispose();
});

it.each(['valid', 'outside', 'alpha', 'unsupported'] as const)('checks a %s local mark result before retaining a native patch', async variant => {
  const native = { width: 640, height: 600 };
  const window = generalImageRemovalWindow(mark.parameters, native)!;
  const run = fixture(() => markPlan, false, true);
  vi.mocked(run.worker.experiment).mockImplementation(async ({ assets }) => {
    const crop = assets[0]!, after = decodeGeneralImagePixels(crop)!;
    const inside = (window.mask.y * crop.width + window.mask.x) * 4;
    after.fill(200, inside, inside + 3);
    after[inside + 4] = 200;
    after[inside + crop.width * 4] = 200;
    after[inside + (crop.width + 1) * 4] = 200;
    if (variant === 'outside') after[0] = 200;
    if (variant === 'alpha') after[inside + 3] = 200;
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(crop.width, crop.height, after)!,
      report: { summary: 'Removed mark.', measurements: { removalMethod: variant === 'unsupported' ? 0 : 3 } } };
  });
  await run.start(markGoal, { nativeSourceSize: native });
  expect(run.readOperationCrop).toHaveBeenCalledExactlyOnceWith(expect.any(Object), window.crop, expect.any(AbortSignal));
  expect(run.worker.experiment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    program: GENERAL_IMAGE_REMOVAL_PROGRAM_ID, assets: [expect.objectContaining({
      role: 'source', width: window.crop.width, height: window.crop.height,
    })],
  }), expect.any(AbortSignal));
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.worker.imageEdit).not.toHaveBeenCalled();
  if (variant === 'valid') {
    expect(run.propose).toHaveBeenCalledTimes(2);
    expect(run.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ removal: { method: 'lama', reason: 'occluded-texture' } }] });
    await run.controller.keep('human');
    expect(run.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      frameKeep: expect.objectContaining({ operationRaster: expect.objectContaining({ steps: [expect.objectContaining({ kind: 'mark' })] }) }),
    }));
  } else {
    expect(run.propose.mock.calls.map(([request]) => !!request.operationScene)).toEqual([true, false]);
    expect(run.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', candidates: [] });
    expect(run.onRetainedFrame).not.toHaveBeenCalled();
  }
  run.controller.dispose();
});

it('ignores a late removal result after Stop', async () => {
  const run = fixture(() => markPlan, false, true);
  let finish!: (result: Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>) => void;
  vi.mocked(run.worker.experiment).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const started = run.start(markGoal, { nativeSourceSize: { width: 640, height: 600 } });
  await vi.waitFor(() => expect(run.worker.experiment).toHaveBeenCalled());
  run.controller.stop();
  finish({ kind: 'refused', diagnostic: { stage: 'execute', code: 'deadline', exceptionClass: null, programLine: null } });
  await started;
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
  expect(run.propose).toHaveBeenCalledOnce();
  expect(run.onRetainedFrame).not.toHaveBeenCalled();
  expect(run.publish).not.toHaveBeenCalled();
  run.controller.dispose();
});

it.each([{ kind: 'operation-cannot' } as const, framingPlan])(
  'falls back whole when the plan cannot cover the request or omits a recognized edit', async reply => {
    const run = fixture(() => reply, false, true);
    await run.start(partialGoal);
    expect(run.propose.mock.calls.map(([request]) => [!!request.operationScene, request.goal, request.shareEvidence])).toEqual([
      [true, partialGoal, true], [false, partialGoal, true],
    ]);
    expect(run.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: oldRoute.summary });
    expect(run.onRetainedFrame).not.toHaveBeenCalled();
    run.controller.dispose();
  });

it.each([{ sharePreviews: false }, { areaEdit: true }, { maxModelCostMicros: 0 }])(
  'honors the original sharing, area and model allowance limits with %j', async restriction => {
    const run = fixture(() => framingPlan);
    await run.start(framingGoal, restriction);
    expect(run.propose.mock.calls.every(([request]) => request.operationScene === undefined)).toBe(true);
    expect(run.onRetainedFrame).not.toHaveBeenCalled();
    run.controller.dispose();
  });

it('does not retain a draft if Stop wins a race against the typed planner reply', async () => {
  let complete!: (proposal: GeneralImageProposal) => void;
  const run = fixture(() => new Promise(resolve => { complete = resolve; }));
  const started = run.start(framingGoal);
  await vi.waitFor(() => expect(run.propose).toHaveBeenCalled());
  run.controller.stop();
  complete(framingPlan);
  await started;
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.onRetainedFrame).not.toHaveBeenCalled();
  run.controller.dispose();
});

it('keeps a different-grid draft through the Ask wrapper and replans a direction against the bound original', async () => {
  const run = fixture(() => framingPlan, true);
  await run.start(framingGoal);
  const first = run.controller.getSnapshot();
  expect(first.candidates[0]?.measurement.changedPixels).toBeGreaterThan(0);
  expect(first.selectedKeepCheck).toBeUndefined();
  const session = generalImageFollowups(run.controller)!;
  session.strength(0.5);
  expect(session.snapshot().strength).toBe(1);
  await session.send('Use a little more padding.');
  expect(run.propose.mock.calls[2]?.[0]).toMatchObject({
    goal: expect.stringContaining('The input is the original photo.'),
    operationScene: expect.objectContaining({ working: { width: 320, height: 300 } }),
  });
  expect(run.publish).not.toHaveBeenCalled();
  await run.controller.keep('human');
  expect(run.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    frameKeep: expect.objectContaining({ operationRaster: expect.any(Object) }), form: 'replacement',
  }));
  run.controller.dispose();
});

it('uses the existing source-grid fidelity gate for an enlargement returned by the planner', async () => {
  const run = fixture(() => ({ kind: 'operation-plan', operations: [{ kind: 'upscale', parameters: { scale: 2, width: 0, height: 0 } }] }));
  await run.start('Enlarge this photo to twice as many pixels while preserving the aspect ratio.');
  expect(run.propose).toHaveBeenCalledTimes(2);
  expect(run.upscale).toHaveBeenCalledOnce();
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ upscale: true, pixels: { width: 640, height: 600 } }] });
  run.controller.dispose();
});

it('routes gated-off local skills directly to the legacy planner even when localSkills evaluation is advertised', async () => {
  const goal = 'Brighten only the product. Leave the background unchanged.';
  const run = fixture(() => oldRoute);
  const originalStatus = await run.worker.status(new AbortController().signal);
  vi.mocked(run.worker.status).mockResolvedValue({ ...originalStatus, localSkills: 'evaluation' });
  await run.start(goal, { assets: [operationTestPhoto(false)], nativeSourceSize: { width: 4000, height: 3000 } });
  expect(run.propose).toHaveBeenCalledOnce();
  expect(run.propose.mock.calls[0]![0].operationScene).toBeUndefined();
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: oldRoute.summary });
  expect(run.publish).not.toHaveBeenCalled();
  run.controller.dispose();
});

it('shares critic overview limits with bounded verification and gates local skills behind the allowlist', () => {
  expect(GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE).toBe(GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE);
  expect(GENERAL_IMAGE_VERIFICATION_OVERVIEW_CHARACTERS).toBe(GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT);
  const scene = {
    native: { width: 1000, height: 1000 }, working: { width: 1000, height: 1000 },
    backdrop: 'plain' as const, subject: { x: 100, y: 100, width: 800, height: 800 },
    tilt: null, corners: [] as const, logoReference: false, upscale: false,
  };
  const goal = 'Brighten only the product. Leave the background unchanged.';
  expect(generalImageAdmissibleOperationKinds(scene, goal)).toEqual([]);
  expect(generalImageAdmissibleOperationKinds({ ...scene, localSkills: 'evaluation' }, goal)).toEqual([]);
  expect(generalImageAdmissibleOperationKinds({ ...scene, localSkills: 'evaluation' }, goal, {
    framing: true, 'mark-removal': true, catalogue: true, upscale: true,
    'overlay-text': false, 'color-variant': false, 'old-badge': false, 'compound-corner-framing': false, composite: false, cutout: false, 'masked-exposure': true,
  })).toEqual(['masked-tone']);
});

it('sends browserGeometry without a fake 0.00/255 delta on cross-grid framing and real pixel delta on same-grid drafts', async () => {
  const run = fixture(() => framingPlan);
  const status = await run.worker.status(new AbortController().signal);
  vi.mocked(run.worker.status).mockResolvedValue({ ...status, preservationReview: true });
  await run.start('Give it a 1200 × 900 landscape crop.');
  expect(run.propose).toHaveBeenCalledOnce();
  const crossGridCritic = run.propose.mock.calls[0]![0];
  expect(crossGridCritic.role).toBe('critic');
  expect(crossGridCritic.browserMeasurement).toBeNull();
  expect(crossGridCritic.browserGeometry).toMatchObject({
    sourceWidth: 320,
    sourceHeight: 300,
    candidateWidth: 1200,
    candidateHeight: 900,
    outputWidth: 1200,
    outputHeight: 900,
    gridChanged: true,
    geometricTransform: true,
    backdropReplaced: false,
  });
  expect(parseGeneralImageModelRequest(JSON.parse(JSON.stringify(crossGridCritic)))?.browserGeometry).toEqual(crossGridCritic.browserGeometry);
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'ready', delivery: { basis: 'accepted' } });
  run.controller.dispose();

  const sameGridRun = fixture(() => framingPlan);
  const sameStatus = await sameGridRun.worker.status(new AbortController().signal);
  vi.mocked(sameGridRun.worker.status).mockResolvedValue({ ...sameStatus, preservationReview: true });
  await sameGridRun.start('Change the background to light gray.');
  expect(sameGridRun.propose).toHaveBeenCalledOnce();
  const sameGridCritic = sameGridRun.propose.mock.calls[0]![0];
  expect(sameGridCritic.role).toBe('critic');
  expect(sameGridCritic.browserMeasurement?.changedPixels).toBeGreaterThan(0);
  expect(sameGridCritic.browserMeasurement?.meanAbsoluteDelta).toBeGreaterThan(0);
  expect(sameGridCritic.browserGeometry).toMatchObject({
    sourceWidth: 320,
    sourceHeight: 300,
    outputWidth: 320,
    outputHeight: 300,
    gridChanged: false,
    backdropReplaced: true,
  });
  expect(parseGeneralImageModelRequest(JSON.parse(JSON.stringify(sameGridCritic)))?.browserGeometry).toEqual(sameGridCritic.browserGeometry);
  expect(sameGridRun.controller.getSnapshot()).toMatchObject({ phase: 'ready', delivery: { basis: 'accepted' } });
  sameGridRun.controller.dispose();
});

it('admits overlay-text multi-mark by default and opts old-badge in only when both worker status and controller enable it', async () => {
  const overlayGoal = 'Remove the red promotional text. Keep the mailbox unchanged.';
  const badgeGoal = 'Remove the old logo badge. Keep the locker as it is.';
  const markTwo = { kind: 'remove-mark' as const, parameters: { left: 7800, top: 8200, right: 9200, bottom: 9100 } };
  const multiPlan = { kind: 'operation-plan' as const, operations: [mark, markTwo] };
  const native = { width: 640, height: 600 };

  // Controller opt-in alone without worker advertisement keeps gated-off old-badge off the typed route.
  const unadvertised = fixture(() => multiPlan, false, true, accept, undefined, { enabledTypedFamilies: ['old-badge'] });
  await unadvertised.start(badgeGoal, { nativeSourceSize: native });
  expect(unadvertised.propose).toHaveBeenCalledOnce();
  expect(unadvertised.propose.mock.calls[0]![0].operationScene).toBeUndefined();
  unadvertised.controller.dispose();

  // overlay-text is enabled in the default registry allowlist: multi-mark remove-mark runs both crops and keeps atomically.
  const defaultOverlay = fixture(() => multiPlan, false, true, accept);
  const win1 = generalImageRemovalWindow(mark.parameters, native)!;
  const win2 = generalImageRemovalWindow(markTwo.parameters, native)!;
  const windows = [win1, win2];
  let callIndex = 0;
  vi.mocked(defaultOverlay.worker.experiment).mockImplementation(async ({ assets }) => {
    const win = windows[callIndex++]!;
    const crop = assets[0]!, after = decodeGeneralImagePixels(crop)!;
    const inside = (win.mask.y * crop.width + win.mask.x) * 4;
    after.fill(210, inside, inside + 3);
    after[inside + 4] = 210;
    return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(crop.width, crop.height, after)!,
      report: { summary: 'Removed overlay.', measurements: { removalMethod: 2, overlayAlpha: 0.55 } } };
  });
  await defaultOverlay.start(overlayGoal, { nativeSourceSize: native });
  expect(defaultOverlay.propose).toHaveBeenCalledTimes(2);
  expect(defaultOverlay.propose.mock.calls[0]![0].operationScene?.enabledTypedFamilies).toBeUndefined();
  expect(defaultOverlay.worker.experiment).toHaveBeenCalledTimes(2);
  expect(defaultOverlay.controller.getSnapshot()).toMatchObject({ phase: 'ready', delivery: { basis: 'accepted' } });
  await defaultOverlay.controller.keep('human');
  expect(defaultOverlay.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    frameKeep: expect.objectContaining({
      operationRaster: expect.objectContaining({
        steps: [expect.objectContaining({ kind: 'mark' }), expect.objectContaining({ kind: 'mark' })],
      }),
    }),
  }));
  defaultOverlay.controller.dispose();

  // When both worker status and controller enable old-badge, the typed route runs with enabledTypedFamilies advertised.
  const optedInBadge = fixture(() => markPlan, false, true, accept, undefined, { enabledTypedFamilies: ['old-badge'] });
  const baseStatus = await optedInBadge.worker.status(new AbortController().signal);
  vi.mocked(optedInBadge.worker.status).mockResolvedValue({ ...baseStatus, enabledTypedFamilies: ['old-badge'] });
  vi.mocked(optedInBadge.worker.experiment).mockImplementation(async ({ assets }) => {
    const crop = assets[0]!, after = decodeGeneralImagePixels(crop)!;
    const inside = (win1.mask.y * crop.width + win1.mask.x) * 4;
    after.fill(210, inside, inside + 3);
    after[inside + 4] = 210;
    return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(crop.width, crop.height, after)!,
      report: { summary: 'Removed badge.', measurements: { removalMethod: 1 } } };
  });
  await optedInBadge.start(badgeGoal, { nativeSourceSize: native });
  expect(optedInBadge.propose).toHaveBeenCalledTimes(2);
  expect(optedInBadge.propose.mock.calls[0]![0].operationScene?.enabledTypedFamilies).toEqual(['old-badge']);
  expect(optedInBadge.worker.experiment).toHaveBeenCalledOnce();
  expect(optedInBadge.controller.getSnapshot()).toMatchObject({ phase: 'ready', delivery: { basis: 'accepted' } });
  optedInBadge.controller.dispose();
});

it('inherits the typed removal target mask when critic revise sends a repair to the legacy loop', async () => {
  const native = { width: 320, height: 300 };
  const source = operationTestPhoto(false);
  const rgba = decodeGeneralImagePixels(source)!;
  // Paint a bright red overlay inside the mark window so removing it causes a strong localized hue shift.
  const win = generalImageRemovalWindow(mark.parameters, native)!;
  for (let y = win.crop.y + win.mask.y; y < win.crop.y + win.mask.y + win.mask.height; y++) {
    for (let x = win.crop.x + win.mask.x; x < win.crop.x + win.mask.x + win.mask.width; x++) {
      const i = (y * native.width + x) * 4;
      rgba[i] = 220; rgba[i + 1] = 25; rgba[i + 2] = 35;
    }
  }
  const markedSource = encodeGeneralImagePixels(native.width, native.height, rgba)!;
  let criticCount = 0;
  let legacyTurns = 0;
  const propose = vi.fn(generalImageTestImplementation(async request => {
    if (request.operationScene) return markPlan;
    if (request.role === 'critic') {
      criticCount += 1;
      if (criticCount === 1) {
        return { kind: 'critique', verdict: 'revise', summary: 'Faint shadow left.', issues: ['Faint red shadow remains inside the mark box.'] };
      }
      return accept(request);
    }
    legacyTurns += 1;
    if (legacyTurns === 1) {
      return {
        kind: 'experiment',
        explanation: 'Clean remaining red shadow inside the mark area.',
        program: 'def edit(assets, context):\n    return {"pixels": assets["previous-candidate"], "measurements": {}}',
      };
    }
    return oldRoute;
  }));
  const seenDeliveryTargets: Array<boolean> = [];
  const deliveryGate = vi.fn(async (_candidate: unknown, context?: { readonly target: GeneralImagePixels | null }) => {
    const hasTarget = context?.target !== null && context?.target !== undefined;
    seenDeliveryTargets.push(hasTarget);
    if (!hasTarget) {
      return { pass: false, failures: ['product-hue: missing inherited target mask'], measured: [] as readonly string[] };
    }
    return { pass: true, failures: [], measured: ['product-hue'] as readonly string[] };
  });
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', operationPlan: true, markRemoval: true,
      enabledTypedFamilies: ['overlay-text'], provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model,
      providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
    })),
    propose,
    imageEdit: vi.fn(),
    experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async ({ program, assets }) => {
      if (program === GENERAL_IMAGE_REMOVAL_PROGRAM_ID) {
        const crop = assets[0]!, after = decodeGeneralImagePixels(crop)!;
        for (let y = win.mask.y; y < win.mask.y + win.mask.height; y++) {
          for (let x = win.mask.x; x < win.mask.x + win.mask.width; x++) {
            const i = (y * crop.width + x) * 4;
            after[i] = 150; after[i + 1] = 140; after[i + 2] = 140;
          }
        }
        return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(crop.width, crop.height, after)!,
          report: { summary: 'Unmixed red text.', measurements: { removalMethod: 2, overlayAlpha: 0.55 } } };
      }
      // Legacy repair cleans the exact same localized mark area cleanly to neutral gray.
      const prev = assets.find(asset => asset.id === 'previous-candidate') ?? assets[0]!, after = decodeGeneralImagePixels(prev)!;
      for (let y = win.crop.y + win.mask.y; y < win.crop.y + win.mask.y + win.mask.height; y++) {
        for (let x = win.crop.x + win.mask.x; x < win.crop.x + win.mask.x + win.mask.width; x++) {
          const i = (y * native.width + x) * 4;
          after[i] = 135; after[i + 1] = 135; after[i + 2] = 135;
        }
      }
      return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(native.width, native.height, after)!,
        report: { summary: 'Refined mark residue.', measurements: {} as Readonly<Record<string, number>> } };
    }),
    cancel: vi.fn(async () => {}),
  };
  const canvas = {
    capture: vi.fn(),
    publish: vi.fn(async () => ({ status: 'cancelled' as const })),
    readOperationCrop: vi.fn(async (_binding, crop: { x: number; y: number; width: number; height: number }) => {
      const out = new Uint8Array(crop.width * crop.height * 4);
      for (let y = 0; y < crop.height; y++) {
        const srcOff = ((crop.y + y) * native.width + crop.x) * 4;
        out.set(rgba.subarray(srcOff, srcOff + crop.width * 4), y * crop.width * 4);
      }
      return out;
    }),
  };
  const controller = createGeneralImageTaskController(worker, canvas, {
    enabledTypedFamilies: ['overlay-text'],
    deliveryPolicy: { gateVetoesAccept: true, gate: deliveryGate },
  });
  await controller.start({
    goal: 'Remove the red promotional text. Keep the locker unchanged.',
    assets: [{ ...markedSource, id: 'source', name: 'Locker', role: 'source' }],
    nativeSourceSize: native,
    sourceKey: null,
    binding: { documentId: 'photo', revision: 1, generation: 1 },
    sharePreviews: true,
    maxImageCostMicros: 0,
    maxModelCostMicros: 100_000,
  });
  const snap = controller.getSnapshot();
  expect(seenDeliveryTargets).toEqual([true]);
  expect(snap.phase).toBe('ready');
  expect(snap.candidates).toHaveLength(2);
  expect(snap.candidates[1]).toMatchObject({ hardChecks: 'passed', review: 'accepted' });
  expect(snap.selectedCandidateId).toBe(snap.candidates[1]!.id);
  controller.dispose();
});

it('keeps color-variant off by default, and when opted in runs bounded typed repair on a cited edge defect before falling back', async () => {
  const goal = 'Recolor the entire painted product to #2B4568 while keeping natural lighting and shading. Leave metal hardware and the white backdrop as they are.';
  const photo = operationTestPhoto(false);
  const srcBytes = decodeGeneralImagePixels(photo)!;
  const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

  // Default: color-variant stays off the allowlist even when worker advertises localSkills evaluation.
  const defaultRun = fixture(() => oldRoute);
  const baseStatus = await defaultRun.worker.status(new AbortController().signal);
  vi.mocked(defaultRun.worker.status).mockResolvedValue({ ...baseStatus, localSkills: 'evaluation' });
  await defaultRun.start(goal, { assets: [photo] });
  expect(defaultRun.propose).toHaveBeenCalledOnce();
  expect(defaultRun.propose.mock.calls[0]![0].operationScene).toBeUndefined();
  defaultRun.controller.dispose();

  // Opt-in: both worker and controller enable color-variant; review cites a thin edge rim and triggers one bounded repair.
  const recolorPlan: GeneralImageProposal = {
    kind: 'operation-plan',
    operations: [{
      kind: 'recolor-surface',
      parameters: { left: 2500, top: 2500, right: 7500, bottom: 7500, red: 43, green: 69, blue: 104 },
      variants: [{ strength: 1, featherPx: 1 }, { strength: 0.85, featherPx: 1.5 }],
    }],
  };
  let criticCalls = 0;
  const review = (request: GeneralImageModelRequest): GeneralImageProposal => {
    criticCalls += 1;
    if (criticCalls === 1) {
      return {
        kind: 'critique', verdict: 'revise',
        summary: 'Thin tan strips remain along the sloping top rim and right outer edge.',
        issues: ['Thin tan strips remain along the top rim.'],
        metRequirementIds: [],
        unmetRequirementIds: request.requirements.map(({ id }) => id),
      };
    }
    return accept(request);
  };
  const optedIn = fixture(() => recolorPlan, false, false, review, undefined, { enabledTypedFamilies: ['color-variant'] });
  const optStatus = await optedIn.worker.status(new AbortController().signal);
  vi.mocked(optedIn.worker.status).mockResolvedValue({
    ...optStatus,
    localSkills: 'evaluation',
    enabledTypedFamilies: ['color-variant'],
    regionCapabilities: [{
      modelId: SAM31_MODEL_ID,
      checkpointSha256: SAM31_CHECKPOINT_SHA256,
      scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }],
    }],
  });
  const maskAlpha = new Uint8Array(photo.width * photo.height);
  for (let y = 90; y < 210; y++) maskAlpha.fill(255, y * photo.width + 90, y * photo.width + 230);
  optedIn.worker.region = vi.fn(async request => ({
    outcome: { kind: 'alternatives' as const, matchedCount: 1, returnedCount: 1, hasMore: false },
    regions: [{
      id: 'region_1_1', taskId: request.taskId, intentEpoch: 0, sourceAssetId: photo.id,
      sourceSha256: sha256(srcBytes), maskSha256: sha256(maskAlpha),
      width: photo.width, height: photo.height, provenance: 'model' as const,
      modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, version: 1,
      bounds: { x: 90, y: 90, width: 140, height: 120 }, coverage: 0.175,
      score: 0.95, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null,
      alpha8Base64: Buffer.from(maskAlpha).toString('base64'),
    }],
  }));
  const programs: string[] = [];
  vi.mocked(optedIn.worker.experiment).mockImplementation(async request => {
    programs.push(request.program);
    const cropAsset = request.assets[0]!;
    const out = decodeGeneralImagePixels(cropAsset)!.slice();
    const isRepair = request.program === generalImageRecolorRepairProgram('edge-reach');
    // Paint an interior pixel inside the crop's subject region; repair paints a wider strip.
    const yEnd = isRepair ? 130 : 120;
    for (let y = 30; y < yEnd; y++) {
      for (let x = 30; x < 120; x++) {
        const p = (y * cropAsset.width + x) * 4;
        out[p] = 43; out[p + 1] = 69; out[p + 2] = 104;
      }
    }
    return {
      kind: 'candidate',
      pixels: encodeGeneralImagePixels(cropAsset.width, cropAsset.height, out)!,
      report: { summary: 'Recoloured surface.', measurements: { deltaE2000After: 0.4, deltaE2000P95: 6.0, skillLoss: 1.9 } },
    };
  });

  await optedIn.start(goal, { assets: [photo] });
  expect(optedIn.propose.mock.calls[0]![0].operationScene?.enabledTypedFamilies).toEqual(['color-variant']);
  expect(programs).toEqual([
    `${GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID}:0`,
    `${GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID}:1`,
    generalImageRecolorRepairProgram('edge-reach'),
  ]);
  expect(criticCalls).toBe(2);
  expect(optedIn.propose).toHaveBeenCalledTimes(3); // 1 typed plan + 2 single-turn reviews, zero legacy fallback
  expect(optedIn.controller.getSnapshot()).toMatchObject({
    phase: 'ready',
    delivery: { basis: 'accepted' },
  });
  expect(optedIn.controller.getSnapshot().candidates).toHaveLength(2);
  // First critic request received target-scoped measurement with maxOutsideMaskDelta=0 (not null).
  expect(optedIn.propose.mock.calls[1]![0].browserMeasurement?.maxOutsideMaskDelta).toBe(0);
  // Keep publishes via verified frameKeep without requesting a canonical-region areaEdit key.
  optedIn.publish.mockResolvedValueOnce({
    status: 'published',
    binding: { documentId: 'photo', revision: 2, generation: 2 },
    sourceKey: 'src-2',
    layerId: 'layer-2',
    historyEntryId: 'hist-1',
    form: 'replacement',
  });
  const kept = await optedIn.controller.keep();
  expect(kept.status).toBe('published');
  expect(optedIn.publish).toHaveBeenCalledWith(expect.objectContaining({ frameKeep: expect.anything(), form: 'replacement' }));
  expect(optedIn.publish.mock.calls[0]![0]).not.toHaveProperty('areaEdit');
  optedIn.controller.dispose();
});

it('propagates the typed recolor target mask to deliveryGate on previous-candidate fallback repairs', async () => {
  const goal = 'Make this locker dark blue. Keep everything else the same.';
  const photo = operationTestPhoto(false);
  const srcBytes = decodeGeneralImagePixels(photo)!;
  const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const recolorPlan: GeneralImageProposal = {
    kind: 'operation-plan',
    operations: [{
      kind: 'recolor-surface',
      parameters: { left: 2500, top: 2500, right: 7500, bottom: 7500, red: 20, green: 48, blue: 96 },
      variants: [{ strength: 1, featherPx: 1 }, { strength: 0.85, featherPx: 1.5 }],
    }],
  };
  const gateTargets: Array<unknown> = [];
  let legacyTurns = 0;
  let criticTurns = 0;
  const propose = vi.fn(generalImageTestImplementation(async request => {
    if (request.operationScene) return recolorPlan;
    if (request.role === 'critic') {
      criticTurns += 1;
      if (criticTurns === 1) {
        return {
          kind: 'critique', verdict: 'revise',
          summary: 'The locker doors were warped and need manual inspection.',
          issues: ['The locker doors were warped.'],
          metRequirementIds: [],
          unmetRequirementIds: request.requirements.map(({ id }) => id),
        };
      }
      return accept(request);
    }
    legacyTurns += 1;
    if (legacyTurns === 1) {
      return {
        kind: 'experiment',
        program: 'def edit(images, context):\n    return {"pixels": images["previous-candidate"], "summary": "Refined."}',
        explanation: 'Refine previous-candidate.',
        requirementIds: request.requirements.map(({ id }) => id),
      };
    }
    return oldRoute;
  }));
  const run = fixture(() => recolorPlan, false, false, accept, undefined, {
    enabledTypedFamilies: ['color-variant'],
    deliveryPolicy: {
      gateVetoesAccept: true,
      gate: (_candidate, context) => {
        gateTargets.push(context?.target ?? null);
        return { pass: true, failures: [], measured: ['product-hue'] };
      },
    },
  });
  run.worker.propose = propose;
  const baseStatus = await run.worker.status(new AbortController().signal);
  vi.mocked(run.worker.status).mockResolvedValue({
    ...baseStatus,
    localSkills: 'evaluation',
    enabledTypedFamilies: ['color-variant'],
    regionCapabilities: [{
      modelId: SAM31_MODEL_ID,
      checkpointSha256: SAM31_CHECKPOINT_SHA256,
      scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }],
    }],
  });
  const maskAlpha = new Uint8Array(photo.width * photo.height);
  for (let y = 90; y < 210; y++) maskAlpha.fill(255, y * photo.width + 90, y * photo.width + 230);
  run.worker.region = vi.fn(async request => ({
    outcome: { kind: 'alternatives' as const, matchedCount: 1, returnedCount: 1, hasMore: false },
    regions: [{
      id: 'region_1_1', taskId: request.taskId, intentEpoch: 0, sourceAssetId: photo.id,
      sourceSha256: sha256(srcBytes), maskSha256: sha256(maskAlpha),
      width: photo.width, height: photo.height, provenance: 'model' as const,
      modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, version: 1,
      bounds: { x: 90, y: 90, width: 140, height: 120 }, coverage: 0.175,
      score: 0.95, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null,
      alpha8Base64: Buffer.from(maskAlpha).toString('base64'),
    }],
  }));
  vi.mocked(run.worker.experiment).mockImplementation(async request => {
    const asset = request.assets[0]!;
    const out = decodeGeneralImagePixels(asset)!.slice();
    const isSkill = request.program.startsWith(GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID);
    const offset = isSkill ? 30 : 100;
    for (let y = offset; y < offset + 20; y++) {
      for (let x = offset; x < offset + 20; x++) {
        const p = (y * asset.width + x) * 4;
        out[p] = isSkill ? 20 : 24; out[p + 1] = isSkill ? 48 : 52; out[p + 2] = isSkill ? 96 : 100;
      }
    }
    return {
      kind: 'candidate',
      pixels: encodeGeneralImagePixels(asset.width, asset.height, out)!,
      report: { summary: 'Recoloured.', measurements: {} },
    };
  });

  await run.start(goal, { assets: [photo] });
  expect(gateTargets.length).toBeGreaterThan(0);
  // Fallback previous-candidate repair must inherit the typed recolor target mask instead of passing null.
  expect(gateTargets.every(target => target !== null)).toBe(true);
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'ready', delivery: { basis: 'accepted' } });
  run.controller.dispose();
});
