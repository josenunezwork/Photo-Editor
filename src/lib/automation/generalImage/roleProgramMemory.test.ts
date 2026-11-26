import { describe, expect, it } from 'vitest';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import type { LayerProgramWireScene } from './layerProgramContract';
import type { GeneralImageMethodVersion } from './methodTypes';
import { generalizeLayerProgramToRoleProgram } from './roleProgram';
import {
  createLocalStorageProgramMemoryStore,
  createProgramMemoryStore,
  extractGoalShapeFromRequest,
  extractSceneSignature,
  parseProgramMemorySnapshot,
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

  it('generalizes kept programs to symbolic roles without photo digests and retrieves exact (0-token) and near (diff) matches on different photos', async () => {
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

    // Photo 2: completely different photo sha256 and different atlas part naming ('subject' + 'corner-marks'), same scene/goal shape -> exact 0-token match!
    const photo2Scene = makeProductScene({
      native: { width: 2400, height: 1800 },
      subject: { x: 10, y: 10, width: 200, height: 200 },
    });
    const photo2Sig = extractSceneSignature(photo2Scene);
    const photo2Atlas = makeProductAtlas({ partIdStyle: 'catalogue' });
    const exactRetrieval = store.retrieve({
      goal: 'Remove corner badge, make background pure white, frame to 1200x1200 square',
      sceneSignature: photo2Sig,
      atlas: photo2Atlas,
      tier: 'paired-worker',
      sourceSha256: '2'.repeat(64),
    });
    expect(exactRetrieval.exactMatch).not.toBeNull();
    expect(exactRetrieval.exactMatch?.entry.entryId).toBe(admitted.entry.entryId);
    expect(exactRetrieval.exactMatch?.compiled.tokensUsed).toBe(0);
    expect(exactRetrieval.exactMatch?.compiled.program.sourceSha256).toBe('2'.repeat(64));
    expect(exactRetrieval.exactMatch?.compiled.program.pre).toHaveLength(2);
    expect(exactRetrieval.exactMatch?.compiled.program.reframe?.kind).toBe('frame');

    // Photo 3: different target size (800x800 instead of 1200x1200) -> NOT exact, returned as a near match for Plan diff!
    const nearRetrieval = store.retrieve({
      goal: 'Remove corner badge, replace backdrop with pure white, and frame to 800x800 square.',
      sceneSignature: photo2Sig,
      atlas: photo2Atlas,
      tier: 'paired-worker',
      sourceSha256: '3'.repeat(64),
    });
    expect(nearRetrieval.exactMatch).toBeNull();
    expect(nearRetrieval.nearMatches).toHaveLength(1);
    expect(nearRetrieval.nearMatches[0]?.matchKind).toBe('near');
    expect(nearRetrieval.nearMatches[0]?.entry.entryId).toBe(admitted.entry.entryId);
  });

  it('drops exact reuse for a changed adjustment amount or a mismatched square frame', async () => {
    const store = createProgramMemoryStore();
    const scene = makeProductScene();
    const program = makeKeptCleanupAndFrameProgram();
    const evidence = { scene, keptByPerson: true, measuredChecksPassed: true, outsideMatteMaxDelta: 0 };
    const toneGoal = 'Brighten the product by 0.25 EV.';
    const tone = await store.admitKeptProgram({
      ...evidence,
      goal: toneGoal,
      program: {
        ...program,
        intent: [{ id: 'tone-intent', layerId: 'tone', say: toneGoal }],
        pre: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.25 } } }],
        reframe: null,
      },
    });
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
    expect(parseProgramMemorySnapshot({ schema: 'program-memory-v1', entries: [{ bad: true }] })).toBeNull();

    // Goal shape parsing extracts frame dimensions, colours, and tone direction cleanly.
    const shape = extractGoalShapeFromRequest('Warm up the locker, make backdrop #f5f5f5, frame 1600x1200');
    expect(shape.toneDirection).toBe('warm');
    expect(shape.targetRgb).toEqual([245, 245, 245]);
    expect(shape.frameSize).toEqual({ width: 1600, height: 1200, square: false });
  });
});
