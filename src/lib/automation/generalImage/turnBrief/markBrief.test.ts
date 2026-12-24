// What a marked photo adds to a planner turn, and that it adds nothing else. The unmarked turns themselves are compared whole
// with reviewed copies in scripts/generalImageWorker/sendCardOutbound.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import {
  layerProgramOfferedQueryKinds, parseGeneralImageLayerProgramContext, parsePartQuery,
  type GeneralImageLayerProgramContext, type LayerProgramRepairContext, type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createDocument, setDocumentSelection, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { clearAskMarkedArea, resetAskAreaState, resolveActiveAskArea, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { createGeneralImageCanvasPort } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';
import { buildTurnBrief } from '.';
import { MARKED_AREA_QUERY } from './markBrief';

const size = { width: 1400, height: 1000 };
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 1, id: 'tap', kind: 'product', label: 'Tap', box: { left: 3000, top: 2000, right: 7000, bottom: 9000 }, reliable: true }],
};
const program: LayerProgram = {
  programId: 'lp-1', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], post: [], attempts: [],
  intent: [{ id: 'i1', say: 'Make it look like brass.', layerId: 'tone' }],
  pre: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.3 }, opacity: 1 } }],
  reframe: { kind: 'straighten', width: 0, height: 0, rotationDegrees: 1 },
};
const doubt = { primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, note: 'Too dark.' } as const;
const repair = (targetLayerId: string, extra: Partial<LayerProgramRepairContext> = {}): GeneralImageLayerProgramContext => ({
  mode: 'repair', scene, refusedRungs: [], currentProgram: program,
  repair: { targetLayerId, doubt: { ...doubt, layerId: targetLayerId }, triedRungs: [], frozenLayerIds: [], replayLayerIds: [], ...extra },
});
const plan: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
/** The turns that read the person's words and can answer with the marked area. */
const told: readonly (readonly [string, GeneralImageLayerProgramContext])[] = [
  ['plan', plan],
  ['follow-up', { mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Make it darker.', steerEpoch: 1 } }],
  ['repair', repair('tone')],
  ['repair of several findings', repair('tone', { openFindingId: 'f1', openFindings: [{ findingId: 'f1', targetLayerId: 'tone', doubt: { ...doubt, layerId: 'tone' } }] })],
];
const notTold: readonly (readonly [string, GeneralImageLayerProgramContext])[] = [
  ['repair of the frame', repair('reframe')],
  ['point', { mode: 'point', scene, refusedRungs: [], point: { queryId: 'q1', query: { kind: 'find', noun: 'tap', count: 'one' }, candidatePicks: [{ pick: 1, label: 'Tap', box: scene.parts[0]!.box }] } }],
  ['review', { mode: 'review', scene, refusedRungs: [], review: { instructions: 'Review the edit.', allowedLayerIds: ['tone'] } }],
];

const marked = (turn: GeneralImageLayerProgramContext): GeneralImageLayerProgramContext => ({ ...turn, scene: { ...turn.scene, hasUserMask: true } });
type Mask = Readonly<{ id: string; name: string; width: number; height: number }>;
/** `references`: the ids of the attached pictures. */
function brief(turn: GeneralImageLayerProgramContext, mask: Mask | null, compact: boolean, goal = 'Make this look like brass.', references: readonly string[] = []) {
  const plain = references.length ? { ...turn, scene: { ...turn.scene, logoReference: true } } : turn;
  const lp = mask ? marked(plain) : plain;
  expect(parseGeneralImageLayerProgramContext(lp), 'a turn the worker would take').not.toBeNull();
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: turn.mode === 'review' ? 'critic' : 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: false, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    assets: [{ id: 'source', name: 'photo', role: 'source', ...size }, ...(mask ? [{ ...mask, role: 'mask' as const }] : []),
      ...references.map(id => ({ id, name: 'logo.png', role: 'reference' as const, width: 64, height: 64 }))],
    previews: [], previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
  };
  return buildTurnBrief(request, lp, compact);
}
const byApp: Mask = { id: 'selection', name: 'Marked area', ...size };
const namesQuery = (instructions: string) => instructions.includes(`${MARKED_AREA_QUERY.kind} query (regionKey:"${MARKED_AREA_QUERY.regionKey}")`);
const isTold = (mask: Mask) => namesQuery(brief(plan, mask, false).contract.instructions);
/** The one passage `longer` has that `plain` lacks, or null when they differ in any other way. */
function insertedPassage(plain: string, longer: string): string | null {
  const length = longer.length - plain.length;
  let at = 0;
  while (at < plain.length && plain[at] === longer[at]) at += 1;
  return plain === longer.slice(0, at) + longer.slice(at + length) ? longer.slice(at, at + length) : null;
}

const SIDE = 48;
const bytes = (length: number, value: (i: number) => number) => Uint8Array.from({ length }, (_, i) => value(i));
/** The middle of the photo: what the person selects in these tests, and what the engine edits. */
const middle = (i: number) => Math.abs(i % SIDE - 23.5) < 12 && Math.abs(Math.floor(i / SIDE) - 23.5) < 12;
const corner = (i: number) => i % SIDE < 10 && i < SIDE * 10;
const maskOf = (area: (i: number) => boolean) => Float32Array.from({ length: SIDE * SIDE }, (_, i) => Number(area(i)));
const openDocument = () => useEditorStore.getState().document!;
/** What a brush stroke or a click on the photo in Ask does. */
const markInAsk = (area: (i: number) => boolean) => setAskMarkedArea({ documentId: openDocument().id, revision: openDocument().revision, width: SIDE, height: SIDE }, maskOf(area));
const removeMark = () => clearAskMarkedArea(openDocument());

/** A photo open in the editor, and the canvas port the app reads and changes it through. A kept edit is a new layer. */
function openPhoto(selected?: (i: number) => boolean) {
  resetAskAreaState();
  const pixels = new Map([['base', bytes(SIDE * SIDE * 4, i => (i % 4 === 3 ? 255 : middle(i >> 2) ? 170 : 115))]]);
  const photo = createDocument({ id: 'photo', name: 'Photo', width: SIDE, height: SIDE, activeLayerId: 'base',
    layers: [createRasterLayer({ id: 'base', name: 'Base', width: SIDE, height: SIDE })] });
  useEditorStore.getState().setDocument(selected
    ? setDocumentSelection(photo, createSelectionFromMask(SIDE, SIDE, maskOf(selected))) : photo);
  useEditorStore.setState({ resourceBridge: {
    installLayerPixelsChecked: (layer: Layer, _width: number, _height: number, data: Uint8Array) => Boolean(pixels.set(layer.id, data.slice())),
    disposeLayer: (id: string) => { pixels.delete(id); },
  } as unknown as LayerResourceBridge });
  const witness = Object.freeze({});
  const compositor = {
    readCompositePixelsSrgb: ({ layers }: Document) => ({ width: SIDE, height: SIDE,
      data: bytes(SIDE * SIDE * 4, i => layers.reduce((under, layer) => (pixels.get(layer.id)?.[i | 3] ? pixels.get(layer.id)![i]! : under), 0)) }),
    captureDocumentResourceWitness: () => witness, documentResourceWitnessMatches: () => true,
    captureLayerResourceWitness: () => witness, layerResourceWitnessMatches: () => true,
  };
  const canvas = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
  return { canvas,
    capture: async (selection: 'ignore' | 'editable' | 'protected') => (await canvas.capture(new AbortController().signal, { selection, areaEdit: selection !== 'ignore' }))!,
    /** As Ask captures what is marked: its own mark, or the selection with a softened edge. */
    captureForAsk: async () => (await canvas.capture(new AbortController().signal, { selection: 'editable', areaMask: resolveActiveAskArea(openDocument()).featheredMask, areaEdit: true }))! };
}
type Photo = ReturnType<typeof openPhoto>;
type Controller = ReturnType<typeof createGeneralImageFollowupController>;
const say = (words: string) => (controller: Controller) => generalImageFollowups(controller)!.send(words);
const askForMore = say('Make it warmer');
const pressContinue = (controller: Controller) => controller.continueAssignment('Make it warmer');

/** The app's own controllers run an edit on the photo, keep it and ask for another; only the planner and the image service are stand-ins. Gives the last planner turn. */
async function requestAfterKeep(
  { canvas }: Photo, captured: Awaited<ReturnType<Photo['capture']>>, next: (controller: Controller) => Promise<void> = askForMore,
): Promise<GeneralImageModelRequest> {
  const { asset, selectionMask, ...taken } = captured;
  const asked: GeneralImageModelRequest[] = [];
  const worker: GeneralImageWorkerPort = {
    status: async () => candidateFixtureStatus,
    propose: async request => {
      if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
      const [queries, where] = asked.push(request) === 1 ? [[], { pick: 1 }] : [[{ id: 'area', query: MARKED_AREA_QUERY }], { part: 'area' }];
      return generalImageTestTurn(request, { kind: 'layer-program-plan', queries, reframe: null, post: [], summary: 'Done.', intent: [{ id: 'i1', layerId: 'tap', say: 'Repaint the tap.' }],
        pre: [{ id: 'tap', kind: 'patch', where, detail: 'none', source: selectionMask ? { fill: [40 * asked.length, 70, 75] } : { generative: { prompt: 'Brass.', refs: [] } } }] });
    },
    imageEdit: async ({ source }) => ({ pixels: encodeGeneralImagePixels(source.width, source.height, bytes(source.width * source.height * 4, i => (i % 4 === 3 ? 255 : 60)))!,
      summary: 'Done.', measurements: {}, chargedMicros: 1, costStatus: 'actual' }),
    experiment: vi.fn(), cancel: async () => undefined,
  };
  const photo = { width: SIDE, height: SIDE };
  const firstScene = () => ({ scene: { ...scene, native: photo, working: photo, generativeEditAvailable: true as const },
    atlas: { workingSize: photo, nativeSize: photo, getMask: () => bytes(SIDE * SIDE, i => (middle(i) ? 255 : 0)), isReliable: () => true, listPicks: () => [1], listParts: () => ['tap'] } });
  const layerProgramHooks = { get buildSceneAndAtlas() { return asked.length ? undefined : firstScene; } };
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, { layerProgramHooks }), canvas, 1_000);
  try {
    await controller.start({ ...taken, areaEdit: Boolean(selectionMask), goal: 'Use the image model to repaint the tap.', assets: [asset, ...(selectionMask ? [selectionMask] : [])],
      sharePreviews: false, maxImageCostMicros: 1_000_000, maxModelCostMicros: 1_000_000 });
    expect(await controller.keep('human')).toMatchObject({ status: 'published' });
    const before = asked.length;
    await next(controller);
    expect(asked.length, 'a later turn was asked').toBeGreaterThan(before);
    return asked.at(-1)!;
  } finally { controller.dispose(); }
}

const isSaid = (request: GeneralImageModelRequest) => namesQuery(buildTurnBrief(request, request.layerProgram!).contract.instructions);

afterEach(() => { useEditorStore.getState().setDocument(null); useEditorStore.setState({ resourceBridge: null }); resetAskAreaState(); });

describe('the marked area in a planner turn', () => {
  it.each(told.flatMap(([name, turn]) => [false, true].map(compact => [name, compact, turn] as const)))(
    '%s, compact %s: a mark adds one passage of fixed words, and everything else is as without it', (_, compact, turn) => {
      const plain = brief(turn, null, compact), withMark = brief(turn, byApp, compact);
      const passage = insertedPassage(plain.contract.instructions, withMark.contract.instructions);
      expect(passage).not.toBeNull();
      expect(namesQuery(passage!)).toBe(true);
      expect(namesQuery(plain.contract.instructions)).toBe(false);

      const metadata = JSON.parse(plain.contract.metadata) as { scene: object };
      expect(JSON.parse(withMark.contract.metadata)).toEqual({ ...metadata, scene: { ...metadata.scene, hasUserMask: true } });
      expect(withMark.sends.filter(item => item.name !== 'scene.hasUserMask')).toEqual(plain.sends);

      // Nothing about the mark or the request is in the words: another file name, size or goal gives the same ones.
      expect(brief(turn, { id: 'mask-7', name: 'zqfilename.png', width: 7, height: 5 }, compact)).toEqual(withMark);
      const other = 'Brighten the photo.';
      expect(insertedPassage(brief(turn, null, compact, other).contract.instructions, brief(turn, byApp, compact, other).contract.instructions)).toBe(passage);
    });

  it.each(told)('%s: the query it names is one the same turn accepts', (_, turn) => {
    expect(layerProgramOfferedQueryKinds(marked(turn))).toContain(MARKED_AREA_QUERY.kind);
    expect(parsePartQuery(MARKED_AREA_QUERY)).toEqual(MARKED_AREA_QUERY);
    // Why the words give the key: one the planner makes up from the request is refused, and the reply with it.
    expect(parsePartQuery({ ...MARKED_AREA_QUERY, regionKey: 'the handle' })).toBeNull();
  });

  it.each(notTold)('%s: the words are the same with and without a mark', (_, turn) => {
    expect(brief(turn, byApp, false).contract.instructions).toBe(brief(turn, null, false).contract.instructions);
  });

  it.each(told.flatMap(([name, turn]) => [
    ['Put this here.', /"put this here"[^"]*\breference\b[^"]*\bwhere they marked\b/u],
    ['Make it look like this.', /"make it look like this"[^"]*\bwhat they marked\b[^"]*\breference\b/u],
  ].map(([goal, meaning]) => [name, goal as string, meaning as RegExp, turn] as const)))(
    '%s, "%s" beside an attached reference: the words say which one is the reference and which the mark', (_, goal, meaning, turn) => {
      const passage = (references: readonly string[]) => insertedPassage(
        brief(turn, null, false, goal, references).contract.instructions, brief(turn, byApp, false, goal, references).contract.instructions);
      const alone = passage([]), beside = passage(['reference-1']);
      expect(beside).toMatch(meaning);
      expect(namesQuery(beside!)).toBe(true);
      // The words used without a reference call the mark "this", which the reference sentence would contradict.
      expect(beside).not.toBe(alone);
      expect(passage(['edit_result']), 'a picture the engine made is not a reference the person attached').toBe(alone);
    });

  it('is said of a selection the person edits, not of one they protect or of the whole photo', async () => {
    const { capture } = openPhoto(middle);
    expect(isTold((await capture('editable')).selectionMask!)).toBe(true);
    expect(isTold((await capture('protected')).selectionMask!), 'this mask is everything around what they selected').toBe(false);
    expect(isTold((await openPhoto(() => true).capture('editable')).selectionMask!)).toBe(false);
  });

  it('is said again after the person keeps an edit of the area they marked, while that mark stands', async () => {
    const selected = openPhoto(middle);
    expect(isSaid(await requestAfterKeep(selected, await selected.capture('editable')))).toBe(true);
    const inAsk = openPhoto(middle);
    expect(isSaid(await requestAfterKeep(inAsk, await inAsk.captureForAsk(), pressContinue))).toBe(true);
    const brushed = openPhoto();
    markInAsk(middle);
    expect(isSaid(await requestAfterKeep(brushed, await brushed.captureForAsk()))).toBe(true);
  });

  // The next turn still sends the area of the kept edit.
  it.each<[string, (controller: Controller) => Promise<void>]>([
    ['removes the mark and asks for more', async controller => { removeMark(); await askForMore(controller); }],
    ['marks another spot and asks for more', async controller => { markInAsk(corner); await askForMore(controller); }],
    ['removes the mark and presses Continue', async controller => { removeMark(); await pressContinue(controller); }],
    ['says undo, removes the mark and asks for more', async controller => { await say('Undo')(controller); removeMark(); await askForMore(controller); }],
  ])('is not said of the area they marked before once the person keeps the edit, then %s', async (_, next) => {
    const inAsk = openPhoto(middle);
    expect(isSaid(await requestAfterKeep(inAsk, await inAsk.captureForAsk(), next))).toBe(false);
    const selected = openPhoto(middle);
    expect(isSaid(await requestAfterKeep(selected, await selected.capture('editable'), next))).toBe(false);
  });

  it('is said once more when they mark that area again after another Keep', async () => {
    const photo = openPhoto();
    markInAsk(middle);
    expect(isSaid(await requestAfterKeep(photo, await photo.captureForAsk(), async controller => {
      removeMark();
      await askForMore(controller);
      expect(await controller.keep('human')).toMatchObject({ status: 'published' });
      markInAsk(middle);
      await askForMore(controller);
    }))).toBe(true);
  });

  it('is not said of the engine’s own area, which a kept paid edit leaves on a photo nobody marked', async () => {
    const photo = openPhoto();
    const followUp = await requestAfterKeep(photo, await photo.capture('ignore'));
    expect(followUp.layerProgram!.scene.hasUserMask, 'that area still limits the next edit').toBe(true);
    expect(isSaid(followUp)).toBe(false);
    // A new request on the kept photo gets the same area from the canvas, under another id and name.
    const { areaOrigin, selectionMask } = await photo.capture('ignore');
    expect(areaOrigin).toBe('engine');
    expect(isTold(selectionMask!)).toBe(false);
  });
});
