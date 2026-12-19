import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  layerProgramOfferedQueryKinds,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import type { Layer, LayerProgram } from './layerProgramTypes';

// The schema a turn sends and the reply filter that admits its answer must offer the same query kinds in every mode.
const box = { left: 1000, top: 2000, right: 3000, bottom: 4000 };
const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 },
  working: { width: 1000, height: 800 },
  backdrop: 'plain',
  subject: null,
  tilt: 0,
  corners: [],
  logoReference: true,
  upscale: false,
  markRemoval: true,
  inpaintLamaAvailable: true,
  parts: [{ pick: 1, id: 'table', kind: 'floor', label: 'Table', box: { left: 0, top: 5000, right: 10000, bottom: 10000 }, reliable: true }],
};
const removal: Layer = { id: 'fix', kind: 'patch', where: { part: 'stain' }, source: { inpaint: 'lama' }, detail: 'none' };
const familyLayers: Readonly<Record<string, Layer>> = {
  removal,
  tone: { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } },
  mark: { id: 'logo', kind: 'patch', where: { pick: 1 }, source: { asset: 'logo', fit: 'contain' }, detail: 'none' },
  background: { id: 'shadow', kind: 'patch', where: { pick: 1 }, source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none' },
  unscoped: { id: 'gen', kind: 'patch', where: { pick: 1 }, source: { generative: { prompt: 'Clean the corner.', refs: [] } }, detail: 'none' },
};
const program: LayerProgram = {
  programId: 'lp-kinds', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Remove the stain.', layerId: 'fix' }],
  queries: [{ id: 'stain', query: { kind: 'find', noun: 'stain', count: 'one' } }],
  pre: Object.values(familyLayers).filter((layer, i, all) => all.findIndex(other => other.id === layer.id) === i),
  reframe: null, post: [], attempts: [],
};
const doubt = (layerId: string) => ({ layerId, primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Missed.' } as const);
const repairContext = (targetLayerId: string): GeneralImageLayerProgramContext => ({
  mode: 'repair', scene, refusedRungs: [], currentProgram: program,
  repair: { targetLayerId, doubt: doubt(targetLayerId), triedRungs: [], frozenLayerIds: [], replayLayerIds: [] },
});
const QUERIES: Readonly<Record<string, unknown>> = {
  find: { kind: 'find', noun: 'crumb', count: 'all', near: box },
  'mark-stroke': { kind: 'mark-stroke', near: box },
  'overlay-strokes': { kind: 'overlay-strokes', near: box },
  'auto-people': { kind: 'auto-people' },
  'auto-hardware': { kind: 'auto-hardware', inside: { pick: 1 } },
  'interior-holes': { kind: 'interior-holes', inside: { pick: 1 } },
  'sam-points': { kind: 'sam-points', foreground: [[2000, 3000]], background: [[2600, 3000]], box },
  'scattered-defects': { kind: 'scattered-defects', surface: { pick: 1 }, near: box },
  'attached-shadow': { kind: 'attached-shadow', of: { pick: 1 } },
  'color-region': { kind: 'color-region', seed: [2000, 3000], near: box },
};

// Every family may retone its target with an adjust layer, so the reply differs between families only in its query.
const retone = (id: string): Layer => ({ id, kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.1 }, opacity: 1 } });
type Turn = Readonly<{ context: GeneralImageLayerProgramContext; reply: (query: unknown) => Readonly<{ kind: string }> & Record<string, unknown> }>;
const turns: Readonly<Record<string, Turn>> = {
  plan: {
    context: { mode: 'plan', scene, refusedRungs: [] },
    reply: query => ({ kind: 'layer-program-plan', intent: [{ id: 'i', say: 'Fix it.', layerId: 'p' }], queries: [{ id: 'q', query }],
      pre: [{ id: 'p', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.1 }, opacity: 1 } }], reframe: null, post: [], summary: 'Fix.' }),
  },
  diff: {
    context: { mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Also the spot.', steerEpoch: 1 } },
    reply: query => ({ kind: 'layer-program-diff', intent: [], queries: [{ id: 'q', query }], removeLayerIds: [], upsertPre: [],
      reframe: null, keepReframe: true, upsertPost: [], summary: 'Fix.' }),
  },
  ...Object.fromEntries(Object.entries(familyLayers).map(([family, layer]) => [`repair:${family}`, {
    context: repairContext(layer.id),
    reply: (query: unknown) => ({ kind: 'layer-program-repair', targetLayerId: layer.id, queries: [{ id: 'q', query }], replacementLayers: [retone(layer.id)], reframe: null, summary: 'Fix.' }),
  }])),
  // Grouped findings on a tone and a removal layer: the schema offers the union, so a tone decision may use a removal kind.
  'repair-findings': {
    context: { ...repairContext('tone'), repair: { ...repairContext('tone').repair!, openFindings: [
      { findingId: 'f-tone', targetLayerId: 'tone', doubt: doubt('tone') },
      { findingId: 'f-fix', targetLayerId: 'fix', doubt: doubt('fix') },
    ] } },
    reply: query => ({ kind: 'layer-program-repair-findings', summary: 'Fix.', decisions: [
      { findingId: 'f-tone', decision: 'fix-with-operation', operation: { queries: [{ id: 'q', query }], replacementLayers: [familyLayers.tone], reframe: null } },
      { findingId: 'f-fix', decision: 'cannot', reason: 'No tool.' },
    ] }),
  },
};

describe('LayerProgram query kinds per turn', () => {
  it('admits a query kind in the reply exactly when the turn schema offers it, in every mode and repair family', () => {
    const offered: Record<string, string[]> = {};
    for (const [name, turn] of Object.entries(turns)) {
      const validate = new Ajv().compile(generalImageLayerProgramSchema(turn.context, false, true));
      offered[name] = [];
      for (const [kind, query] of Object.entries(QUERIES)) {
        const proposal = turn.reply(query);
        const bySchema = validate({ proposal });
        const reasons: string[] = [];
        const byFilter = generalImageLayerProgramReplyAllowed(proposal, turn.context, false, reason => reasons.push(reason));
        expect(byFilter, `${name} ${kind}: schema ${bySchema} ${JSON.stringify(validate.errors?.slice(0, 2))}, filter ${reasons.join(';')}`).toBe(bySchema);
        if (bySchema) offered[name].push(kind);
        else expect(reasons.join(';'), `${name} ${kind}`).toContain('is not offered on this turn');
      }
    }
    console.info(`[offered-kinds] ${JSON.stringify(offered)}`);
    const plan = ['find', 'mark-stroke', 'overlay-strokes', 'auto-people', 'auto-hardware', 'interior-holes'];
    const every = [...plan, 'sam-points', 'scattered-defects', 'attached-shadow', 'color-region'];
    const surface = ['find', 'auto-people', 'auto-hardware', 'interior-holes'];
    expect(offered).toEqual({
      plan, diff: every, 'repair:removal': every, 'repair:tone': surface, 'repair:mark': every, 'repair:background': surface,
      'repair:unscoped': every, 'repair-findings': every,
    });
  });

  it('names the same kinds the schema carries', () => {
    for (const turn of Object.values(turns)) {
      const text = JSON.stringify(generalImageLayerProgramSchema(turn.context, false, true));
      const inSchema = [...text.matchAll(/"kind":\{"type":"string","enum":\["([a-z-]+)"/g)].map(match => match[1]!)
        .filter(kind => kind in QUERIES || kind === 'person-selection' || kind === 'capability-mask');
      expect([...new Set(inSchema)].sort()).toEqual([...layerProgramOfferedQueryKinds(turn.context)].sort());
    }
  });
});
