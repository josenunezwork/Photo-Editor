// What a marked photo adds to a planner turn, and that it adds nothing else. The unmarked turns themselves are compared whole
// with reviewed copies in scripts/generalImageWorker/sendCardOutbound.test.ts.
import { describe, expect, it, vi } from 'vitest';
import {
  layerProgramOfferedQueryKinds, parseGeneralImageLayerProgramContext, parsePartQuery,
  type GeneralImageLayerProgramContext, type LayerProgramRepairContext, type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createDocument, setDocumentSelection } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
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
function brief(turn: GeneralImageLayerProgramContext, mask: Readonly<{ name: string; width: number; height: number }> | null, compact: boolean, goal = 'Make this look like brass.') {
  const lp = mask ? marked(turn) : turn;
  expect(parseGeneralImageLayerProgramContext(lp), 'a turn the worker would take').not.toBeNull();
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: turn.mode === 'review' ? 'critic' : 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: false, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    assets: [{ id: 'source', name: 'photo', role: 'source', ...size }, ...(mask ? [{ id: 'mask', role: 'mask' as const, ...mask }] : [])],
    previews: [], previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
  };
  return buildTurnBrief(request, lp, compact);
}
const byApp = { name: 'Marked area', ...size };
const namesQuery = (instructions: string) => instructions.includes(`${MARKED_AREA_QUERY.kind} query (regionKey:"${MARKED_AREA_QUERY.regionKey}")`);
/** The one passage `longer` has that `plain` lacks, or null when they differ in any other way. */
function insertedPassage(plain: string, longer: string): string | null {
  const length = longer.length - plain.length;
  let at = 0;
  while (at < plain.length && plain[at] === longer[at]) at += 1;
  return plain === longer.slice(0, at) + longer.slice(at + length) ? longer.slice(at, at + length) : null;
}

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
      expect(brief(turn, { name: 'zqfilename.png', width: 7, height: 5 }, compact)).toEqual(withMark);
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

  it('is not said of a selection the person protects, whose mask is everything around it', async () => {
    const selected = Float32Array.from({ length: 20 * 20 }, (_, i) => (i % 20 < 8 && i < 160 ? 1 : 0));
    useEditorStore.getState().setDocument(setDocumentSelection(createDocument({
      id: 'protect', name: 'Photo', width: 20, height: 20, activeLayerId: 'base',
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 20, height: 20 })],
    }), createSelectionFromMask(20, 20, selected)));
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const witness = Object.freeze({});
    const compositor = {
      readCompositePixelsSrgb: () => ({ width: 20, height: 20, data: new Uint8Array(20 * 20 * 4).fill(255) }),
      captureDocumentResourceWitness: () => witness, documentResourceWitnessMatches: () => true,
      captureLayerResourceWitness: () => witness, layerResourceWitnessMatches: () => true,
    };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const said = async (selection: 'editable' | 'protected', areaEdit: boolean) => {
      const capture = await port.capture(new AbortController().signal, { selection, areaEdit });
      return namesQuery(brief(plan, capture!.selectionMask!, false).contract.instructions);
    };
    try {
      expect([await said('editable', false), await said('editable', true)]).toEqual([true, true]);
      expect([await said('protected', false), await said('protected', true)]).toEqual([false, false]);
    } finally {
      useEditorStore.getState().setDocument(null);
      useEditorStore.setState({ resourceBridge: null });
    }
  });
});
