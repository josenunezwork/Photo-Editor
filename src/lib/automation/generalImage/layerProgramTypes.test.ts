import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLayer } from './layerProgramContract';
import type {
  Attempt,
  Check,
  CropPair,
  DeriveChecksFn,
  Doubt,
  ForgedCase,
  ForgeFn,
  Layer,
  LayerProgram,
  MatteExpr,
  NextRepairFn,
  PartQuery,
  PartRef,
  Primitive,
  RankCropsFn,
  ReframeSpec,
  RenderProgramFn,
  ResolveMatteFn,
  ReviewDraftFn,
  RunSourceFn,
  Source,
  Verdict,
} from './layerProgramTypes';

describe('layerProgramTypes contract', () => {
  it('stays strictly types-only with zero runtime exports', () => {
    const filePath = fileURLToPath(new URL('./layerProgramTypes.ts', import.meta.url));
    const source = readFileSync(filePath, 'utf8');
    // No runtime values, functions, classes, or enums may be emitted into the bundle.
    expect(source).not.toMatch(/^\s*export\s+(?:const|let|var|function|class|enum|default)\b/m);
    expect(source).not.toMatch(/^\s*import\s+(?!type\b)/m);
  });

  it('represents the §3 LayerProgram, MatteExpr, Source, Doubt, and Verdict contracts', () => {
    const pickRef: PartRef = { pick: 1 };
    const partRef: PartRef = { part: 'badge_1' };
    const query: PartQuery = {
      kind: 'find',
      noun: 'price sticker',
      count: 'one',
      within: pickRef,
      near: { left: 1000, top: 2000, right: 3000, bottom: 4000 },
    };
    const expr: MatteExpr = {
      minus: [
        { union: [partRef, { ring: partRef, px: 4 }] },
        { intersect: [{ holesOf: pickRef }, { not: { part: 'backdrop' } }] },
      ],
    };
    const fillSource: Source = { fill: 'match-ring' };
    const opSource: Source = { op: 'recolor-surface', params: { red: 20, green: 40, blue: 90 } };
    const inpaintSource: Source = { inpaint: 'donor' };
    const assetSource: Source = { asset: 'logo-ref', fit: 'corner-inset' };
    const genSource: Source = { generative: { prompt: 'realistic dim interior behind glass', refs: ['ref-1'] } };

    const adjustLayer: Layer = {
      id: 'layer-1',
      kind: 'adjust',
      where: pickRef,
      protect: { part: 'cast_shadow' },
      node: { type: 'exposure', params: { exposure: 0.5 }, opacity: 1 },
    };
    const patchLayer: Layer = {
      id: 'layer-2',
      kind: 'patch',
      where: expr,
      protect: { part: 'hardware' },
      over: 'layer-1',
      source: inpaintSource,
      detail: 'preserve-hf',
    };
    const reframe: ReframeSpec = {
      kind: 'frame',
      width: 1000,
      height: 1000,
      square: true,
      margin: 0.08,
      marginPixels: null,
      subject: pickRef,
      padding: [255, 255, 255],
    };
    const attempt: Attempt = {
      attemptId: 'att-1',
      layerId: 'layer-2',
      rung: 'donor-inpaint',
      sourceKind: 'inpaint:donor',
      outcome: 'applied',
      costMicros: 0,
    };
    const program: LayerProgram = {
      programId: 'prog-1',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'int-1', say: 'Remove the price sticker cleanly.', layerId: 'layer-2' }],
      queries: [{ id: 'badge_1', query }],
      pre: [adjustLayer, patchLayer],
      reframe,
      post: [],
      attempts: [attempt],
    };

    const primitives: readonly Primitive[] = [
      'edit-effect',
      'seam',
      'protected-detail',
      'surface',
      'composition',
      'intent',
    ];
    const doubt: Doubt = {
      layerId: 'layer-2',
      primitive: 'seam',
      about: 'where',
      box: { left: 1200, top: 2100, right: 2800, bottom: 3900 },
      from: 'review',
      gating: true,
      note: 'Faint halo on right seam.',
    };
    const verdict: Verdict = { state: 'look', doubts: [doubt] };

    // Verify all 8 §3 function-type contracts are assignable without casts.
    const checkContracts: {
      resolveMatte?: ResolveMatteFn;
      runSource?: RunSourceFn;
      render?: RenderProgramFn;
      deriveChecks?: DeriveChecksFn;
      rankCrops?: RankCropsFn;
      review?: ReviewDraftFn;
      nextRepair?: NextRepairFn;
      forge?: ForgeFn;
    } = {};

    expect(program.pre).toHaveLength(2);
    expect([fillSource, opSource, inpaintSource, assetSource, genSource]).toHaveLength(5);
    expect(primitives).toHaveLength(6);
    expect(verdict.state).toBe('look');
    expect(checkContracts).toEqual({});
    // Keep unused type imports exercised at compile time.
    const _unusedTypes: [Check | null, CropPair | null, ForgedCase | null] = [null, null, null];
    expect(_unusedTypes).toHaveLength(3);
  });
});

it('admits explicit blend operators and rejects a caller-supplied repair receipt', () => {
  const patch = { id: 'patch', kind: 'patch', source: { fill: 'match-ring' },
    where: { pick: 1 }, detail: 'none', blend: { poissonSeam: true } };
  expect(parseLayer(patch)?.kind === 'patch' && parseLayer(patch)).toMatchObject({ blend: { poissonSeam: true } });
  expect(parseLayer({ ...patch, blend: { poissonSeam: true, unscoped: true } })).toBeNull();
  expect(parseLayer({ ...patch, repairReceipt: { repairedPixels: 1 } })).toBeNull();
});
