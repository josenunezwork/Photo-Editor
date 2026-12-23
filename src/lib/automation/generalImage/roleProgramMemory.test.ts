import { describe, expect, it } from 'vitest';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import type { LayerProgramWireScene } from './layerProgramContract';
import type { GeneralImageMethodVersion } from './methodTypes';
import { applyLayerReframe } from './layerProgramRunner';
import { generalizeLayerProgramToRoleProgram } from './roleProgram';
import { applyPointDisambiguation } from './layerProgramGrounding';
import {
  createLocalStorageProgramMemoryStore,
  createProgramMemoryStore,
  extractGoalShapeFromRequest,
  extractSceneSignature,
  mayRecallKeptEdit,
  parseProgramMemorySnapshot,
  programMemoryStorageKeyForProject,
  serializeProgramMemorySnapshot,
} from './roleProgramMemory';

function makeBoxMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      mask[y * width + x] = 255;
    }
  }
  return mask;
}

function makeProductScene(overrides: Partial<LayerProgramWireScene> = {}): LayerProgramWireScene {
  return {
    native: { width: 1000, height: 1000 },
    working: { width: 512, height: 512 },
    backdrop: 'plain',
    subject: { x: 80, y: 60, width: 340, height: 390 },
    tilt: null,
    corners: ['bottom-right'],
    logoReference: false,
    upscale: false,
    parts: [
      { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 1562, top: 1172, right: 8203, bottom: 8789 }, reliable: true },
      { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
      { pick: 3, id: 'corner-mark:bottom-right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8000, right: 9800, bottom: 9800 }, reliable: true },
    ],
    ...overrides,
  };
}

function makeProductAtlas(options?: {
  readonly includeCornerMark?: boolean;
  readonly includePerson?: boolean;
  readonly partIdStyle?: 'tier0' | 'catalogue';
}): PartAtlas {
  const w = 64;
  const h = 64;
  const style = options?.partIdStyle ?? 'tier0';
  const productKey = style === 'tier0' ? 'product' : 'subject';
  const cornerKey = style === 'tier0' ? 'corner-mark:bottom-right' : 'corner-marks';
  const masks = new Map<string, Uint8Array>([
    [productKey, makeBoxMask(w, h, 10, 8, 52, 56)],
    ['backdrop', makeBoxMask(w, h, 0, 0, 64, 64)],
    ['whole-photo', makeBoxMask(w, h, 0, 0, 64, 64)],
  ]);
  if (options?.includeCornerMark !== false) {
    masks.set(cornerKey, makeBoxMask(w, h, 48, 48, 62, 62));
  }
  if (options?.includePerson) {
    masks.set('person', makeBoxMask(w, h, 0, 0, 12, 24));
  }
  const partIds = [...masks.keys()];
  return {
    workingSize: { width: w, height: h },
    nativeSize: { width: w, height: h },
    getMask(ref) {
      const key = 'part' in ref ? ref.part : partIds[ref.pick - 1];
      return key ? (masks.get(key) ?? null) : null;
    },
    isReliable(ref) {
      const key = 'part' in ref ? ref.part : partIds[ref.pick - 1];
      return key ? masks.has(key) : false;
    },
    listPicks: () => partIds.map((_, i) => i + 1),
    listParts: () => partIds,
  };
}

function makeKeptCleanupAndFrameProgram(sourceSha256 = 'a'.repeat(64)): LayerProgram {
  return {
    programId: 'lp-photo-1',
    sourceSha256,
    intent: [
      { id: 'i-1', say: 'Remove the corner badge.', layerId: 'l-corner' },
      { id: 'i-2', say: 'Clean the backdrop to pure white.', layerId: 'l-bg' },
      { id: 'i-3', say: 'Frame to 1200x1200 square.', layerId: 'reframe' },
    ],
    queries: [],
    pre: [
      {
        id: 'l-corner',
        kind: 'patch',
        where: { pick: 3 },
        protect: { pick: 1 },
        source: { fill: 'match-ring' },
        detail: 'none',
      },
      {
        id: 'l-bg',
        kind: 'patch',
        where: { pick: 2 },
        protect: { pick: 1 },
        source: { fill: [255, 255, 255] },
        detail: 'none',
      },
    ],
    reframe: {
      kind: 'frame',
      width: 1200,
      height: 1200,
      square: true,
      margin: 0.08,
      marginPixels: null,
      subject: { pick: 1 },
      padding: [255, 255, 255],
    },
    post: [],
    attempts: [],
    steerEpoch: 2,
  };
}

async function makeV6CatalogueMethod(): Promise<GeneralImageMethodVersion> {
  const built = await handBuiltMethodVersion({
    name: 'Clean White 1000px Square',
    request: 'Remove corner badge, replace backdrop with pure white, frame to 1000x1000 square.',
    size: { width: 1000, height: 1000 },
    margin: 0.08,
    background: '#ffffff',
    shadow: 'keep',
    logos: { policy: 'remove' },
  });
  return { ...built, methodId: 'cat-white-1000' };
}

describe('roleProgramMemory', () => {
  it('retains a fractional frame margin when the planner supplies zero pixel margin', () => {
    const goal = 'Frame to 1200x1200 square with a 10% margin.';
    const program: LayerProgram = {
      ...makeKeptCleanupAndFrameProgram(),
      pre: [],
      intent: [{ id: 'frame', layerId: 'reframe', say: goal }],
      reframe: {
        kind: 'frame', width: 1200, height: 1200, square: true,
        margin: 0.1, marginPixels: 0, subject: { pick: 1 }, padding: 'auto',
      },
    };
    expect(generalizeLayerProgramToRoleProgram({ program, scene: makeProductScene(), goal })?.reframe)
      .toMatchObject({ margin: 0.1, marginPixels: null });
  });

  it('rebinds square framing with requested pixel padding to a 13 MP photo', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const goal = 'Square framing with 120 px padding';
    const program: LayerProgram = {
      ...makeKeptCleanupAndFrameProgram(),
      pre: [],
      intent: [{ id: 'frame', layerId: 'reframe', say: goal }],
      reframe: {
        kind: 'frame', width: 1200, height: 1200, square: true,
        margin: null, marginPixels: 120, subject: { pick: 1 }, padding: [220, 220, 220],
      },
    };
    expect(await store.admitKeptProgram({
      program, scene, goal, keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean',
      replayChecks: ['reframe:output-size', 'reframe:margins'],
    })).toMatchObject({ status: 'admitted' });
    const atlas = { ...makeProductAtlas(), nativeSize: { width: 3600, height: 3600 } };
    const reframe = store.retrieve({
      goal, atlas, sceneSignature: extractSceneSignature(scene), tier: 'browser-only', sourceSha256: 'b'.repeat(64),
    }).exactMatch?.compiled.program.reframe;
    expect(reframe).toMatchObject({
      width: 3600, height: 3600, marginPixels: 120, padding: 'auto',
    });
    if (reframe?.kind !== 'frame') throw new Error('Expected a reusable frame.');
    const { nativeSize } = atlas;
    const data = new Uint8Array(nativeSize.width * nativeSize.height * 4).fill(255);
    const roi = { x: 80, y: 100, width: 3360, height: 3360 };
    const subjectRow = new Uint8Array(roi.width * 4).fill(50);
    for (let i = 3; i < subjectRow.length; i += 4) subjectRow[i] = 255;
    for (let y = roi.y; y < roi.y + roi.height; y++) data.set(subjectRow, (y * nativeSize.width + roi.x) * 4);
    const { raster } = applyLayerReframe({ ...nativeSize, data }, reframe, {
      roi, alpha: new Uint8Array(roi.width * roi.height).fill(255), band: new Uint8Array(roi.width * roi.height), reliable: true,
    }, 'native-keep');
    expect(raster).toMatchObject(nativeSize);
    expect(raster.data[(120 * raster.width + 119) * 4]).toBe(255);
    expect(raster.data[(120 * raster.width + 120) * 4]).toBe(50);
    expect(raster.data[(3479 * raster.width + 3479) * 4]).toBe(50);
    expect(raster.data[(3479 * raster.width + 3480) * 4]).toBe(255);
  });

  it('does not learn a planner enlargement that differs from the requested factor', async () => {
    const store = createProgramMemoryStore();
    const goal = 'Enlarge this photo by 1.5x its original dimensions. Keep the original composition, lettering and hardware.';
    const program: LayerProgram = {
      ...makeKeptCleanupAndFrameProgram(), pre: [], post: [], intent: [], queries: [],
      reframe: { kind: 'upscale', scale: 1.25, width: 1250, height: 1250 },
    };
    const scene = { ...makeProductScene(), native: { width: 1000, height: 1000 } };
    expect(await store.admitKeptProgram({
      program, scene, goal, keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean',
      sharePreviews: false, replayChecks: ['reframe:output-size'],
    })).toMatchObject({ status: 'rejected' });
  });

  it('refuses an absolute upscale request that would shrink the next photo', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const goal = 'Upscale to 1500 × 1500';
    const program: LayerProgram = {
      ...makeKeptCleanupAndFrameProgram(), pre: [],
      intent: [{ id: 'upscale', layerId: 'reframe', say: goal }],
      reframe: { kind: 'upscale', scale: 1.5, width: 1500, height: 1500 },
    };
    expect(await store.admitKeptProgram({
      program, scene, goal, keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean',
      replayChecks: ['reframe:output-size'],
    })).toMatchObject({ status: 'admitted' });
    const atlas = { ...makeProductAtlas(), nativeSize: { width: 2000, height: 2000 } };
    expect(store.retrieve({
      goal, atlas, sceneSignature: extractSceneSignature(scene), tier: 'browser-only', sourceSha256: 'c'.repeat(64),
    }).exactMatch).toBeNull();
  });

  it('rebinds a checked kept recipe to a new photo and sends it to the planner when photo traits differ', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const goal = 'Upscale the photo by 1.5x.';
    const program: LayerProgram = {
      ...makeKeptCleanupAndFrameProgram(),
      pre: [],
      reframe: { kind: 'upscale', scale: 1.5, width: 1500, height: 1500 },
      intent: [{ id: 'upscale', layerId: 'reframe', say: goal }],
    };
    const input = {
      program, scene, goal, sharePreviews: false, verdictState: 'clean' as const, measuredChecksPassed: true,
      replayChecks: ['reframe:output-size'],
    };
    expect(await store.admitKeptProgram({ ...input, keptByPerson: false })).toMatchObject({ status: 'rejected' });
    expect(await store.admitKeptProgram({ ...input, keptByPerson: true })).toMatchObject({ status: 'admitted' });
    const snapshot = parseProgramMemorySnapshot(JSON.parse(serializeProgramMemorySnapshot(store.snapshot())))!;
    const reloaded = createProgramMemoryStore(snapshot);
    const options = {
      goal: 'Upscale photo by 1.5x',
      sceneSignature: extractSceneSignature(scene),
      atlas: { ...makeProductAtlas(), nativeSize: { width: 800, height: 800 } },
      tier: 'browser-only' as const,
      sourceSha256: '2'.repeat(64),
    };
    const exact = reloaded.retrieve(options).exactMatch;
    expect(exact?.entry.replayChecks).toEqual(['reframe:output-size']);
    expect(exact?.compiled.program).toMatchObject({
      sourceSha256: options.sourceSha256,
      reframe: { width: 1200, height: 1200 },
    });
    expect(JSON.stringify(snapshot)).not.toContain(program.sourceSha256);
    expect(reloaded.retrieve({
      ...options, atlas: { ...options.atlas, nativeSize: { width: 1200, height: 800 } },
    })).toMatchObject({ exactMatch: null, nearMatches: [{ referenceOnly: true, entry: { entryId: exact?.entry.entryId } }] });
    expect(reloaded.retrieve({
      ...options, atlas: { ...options.atlas, nativeSize: { width: 16_000, height: 16_000 } },
    })).toMatchObject({ exactMatch: null, nearMatches: [{ referenceOnly: true }] });
    expect(reloaded.retrieve({ ...options, goal: 'Upscale photo by 2x' }).exactMatch).toBeNull();
    expect(programMemoryStorageKeyForProject('shop a')).not.toBe(programMemoryStorageKeyForProject('shop_a'));
    expect(programMemoryStorageKeyForProject('shop ')).not.toBe(programMemoryStorageKeyForProject('shop'));
  });

  it('enforces fail-closed admission: requires Keep, passing measured checks, zero outside-matte delta, and non-generative symbolic roles', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const program = makeKeptCleanupAndFrameProgram();
    const goal = 'Remove corner badge, make backdrop pure white, and frame to 1200x1200 square.';

    // Unkept preview must be rejected.
    const unkept = await store.admitKeptProgram({
      program,
      scene,
      goal,
      keptByPerson: false,
      measuredChecksPassed: true,
    });
    expect(unkept.status).toBe('rejected');

    // Failed measured checks must be rejected.
    const failedChecks = await store.admitKeptProgram({
      program,
      scene,
      goal,
      keptByPerson: true,
      measuredChecksPassed: false,
    });
    expect(failedChecks.status).toBe('rejected');

    // Non-zero outside-matte delta must be rejected.
    const leaked = await store.admitKeptProgram({
      program,
      scene,
      goal,
      keptByPerson: true,
      measuredChecksPassed: true,
      outsideMatteMaxDelta: 2,
    });
    expect(leaked.status).toBe('rejected');

    // Failed person protection must be rejected.
    const personUnprotected = await store.admitKeptProgram({
      program,
      scene,
      goal,
      keptByPerson: true,
      measuredChecksPassed: true,
      personProtected: false,
    });
    expect(personUnprotected.status).toBe('rejected');

    // Generative programs must never enter auto-running program memory.
    const generativeProgram: LayerProgram = {
      ...program,
      pre: [{
        id: 'l-gen',
        kind: 'patch',
        where: { pick: 3 },
        source: { generative: { prompt: 'clean studio wall', refs: [] } },
        detail: 'none',
      }],
      reframe: null,
    };
    const genRes = await store.admitKeptProgram({
      program: generativeProgram,
      scene,
      goal,
      keptByPerson: true,
      measuredChecksPassed: true,
    });
    expect(genRes.status).toBe('rejected');

    // Single-photo pixel-coordinate mark-stroke queries cannot generalize across photos.
    const strokeProgram: LayerProgram = {
      ...program,
      queries: [{
        id: 'scratch-1',
        query: { kind: 'mark-stroke', near: { left: 2000, top: 2000, right: 2500, bottom: 2500 } },
      }],
      pre: [{
        id: 'l-scratch',
        kind: 'patch',
        where: { part: 'scratch-1' },
        source: { inpaint: 'donor' },
        detail: 'none',
      }],
      reframe: null,
    };
    expect(generalizeLayerProgramToRoleProgram({ program: strokeProgram, scene, goal: 'Remove the scratch' })).toBeNull();
    expect(store.list()).toHaveLength(0);
  });

  it('generalizes kept programs to symbolic roles without photo digests, requires 2 distinct photos before 0-token exact reuse, and retrieves near (diff) matches before qualification', async () => {
    const store = createProgramMemoryStore();
    const photo1Scene = makeProductScene();
    const photo1Program = makeKeptCleanupAndFrameProgram('1'.repeat(64));
    const goal1 = 'Remove the corner badge, replace backdrop with pure white, and frame to 1200x1200 square.';

    const admitted = await store.admitKeptProgram({
      program: photo1Program,
      scene: photo1Scene,
      goal: goal1,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      nowMs: 1_000,
    });
    expect(admitted).toMatchObject({ status: 'admitted' });
    if (admitted.status !== 'admitted') return;

    // Generalized RoleProgram must never retain sourceSha256 or concrete pick numbers.
    const serialized = JSON.stringify(admitted.entry.roleProgram);
    expect(serialized).not.toContain('1'.repeat(16));
    expect(serialized).not.toContain('"pick"');
    expect(admitted.entry.sceneSignature.partRoles).toContain('subject');
    expect(admitted.entry.sceneSignature.partRoles).toContain('corner-marks');

    // Photo 2 before qualification (only 1 distinct photo kept so far): NEVER zero-token exactMatch — only startingProgram (nearMatch).
    const photo2Scene = makeProductScene({
      native: { width: 2400, height: 1800 },
      subject: { x: 10, y: 10, width: 200, height: 200 },
    });
    const photo2Sig = extractSceneSignature(photo2Scene);
    const photo2Atlas = makeProductAtlas({ partIdStyle: 'catalogue' });
    const beforeQual = store.retrieve({
      goal: 'Remove corner badge, make background pure white, frame to 1200x1200 square',
      sceneSignature: photo2Sig,
      atlas: photo2Atlas,
      tier: 'paired-worker',
      sourceSha256: '2'.repeat(64),
    });
    expect(beforeQual.exactMatch).toBeNull();
    expect(beforeQual.nearMatches).toHaveLength(1);
    expect(beforeQual.nearMatches[0]?.entry.entryId).toBe(admitted.entry.entryId);

    // Keeping the SAME photo a second time still does NOT qualify for 0-token exact reuse.
    await store.admitKeptProgram({
      program: photo1Program,
      scene: photo1Scene,
      goal: goal1,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      nowMs: 1_200,
    });
    expect(store.retrieve({
      goal: 'Remove corner badge, make background pure white, frame to 1200x1200 square',
      sceneSignature: photo2Sig,
      atlas: photo2Atlas,
      tier: 'paired-worker',
      sourceSha256: '2'.repeat(64),
    }).exactMatch).toBeNull();

    // Keeping a 2nd DISTINCT photo qualifies the entry for zero-token exact reuse!
    const photo2Program = makeKeptCleanupAndFrameProgram('2'.repeat(64));
    const reinforced = await store.admitKeptProgram({
      program: photo2Program,
      scene: photo2Scene,
      goal: goal1,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      nowMs: 1_500,
    });
    expect(reinforced).toMatchObject({ status: 'reinforced' });

    const exactRetrieval = store.retrieve({
      goal: 'Remove corner badge, make background pure white, frame to 1200x1200 square',
      sceneSignature: photo2Sig,
      atlas: photo2Atlas,
      tier: 'paired-worker',
      sourceSha256: '3'.repeat(64),
    });
    expect(exactRetrieval.exactMatch).not.toBeNull();
    expect(exactRetrieval.exactMatch?.entry.entryId).toBe(admitted.entry.entryId);
    expect(exactRetrieval.exactMatch?.compiled.tokensUsed).toBe(0);
    expect(exactRetrieval.exactMatch?.compiled.program.sourceSha256).toBe('3'.repeat(64));
    expect(exactRetrieval.exactMatch?.compiled.program.pre).toHaveLength(2);
    expect(exactRetrieval.exactMatch?.compiled.program.reframe?.kind).toBe('frame');

    // Photo 4: different target size (800x800 instead of 1200x1200) -> NOT exact, returned as a near match for Plan diff!
    const nearRetrieval = store.retrieve({
      goal: 'Remove corner badge, replace backdrop with pure white, and frame to 800x800 square.',
      sceneSignature: photo2Sig,
      atlas: photo2Atlas,
      tier: 'paired-worker',
      sourceSha256: '4'.repeat(64),
    });
    expect(nearRetrieval.exactMatch).toBeNull();
    expect(nearRetrieval.nearMatches).toHaveLength(1);
    expect(nearRetrieval.nearMatches[0]?.matchKind).toBe('near');
    expect(nearRetrieval.nearMatches[0]?.entry.entryId).toBe(admitted.entry.entryId);
  });

  it('says a kept edit may be recalled whenever retrieval returns one on any scene, and not for unrelated words', async () => {
    const kept = [
      { goal: 'Remove the corner badge, replace backdrop with pure white, and frame to 1200x1200 square.', program: makeKeptCleanupAndFrameProgram(), replayChecks: undefined },
      { goal: 'Upscale the photo 2x', program: { ...makeKeptCleanupAndFrameProgram(), intent: [{ id: 'i-1', layerId: 'reframe', say: 'Upscale.' }], pre: [], queries: [], reframe: { kind: 'upscale', scale: 2, width: 2000, height: 2000 } } as unknown as LayerProgram, replayChecks: ['reframe:output-size'] },
    ];
    const store = createProgramMemoryStore();
    for (const { goal, program, replayChecks } of kept) await store.admitKeptProgram({
      program, scene: makeProductScene(), goal, keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean', sharePreviews: true, nowMs: 1_000, ...(replayChecks ? { replayChecks } : {}),
    });
    expect(store.list().length).toBeGreaterThan(0);
    const goals = [
      ...kept.map(entry => entry.goal), 'Remove corner badge, make background pure white, frame to 1200x1200 square', 'Remove the corner logo', 'Remove the caption and frame it square',
      'Replace the background with pure white', 'Make the background white and frame to 800x800 square', 'Remove the label, white background, square', 'Upscale the photo 2x.', 'upscale 4x',
      'Brighten the product', 'Make the sky look like evening', 'Frame to 1200x1200 square', 'Clean the corner badge and remove the text, square frame, pure white background',
    ];
    const roles = ['corner-marks', 'margin-text', 'subject', 'floor', 'backdrop'] as const;
    let recalled = 0, missed = 0;
    for (const goal of goals) for (const hasReference of [false, true]) {
      const may = mayRecallKeptEdit(store.list(), { goal, replayHere: true, hasReference });
      for (let bits = 0; bits < 1 << roles.length; bits += 1) for (const backdrop of ['plain', 'scene', 'transparent', 'uncertain'] as const) {
        const found = store.retrieve({
          goal, sceneSignature: { backdrop, subjectClass: 'isolated-product', partRoles: roles.filter((_, index) => bits & (1 << index)), hasReferenceAsset: hasReference },
          atlas: makeProductAtlas({ partIdStyle: 'catalogue' }), tier: 'paired-worker', sourceSha256: '2'.repeat(64),
        });
        if (!found.exactMatch && found.nearMatches.length === 0) continue;
        recalled += 1;
        if (!may) missed += 1;
      }
    }
    expect(recalled).toBeGreaterThan(50);
    expect(missed).toBe(0);
    for (const goal of ['Make the sky look like evening', 'Brighten the product', 'Remove the person on the left']) {
      expect(mayRecallKeptEdit(store.list(), { goal, replayHere: true, hasReference: false })).toBe(false);
    }
    expect(mayRecallKeptEdit([], { goal: kept[0]!.goal, replayHere: true, hasReference: false })).toBe(false);
    // A checked recipe counts only where the engine may use one.
    const checked = store.list().map(entry => ({ ...entry, replayChecks: ['reframe:output-size'] }));
    expect(mayRecallKeptEdit(checked, { goal: kept[0]!.goal, replayHere: false, hasReference: false })).toBe(false);
    expect(mayRecallKeptEdit(checked, { goal: kept[0]!.goal, replayHere: true, hasReference: false })).toBe(true);
  });

  it('drops exact reuse for a changed adjustment amount or a mismatched square frame', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const program = makeKeptCleanupAndFrameProgram('a'.repeat(64));
    const evidence = { scene, keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean' as const, sharePreviews: true, outsideMatteMaxDelta: 0 };
    const toneGoal = 'Brighten the product by 0.25 EV.';
    const toneProgram = (sha: string): LayerProgram => ({
      ...program,
      sourceSha256: sha,
      intent: [{ id: 'tone-intent', layerId: 'tone', say: toneGoal }],
      pre: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.25 } } }],
      reframe: null,
    });
    const tone = await store.admitKeptProgram({ ...evidence, goal: toneGoal, program: toneProgram('a'.repeat(64)) });
    await store.admitKeptProgram({ ...evidence, goal: toneGoal, program: toneProgram('b'.repeat(64)) });
    const inputs = {
      sceneSignature: extractSceneSignature(scene),
      atlas: makeProductAtlas(),
      tier: 'paired-worker' as const,
      sourceSha256: '7'.repeat(64),
    };
    expect(tone.status).toBe('admitted');
    expect(store.retrieve({ ...inputs, goal: toneGoal }).exactMatch).not.toBeNull();
    expect(store.retrieve({ ...inputs, goal: 'Brighten the product by 2 EV.' }).exactMatch).toBeNull();

    if (program.reframe?.kind !== 'frame') throw new Error('The fixture requires a frame.');
    const requestedSquare = 'Frame the product as a square.';
    const rectangle = await store.admitKeptProgram({
      ...evidence,
      goal: requestedSquare,
      program: {
        ...program, pre: [], intent: [],
        reframe: { ...program.reframe, width: 1400, square: false },
      },
    });
    expect(rectangle.status).toBe('admitted');
    expect(store.retrieve({ ...inputs, goal: requestedSquare }).exactMatch).toBeNull();
  });

  it.each([
    {
      first: 'Brighten the product, and the background, by +0.3 EV.',
      next: 'Brighten the product background by +0.3 EV.',
      native: { width: 1001, height: 1000 },
    },
    {
      first: 'Brighten the product by +0.3 EV',
      next: 'Brighten the product by +0.3 EV',
      native: { width: 3000, height: 1000 },
    },
  ])('requires the same intent and aspect to replay $first on $native', async ({ first, next, native }) => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene({ native: { width: 1001, height: 1000 } });
    const program: LayerProgram = {
      ...makeKeptCleanupAndFrameProgram(), intent: [], reframe: null,
      pre: [{ id: 'tone', kind: 'adjust', where: { part: 'product' }, node: { type: 'exposure', params: { exposure: 0.3 } } }],
    };
    expect(await store.admitKeptProgram({
      program, scene, goal: first, keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean',
      replayChecks: ['pre-0:outside-matte-exact', 'pre-0:effect-present'],
    })).toMatchObject({ status: 'admitted' });
    const reloaded = createProgramMemoryStore(parseProgramMemorySnapshot(JSON.parse(serializeProgramMemorySnapshot(store.snapshot())))!);
    const request = {
      goal: first, sceneSignature: extractSceneSignature(scene),
      atlas: { ...makeProductAtlas(), nativeSize: scene.native },
      tier: 'paired-worker' as const, sourceSha256: '7'.repeat(64),
    };
    expect(reloaded.retrieve(request).exactMatch).not.toBeNull();
    expect(reloaded.retrieve({ ...request, goal: next, atlas: { ...request.atlas, nativeSize: native } }).exactMatch).toBeNull();
    const entry = reloaded.list()[0]!;
    reloaded.recordFailure(entry.entryId, 'Rejected saved edit.');
    expect(reloaded.retrieve(request)).toMatchObject({ exactMatch: null, nearMatches: [{ referenceOnly: true }] });
  });

  it.each(['selected pick', 'scoped seed'])('refuses single-photo locker grounding by %s', method => {
    const scene = makeProductScene({
      parts: [
        { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
        { pick: 2, id: 'locker:right', kind: 'product', label: 'Right locker', box: { left: 6000, top: 1000, right: 8000, bottom: 9000 }, reliable: true },
      ],
    });
    const goal = 'Brighten the product by +0.3 EV';
    const program: LayerProgram = {
      ...makeKeptCleanupAndFrameProgram(), intent: [], reframe: null,
      queries: [{ id: 'which-locker', query: { kind: 'find', noun: 'locker', count: 'one', within: { part: 'product' } } }],
      pre: [{ id: 'tone', kind: 'adjust', where: { part: 'which-locker' }, node: { type: 'exposure', params: { exposure: 0.3 } } }],
    };
    const chosen = method === 'selected pick'
      ? applyPointDisambiguation(program, 'which-locker', 2, null)
      : applyPointDisambiguation(program, 'which-locker', null, { left: 7100, top: 4500, right: 7400, bottom: 5000 });
    expect(generalizeLayerProgramToRoleProgram({ program: chosen, scene, goal })).toBeNull();
  });

  it('leaves whole-photo exposures on the existing path when learning or loading a saved edit', async () => {
    const store = createProgramMemoryStore();
    const goal = 'Brighten the photo by +0.3 EV';
    const scene = makeProductScene();
    const program: LayerProgram = {
      ...makeKeptCleanupAndFrameProgram(), intent: [], reframe: null,
      pre: [{ id: 'tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.3 } } }],
    };
    const replayChecks = ['pre-0:outside-matte-exact', 'pre-0:effect-present'];
    const evidence = { scene, goal, keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean' as const };
    expect(await store.admitKeptProgram({ ...evidence, program, sharePreviews: false, replayChecks })).toMatchObject({ status: 'rejected' });
    const ordinary = await store.admitKeptProgram({ ...evidence, program, sharePreviews: true, replayChecks });
    expect(ordinary.status).toBe('admitted');
    if (ordinary.status === 'rejected') throw new Error(ordinary.reason);
    expect(ordinary.entry.replayChecks).toBeUndefined();

    const old = { ...ordinary.entry, replayChecks, photoOrientation: 'square' };
    const reloaded = createProgramMemoryStore(parseProgramMemorySnapshot({ schema: 'program-memory-v1', entries: [old] })!);
    expect(reloaded.get(old.entryId)?.qualifiedPhotoHashes).toEqual(ordinary.entry.qualifiedPhotoHashes);
    expect(reloaded.get(old.entryId)?.replayChecks).toBeUndefined();
  });

  it('retires entries after repeated failures and restores them only on a fresh verified Keep', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const program = makeKeptCleanupAndFrameProgram();
    const goal = 'Remove corner badge, white background, 1200x1200 square.';
    const admitted = await store.admitKeptProgram({
      program,
      scene,
      goal,
      keptByPerson: true,
      measuredChecksPassed: true,
      nowMs: 2_000,
    });
    expect(admitted).toMatchObject({ status: 'admitted' });
    if (admitted.status !== 'admitted') return;

    const firstFail = store.recordFailure(admitted.entry.entryId, 'Halo exceeded threshold.', 2_100);
    expect(firstFail?.retired).toBe(false);
    expect(firstFail?.consecutiveFailures).toBe(1);

    const secondFail = store.recordFailure(admitted.entry.entryId, 'Halo exceeded threshold again.', 2_200);
    expect(secondFail?.retired).toBe(true);
    expect(secondFail?.consecutiveFailures).toBe(2);

    // Retired entries are excluded from retrieval.
    const retrieval = store.retrieve({
      goal,
      sceneSignature: extractSceneSignature(scene),
      atlas: makeProductAtlas(),
      tier: 'browser-only',
      sourceSha256: '4'.repeat(64),
    });
    expect(retrieval.exactMatch).toBeNull();
    expect(retrieval.nearMatches).toHaveLength(0);
    expect(store.list()).toHaveLength(0);
    expect(store.list({ includeRetired: true })).toHaveLength(1);
  });

  it('unifies qualified v6 catalogue methods into the same retrieval store and keeps v1-v5 legacy methods read-only', async () => {
    const store = createProgramMemoryStore();
    const v6 = await makeV6CatalogueMethod();

    // Unqualified v6 rejected.
    expect((await store.admitCatalogueMethod({ methodVersion: v6, qualified: false })).status).toBe('rejected');

    // Legacy v5 rejected read-only.
    const legacyV5 = {
      ...v6,
      definition: { ...v6.definition, schema: 'general-image-method-v5' },
    } as unknown as GeneralImageMethodVersion;
    expect((await store.admitCatalogueMethod({ methodVersion: legacyV5, qualified: true })).status).toBe('rejected');

    // Qualified v6 admitted and retrieved cleanly alongside kept programs.
    const admitted = await store.admitCatalogueMethod({ methodVersion: v6, qualified: true, nowMs: 3_000 });
    expect(admitted.status).toBe('admitted');
    const retrieval = store.retrieve({
      goal: 'Remove corner badge, replace backdrop with pure white, frame to 1000x1000 square.',
      sceneSignature: extractSceneSignature(makeProductScene()),
      atlas: makeProductAtlas(),
      tier: 'paired-worker',
      sourceSha256: '5'.repeat(64),
    });
    expect(retrieval.exactMatch).not.toBeNull();
    expect(retrieval.exactMatch?.entry.sourceKind).toBe('catalogue-method');
    expect(retrieval.exactMatch?.entry.methodId).toBe('cat-white-1000');
  });

  it('round-trips snapshots strictly through on-device localStorage and rejects tampered payloads', async () => {
    const backing = new Map<string, string>();
    const fakeStorage: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: key => backing.get(key) ?? null,
      setItem: (key, value) => { backing.set(key, value); },
    };
    const store1 = createLocalStorageProgramMemoryStore('test.memory.key', fakeStorage);
    await store1.admitKeptProgram({
      program: makeKeptCleanupAndFrameProgram(),
      scene: makeProductScene(),
      goal: 'Remove corner badge, white background, 1200x1200 square.',
      keptByPerson: true,
      measuredChecksPassed: true,
      nowMs: 4_000,
    });
    const raw = backing.get('test.memory.key');
    expect(raw).toBeTruthy();

    // Reload into a fresh store instance.
    const store2 = createLocalStorageProgramMemoryStore('test.memory.key', fakeStorage);
    expect(store2.list()).toHaveLength(1);
    expect(serializeProgramMemorySnapshot(store2.snapshot())).toBe(raw);

    // Tampered schema or invalid entry fails closed.
    expect(parseProgramMemorySnapshot({ schema: 'wrong', entries: [] })).toBeNull();
    expect(parseProgramMemorySnapshot({ schema: 'program-memory-v1', entries: {} })).toBeNull();
    expect(parseProgramMemorySnapshot({ schema: 'program-memory-v1', entries: [{ bad: true }] })?.entries).toEqual([]);

    // Goal shape parsing extracts frame dimensions, colours, and tone direction cleanly.
    const shape = extractGoalShapeFromRequest('Warm up the locker, make backdrop #f5f5f5, frame 1600x1200');
    expect(shape.toneDirection).toBe('warm');
    expect(shape.targetRgb).toEqual([245, 245, 245]);
    expect(shape.frameSize).toEqual({ width: 1600, height: 1200, square: false });
  });

  it('drops an unreadable or repeated entry on load and keeps the rest through the next save', async () => {
    const backing = new Map<string, string>();
    const fakeStorage: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: key => backing.get(key) ?? null,
      setItem: (key, value) => { backing.set(key, value); },
    };
    const goal = 'Remove corner badge, white background, 1200x1200 square.';
    const keep = { program: makeKeptCleanupAndFrameProgram(), scene: makeProductScene(), goal, keptByPerson: true, measuredChecksPassed: true };
    const seeded = createLocalStorageProgramMemoryStore('test.memory.key', fakeStorage);
    await seeded.admitKeptProgram({ ...keep, nowMs: 4_000 });
    const cleanRaw = backing.get('test.memory.key')!;
    const valid = JSON.parse(cleanRaw).entries[0] as Record<string, unknown>;
    const broken: Record<string, unknown> = { ...valid, entryId: 'broken-entry' };
    delete broken.roleProgram;

    // An existing snapshot still loads byte-identically and reports nothing dropped.
    const cleanDrops: number[] = [];
    expect(serializeProgramMemorySnapshot(parseProgramMemorySnapshot(JSON.parse(cleanRaw), n => cleanDrops.push(n))!)).toBe(cleanRaw);
    expect(cleanDrops).toEqual([]);

    // One hand-broken entry no longer empties the store; the caller hears the count.
    backing.set('test.memory.key', JSON.stringify({ schema: 'program-memory-v1', entries: [broken, valid] }));
    const drops: number[] = [];
    const reloaded = createLocalStorageProgramMemoryStore('test.memory.key', fakeStorage, n => drops.push(n));
    expect(reloaded.list().map(entry => entry.entryId)).toEqual([valid.entryId]);
    expect(drops).toEqual([1]);

    // The next save keeps the surviving recipe (reinforced, same creation time) rather than writing over it.
    await reloaded.admitKeptProgram({ ...keep, nowMs: 9_000 });
    const saved = JSON.parse(backing.get('test.memory.key')!).entries as Record<string, unknown>[];
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ entryId: valid.entryId, createdAt: 4_000, keepCount: 2 });

    // A repeated id keeps the first copy (stored text, so the two entries share no objects).
    const repeated = JSON.parse(JSON.stringify({ schema: 'program-memory-v1', entries: [valid, { ...valid, keepCount: 7 }] }));
    const dupDrops: number[] = [];
    const deduped = parseProgramMemorySnapshot(repeated, n => dupDrops.push(n));
    expect(deduped?.entries.map(entry => entry.keepCount)).toEqual([valid.keepCount]);
    expect(dupDrops).toEqual([1]);
    expect(parseProgramMemorySnapshot({ schema: 'program-memory-v1', entries: [repeated.entries[1]] })?.entries[0]?.keepCount).toBe(7);
  });

  it('rejects admission on look/partial/pending verdicts or !sharePreviews, and demotes on 1st failure', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const goal = 'Remove corner badge, replace backdrop with pure white, frame to 1200x1200 square.';
    const base = { program: makeKeptCleanupAndFrameProgram('1'.repeat(64)), scene, goal, keptByPerson: true, measuredChecksPassed: true };

    expect((await store.admitKeptProgram({ ...base, verdictState: 'look', sharePreviews: true })).status).toBe('rejected');
    expect((await store.admitKeptProgram({ ...base, verdictState: 'partial', sharePreviews: true })).status).toBe('rejected');
    expect((await store.admitKeptProgram({ ...base, verdictState: 'pending', sharePreviews: true })).status).toBe('rejected');
    expect((await store.admitKeptProgram({ ...base, verdictState: 'clean', sharePreviews: false })).status).toBe('rejected');
    expect(store.list()).toHaveLength(0);

    // Qualify on 2 distinct photos -> eligible for exactMatch.
    const first = await store.admitKeptProgram({ ...base, verdictState: 'clean', sharePreviews: true, nowMs: 100 });
    expect(first.status).toBe('admitted');
    if (first.status !== 'admitted') return;
    await store.admitKeptProgram({
      ...base,
      program: makeKeptCleanupAndFrameProgram('2'.repeat(64)),
      verdictState: 'clean',
      sharePreviews: true,
      nowMs: 200,
    });
    const retrievalOpts = {
      goal,
      sceneSignature: extractSceneSignature(scene),
      atlas: makeProductAtlas(),
      tier: 'paired-worker' as const,
      sourceSha256: '3'.repeat(64),
    };
    expect(store.retrieve(retrievalOpts).exactMatch).not.toBeNull();

    // 1st failure demotes out of 0-token exactMatch (down to startingProgram only); 2nd failure retires completely.
    store.recordFailure(first.entry.entryId, 'Visual review flagged seam doubt.', 300);
    const afterFirstFail = store.retrieve(retrievalOpts);
    expect(afterFirstFail.exactMatch).toBeNull();
    expect(afterFirstFail.nearMatches).toHaveLength(1);

    store.recordFailure(first.entry.entryId, 'Failed again on photo 3.', 400);
    const afterSecondFail = store.retrieve(retrievalOpts);
    expect(afterSecondFail.exactMatch).toBeNull();
    expect(afterSecondFail.nearMatches).toHaveLength(0);
  });

  it('normalizes qualitative exposure relative to luminance, keeps backdrop colours as scene roles, prevents single-pick union over-erasure, and raises near-match bar', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const toneGoal = 'Brighten the product.';
    const makeToneProg = (sha: string): LayerProgram => ({
      programId: `lp-tone-${sha.slice(0, 4)}`,
      sourceSha256: sha,
      steerEpoch: 0,
      queries: [],
      pre: [{ id: 'brighten', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 1.2 } } }],
      reframe: null,
      post: [],
      intent: [{ id: 'i-tone', layerId: 'brighten', say: 'Brighten the dark product cleanly.' }],
      attempts: [],
    });

    // Without measured luminance, refuses to freeze Photo 1's absolute +1.2 EV.
    const unmeasured = await store.admitKeptProgram({
      program: makeToneProg('1'.repeat(64)),
      scene,
      goal: toneGoal,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
    });
    expect(unmeasured.status).toBe('rejected');

    // With measured dark luminance (0.14 linear) on 2 distinct photos -> stores relative toneSync, NOT literal +1.2 EV.
    const ad1 = await store.admitKeptProgram({
      program: makeToneProg('1'.repeat(64)),
      scene,
      goal: toneGoal,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      partLuminanceByRole: { subject: 0.14 },
    });
    expect(ad1.status).toBe('admitted');
    if (ad1.status !== 'admitted') return;
    expect(ad1.entry.roleProgram.pre[0]?.kind === 'adjust' && ad1.entry.roleProgram.pre[0].node.params.exposure).toBe(0);
    expect(ad1.entry.roleProgram.pre[0]?.kind === 'adjust' && ad1.entry.roleProgram.pre[0].toneSync?.mode).toBe('reference');
    await store.admitKeptProgram({
      program: makeToneProg('2'.repeat(64)),
      scene,
      goal: toneGoal,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      partLuminanceByRole: { subject: 0.14 },
    });

    // Moderately dim Photo 3 (0.22 linear): adapts smoothly with a smaller EV than Photo 1's +1.2 EV.
    const dimMatch = store.retrieve({
      goal: toneGoal,
      sceneSignature: extractSceneSignature(scene),
      atlas: makeProductAtlas(),
      tier: 'paired-worker',
      sourceSha256: '3'.repeat(64),
      partLuminanceByRole: { subject: 0.22 },
    });
    expect(dimMatch.exactMatch).not.toBeNull();
    const compiledNode = dimMatch.exactMatch?.compiled.program.pre[0];
    expect(compiledNode?.kind).toBe('adjust');
    if (compiledNode?.kind === 'adjust') {
      const ev = compiledNode.node.params.exposure as number;
      expect(ev).toBeGreaterThan(0.1);
      expect(ev).toBeLessThan(0.8);
    }

    // Adversarial bright Photo 4 (0.65 linear): refuses blind replay so it falls back to Plan instead of clipping.
    const brightMatch = store.retrieve({
      goal: toneGoal,
      sceneSignature: extractSceneSignature(scene),
      atlas: makeProductAtlas(),
      tier: 'paired-worker',
      sourceSha256: '4'.repeat(64),
      partLuminanceByRole: { subject: 0.65 },
    });
    expect(brightMatch.exactMatch).toBeNull();

    // Unrelated plain-backdrop edit ("Remove the corner badge.") MUST NOT trigger a near-match diff on the tone entry.
    const unrelated = store.retrieve({
      goal: 'Remove the corner badge.',
      sceneSignature: extractSceneSignature(scene),
      atlas: makeProductAtlas(),
      tier: 'paired-worker',
      sourceSha256: '5'.repeat(64),
      partLuminanceByRole: { subject: 0.2 },
    });
    expect(unrelated.exactMatch).toBeNull();
    expect(unrelated.nearMatches).toHaveLength(0);

    // Adversarial backdrop colour: "Match the background to the studio sweep." generalizes to scene-role backdrop (never Photo 1 RGB).
    const sweepGoal = 'Match the background to the studio sweep.';
    const makeSweepProg = (sha: string): LayerProgram => ({
      programId: `lp-sweep-${sha.slice(0, 4)}`,
      sourceSha256: sha,
      steerEpoch: 0,
      queries: [],
      pre: [{ id: 'fill-bg', kind: 'patch', where: { pick: 2 }, protect: { pick: 1 }, source: { fill: [240, 228, 210] }, detail: 'none' }],
      reframe: null,
      post: [],
      intent: [{ id: 'i-bg', layerId: 'fill-bg', say: 'Even out the studio sweep backdrop.' }],
      attempts: [],
    });
    const sweepAd1 = await store.admitKeptProgram({
      program: makeSweepProg('a'.repeat(64)),
      scene,
      goal: sweepGoal,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      backdropRgb: [240, 228, 210],
    });
    expect(sweepAd1.status).toBe('admitted');
    if (sweepAd1.status !== 'admitted') return;
    expect(JSON.stringify(sweepAd1.entry.roleProgram)).not.toContain('240,228,210');
    await store.admitKeptProgram({
      program: makeSweepProg('b'.repeat(64)),
      scene,
      goal: sweepGoal,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
      backdropRgb: [240, 228, 210],
    });
    const coolSweep = store.retrieve({
      goal: sweepGoal,
      sceneSignature: extractSceneSignature(scene),
      atlas: makeProductAtlas(),
      tier: 'paired-worker',
      sourceSha256: 'c'.repeat(64),
      backdropRgb: [196, 206, 218],
    });
    expect(coolSweep.exactMatch).not.toBeNull();
    const bgLayer = coolSweep.exactMatch?.compiled.program.pre[0];
    expect(bgLayer?.kind === 'patch' && bgLayer.source).toEqual({ fill: [196, 206, 218] });

    // Adversarial two-caption photo: single picked caption on Photo 1 NEVER widens into a union of both captions on Photo 2.
    const oneCaptionScene = makeProductScene({
      corners: [],
      parts: [
        { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 1500, top: 1500, right: 8500, bottom: 8500 }, reliable: true },
        { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
        { pick: 3, id: 'margin-mark:0', kind: 'text', label: 'Bottom caption', box: { left: 1000, top: 9000, right: 4000, bottom: 9800 }, reliable: true },
      ],
    });
    const captionGoal = 'Remove the margin caption.';
    const makeCaptionProg = (sha: string): LayerProgram => ({
      programId: `lp-cap-${sha.slice(0, 4)}`,
      sourceSha256: sha,
      steerEpoch: 0,
      queries: [],
      pre: [{ id: 'del-cap', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      intent: [{ id: 'i-cap', layerId: 'del-cap', say: 'Remove the bottom margin caption.' }],
      attempts: [],
    });
    await store.admitKeptProgram({
      program: makeCaptionProg('d'.repeat(64)),
      scene: oneCaptionScene,
      goal: captionGoal,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
    });
    await store.admitKeptProgram({
      program: makeCaptionProg('e'.repeat(64)),
      scene: oneCaptionScene,
      goal: captionGoal,
      keptByPerson: true,
      measuredChecksPassed: true,
      verdictState: 'clean',
      sharePreviews: true,
    });
    // Photo 2 has TWO captions (`margin-mark:0` and `margin-mark:1`): must refuse silent union over-erasure!
    const twoCaptionMasks = new Map<string, Uint8Array>([
      ['product', makeBoxMask(64, 64, 12, 12, 52, 48)],
      ['backdrop', makeBoxMask(64, 64, 0, 0, 64, 64)],
      ['margin-mark:0', makeBoxMask(64, 64, 4, 54, 24, 62)],
      ['margin-mark:1', makeBoxMask(64, 64, 38, 54, 60, 62)],
      ['whole-photo', makeBoxMask(64, 64, 0, 0, 64, 64)],
    ]);
    const twoCaptionIds = [...twoCaptionMasks.keys()];
    const twoCaptionAtlas: PartAtlas = {
      workingSize: { width: 64, height: 64 },
      nativeSize: { width: 64, height: 64 },
      getMask: ref => ('part' in ref ? twoCaptionMasks.get(ref.part) ?? null : twoCaptionMasks.get(twoCaptionIds[ref.pick - 1] ?? '') ?? null),
      isReliable: ref => ('part' in ref ? twoCaptionMasks.has(ref.part) : twoCaptionMasks.has(twoCaptionIds[ref.pick - 1] ?? '')),
      listPicks: () => twoCaptionIds.map((_, i) => i + 1),
      listParts: () => twoCaptionIds,
    };
    const twoCaptionRetrieval = store.retrieve({
      goal: captionGoal,
      sceneSignature: extractSceneSignature(oneCaptionScene),
      atlas: twoCaptionAtlas,
      tier: 'paired-worker',
      sourceSha256: 'f'.repeat(64),
    });
    expect(twoCaptionRetrieval.exactMatch).toBeNull();
    expect(twoCaptionRetrieval.nearMatches).toHaveLength(0);
  });
});
