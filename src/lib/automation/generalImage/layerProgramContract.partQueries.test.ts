import { describe, expect, it } from 'vitest';
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  parseMatteExpr,
  parsePartQuery,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import type { LayerProgram } from './layerProgramTypes';

const box = { left: 1000, top: 2000, right: 3000, bottom: 4000 };

describe('PartQuery sam-points', () => {
  it('round-trips clicks, a seed box, within and a label, dropping null optionals', () => {
    const query = { kind: 'sam-points', foreground: [[1200, 2500], [1800, 3000]], background: [[2900, 3900]], box, within: { part: 'panel' }, label: 'cable' };
    expect(parsePartQuery(query)).toEqual(query);
    expect(parsePartQuery({ kind: 'sam-points', foreground: [[0, 10000]], background: [], box: null, within: null, label: null }))
      .toEqual({ kind: 'sam-points', foreground: [[0, 10000]], background: [] });
    expect(parsePartQuery({ kind: 'sam-points', foreground: [], background: [[5, 5]], box })).toEqual({ kind: 'sam-points', foreground: [], background: [[5, 5]], box });
  });

  it('refuses a prompt SAM cannot answer', () => {
    const nine = Array.from({ length: 9 }, (_, i) => [i * 100, i * 100]);
    for (const bad of [
      { kind: 'sam-points', foreground: [], background: [[5, 5]] }, // nothing to aim at
      { kind: 'sam-points', foreground: nine, background: [] }, // more than 8 on a side
      { kind: 'sam-points', foreground: [[10001, 5]], background: [] }, // off the grid
      { kind: 'sam-points', foreground: [[1.5, 5]], background: [] },
      { kind: 'sam-points', foreground: [[1, 2, 3]], background: [] },
      { kind: 'sam-points', foreground: [[1, 2]] }, // background required
      { kind: 'sam-points', foreground: [[1, 2]], background: [], label: '' },
      { kind: 'sam-points', foreground: [[1, 2]], background: [], within: { part: 'bad id!' } },
      { kind: 'sam-points', foreground: [[1, 2]], background: [], extra: true },
    ]) expect(parsePartQuery(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('PartQuery scattered-defects', () => {
  it('round-trips surface, polarity and near; every field is optional', () => {
    const query = { kind: 'scattered-defects', surface: { pick: 2 }, polarity: 'dark', near: box };
    expect(parsePartQuery(query)).toEqual(query);
    expect(parsePartQuery({ kind: 'scattered-defects', surface: null, polarity: null, near: null })).toEqual({ kind: 'scattered-defects' });
  });

  it('refuses an unknown polarity, a bad surface or a degenerate box', () => {
    expect(parsePartQuery({ kind: 'scattered-defects', polarity: 'both' })).toBeNull();
    expect(parsePartQuery({ kind: 'scattered-defects', surface: { pick: 0 } })).toBeNull();
    expect(parsePartQuery({ kind: 'scattered-defects', near: { left: 10, top: 10, right: 10, bottom: 20 } })).toBeNull();
  });
});

describe('PartQuery attached-shadow', () => {
  it('needs the part whose shadow it is', () => {
    expect(parsePartQuery({ kind: 'attached-shadow', of: { part: 'cable' } })).toEqual({ kind: 'attached-shadow', of: { part: 'cable' } });
    expect(parsePartQuery({ kind: 'attached-shadow' })).toBeNull();
    expect(parsePartQuery({ kind: 'attached-shadow', of: null })).toBeNull();
  });
});

describe('PartQuery color-region', () => {
  it('round-trips a seed inside its box, within and tolerance', () => {
    const query = { kind: 'color-region', seed: [2000, 3000], near: box, within: { part: 'shirt' }, tolerance: 12 };
    expect(parsePartQuery(query)).toEqual(query);
    expect(parsePartQuery({ kind: 'color-region', seed: [1000, 4000], near: box, within: null, tolerance: null }))
      .toEqual({ kind: 'color-region', seed: [1000, 4000], near: box });
  });

  it('refuses a seed outside the box, a missing box and an out-of-range tolerance', () => {
    expect(parsePartQuery({ kind: 'color-region', seed: [999, 3000], near: box })).toBeNull();
    expect(parsePartQuery({ kind: 'color-region', seed: [2000, 3000] })).toBeNull();
    expect(parsePartQuery({ kind: 'color-region', seed: [2000, 3000], near: box, tolerance: 1 })).toBeNull();
    expect(parsePartQuery({ kind: 'color-region', seed: [2000, 3000], near: box, tolerance: 31 })).toBeNull();
  });
});

describe('MatteExpr ring px on the wire', () => {
  it('admits a negative px (the band inside the matte) as matteExpr computes it, never 0 or past the limit', () => {
    expect(parseMatteExpr({ minus: [{ part: 'a' }, { ring: { part: 'a' }, px: -3 }] }))
      .toEqual({ minus: [{ part: 'a' }, { ring: { part: 'a' }, px: -3 }] });
    expect(parseMatteExpr({ ring: { part: 'a' }, px: -64 })).toEqual({ ring: { part: 'a' }, px: -64 });
    expect(parseMatteExpr({ ring: { part: 'a' }, px: 0 })).toBeNull();
    expect(parseMatteExpr({ ring: { part: 'a' }, px: -65 })).toBeNull();
    expect(parseMatteExpr({ ring: { part: 'a' }, px: 65 })).toBeNull();
  });
});

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 },
  working: { width: 1000, height: 800 },
  backdrop: 'plain',
  subject: null,
  tilt: 0,
  corners: [],
  logoReference: false,
  upscale: false,
  markRemoval: true,
  inpaintLamaAvailable: true,
  parts: [{ pick: 1, id: 'table', kind: 'floor', label: 'Table', box: { left: 0, top: 5000, right: 10000, bottom: 10000 }, reliable: true }],
};
const program: LayerProgram = {
  programId: 'lp-q', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Remove the stain.', layerId: 'fix' }],
  queries: [{ id: 'stain', query: { kind: 'find', noun: 'stain', count: 'one' } }],
  pre: [{ id: 'fix', kind: 'patch', where: { part: 'stain' }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null, post: [], attempts: [],
};
const doubt = { layerId: 'fix', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Missed.' } as const;
const contexts: Record<'plan' | 'repair' | 'diff', GeneralImageLayerProgramContext> = {
  plan: { mode: 'plan', scene, refusedRungs: [] },
  repair: { mode: 'repair', scene, refusedRungs: [], currentProgram: program,
    repair: { targetLayerId: 'fix', doubt, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] } },
  diff: { mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Also the spot.', steerEpoch: 1 } },
};
const NEW_QUERIES = {
  'sam-points': { kind: 'sam-points', foreground: [[2000, 3000]], background: [[2600, 3000]] },
  'scattered-defects': { kind: 'scattered-defects', surface: { pick: 1 }, polarity: 'light' },
  'attached-shadow': { kind: 'attached-shadow', of: { pick: 1 } },
  'color-region': { kind: 'color-region', seed: [2000, 3000], near: box },
} as const;

function reply(mode: 'plan' | 'repair' | 'diff', id: string, query: unknown) {
  const where = { part: id };
  const layer = { id: 'fix2', kind: 'patch', where, source: { inpaint: 'lama' }, detail: 'none' };
  if (mode === 'plan') {
    return { kind: 'layer-program-plan', intent: [{ id: 'i', say: 'Fix it.', layerId: 'fix2' }], queries: [{ id, query }], pre: [layer], reframe: null, post: [], summary: 'Fix.' };
  }
  if (mode === 'repair') {
    return { kind: 'layer-program-repair', targetLayerId: 'fix', queries: [{ id, query }], replacementLayers: [{ ...layer, id: 'fix' }], reframe: null, summary: 'Fix.' };
  }
  return { kind: 'layer-program-diff', intent: [], queries: [{ id, query }], removeLayerIds: [], upsertPre: [layer], reframe: null, keepReframe: true, upsertPost: [], summary: 'Fix.' };
}

describe('which turns may use the new queries', () => {
  it('admits sam-points and color-region on repair and diff turns only; speck and shadow queries on every turn', () => {
    const admitted: string[] = [];
    for (const mode of ['plan', 'repair', 'diff'] as const) {
      for (const [kind, query] of Object.entries(NEW_QUERIES)) {
        const reasons: string[] = [];
        if (generalImageLayerProgramReplyAllowed(reply(mode, `q-${kind}`, query), contexts[mode], false, reason => reasons.push(reason))) {
          admitted.push(`${mode}:${kind}`);
        } else if (mode === 'plan') {
          expect(reasons.join(';')).toContain('only offered on repair and diff turns');
        }
      }
    }
    console.info(`[admitted] ${admitted.join(',')}`);
    expect(admitted).toEqual([
      'plan:scattered-defects', 'plan:attached-shadow',
      'repair:sam-points', 'repair:scattered-defects', 'repair:attached-shadow', 'repair:color-region',
      'diff:sam-points', 'diff:scattered-defects', 'diff:attached-shadow', 'diff:color-region',
    ]);
  });

  it('refuses a query whose scope names an unknown part', () => {
    expect(generalImageLayerProgramReplyAllowed(reply('repair', 'shadow', { kind: 'attached-shadow', of: { part: 'nope' } }), contexts.repair, false)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(reply('repair', 'pts', { ...NEW_QUERIES['sam-points'], within: { pick: 9 } }), contexts.repair, false)).toBe(false);
  });

  it('offers the new kinds in the repair and diff schemas but not the plan schema, all under the 65 KiB wire cap', () => {
    const kinds = (mode: 'plan' | 'repair' | 'diff', compact: boolean) => {
      const text = JSON.stringify(generalImageLayerProgramSchema(contexts[mode], false, compact));
      expect(text.length).toBeLessThan(65_536);
      return Object.keys(NEW_QUERIES).filter(kind => text.includes(`"enum":["${kind}"]`));
    };
    for (const compact of [true, false]) {
      expect(kinds('plan', compact)).toEqual([]);
      expect(kinds('repair', compact)).toEqual(Object.keys(NEW_QUERIES));
      expect(kinds('diff', compact)).toEqual(Object.keys(NEW_QUERIES));
    }
    const plan = JSON.stringify(generalImageLayerProgramSchema(contexts.plan, false, true));
    expect(plan).toContain('"px":{"type":"integer","minimum":-64,"maximum":64}');
  });
});
