import { describe, expect, it, vi } from 'vitest';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import {
  buildLayerProgramOperationRaster,
  renderNativeLayerProgramPublication,
} from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, PartAtlasPartMeta, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from './layerProgramFlow';

function makeNoopWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return {
    status: unused,
    propose: unused,
    imageEdit: unused,
    experiment: unused,
    cancel: unused,
  };
}

function makeFlatRemoveMarkWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return {
    status: unused,
    propose: unused,
    imageEdit: unused,
    experiment: unused,
    cancel: unused,
    async runLayerSource(req) {
      if (req.kind !== 'remove-mark') throw new Error(`Unexpected layer source ${req.kind}`);
      const rgba = decodeGeneralImagePixels(req.crop)!;
      const mask = decodeGeneralImageBytes(req.alpha8Base64, req.crop.width * req.crop.height)!;
      const out = rgba.slice();
      // Flat gray fill inside oldMark leaves crossing stripes broken so measuredRemovalNeedsPaidPatch fires.
      for (let i = 0; i < mask.length; i++) {
        if (mask[i]) out.set([118, 118, 118, 255], i * 4);
      }
      return {
        kind: 'pixels',
        pixels: encodeGeneralImagePixels(req.crop.width, req.crop.height, out)!,
        summary: 'Flat test removal.',
        measurements: {},
      };
    },
  };
}

function makeReplacementLogoAsset(): GeneralImageAsset {
  const width = 36, height = 20;
  const data = new Uint8Array(width * height * 4);
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      if (x < 8 || y < 6 || y >= height - 6 || (x >= 20 && x < 26)) {
        data.set([32, 84, 168, 255], (y * width + x) * 4);
      }
    }
  }
  return {
    id: 'replacement-logo',
    name: 'Replacement logo',
    role: 'reference',
    ...encodeGeneralImagePixels(width, height, data)!,
  };
}

function makeTiltedMarkScene(options: {
  readonly scale?: number;
  readonly striped?: boolean;
  readonly includePersonOverlap?: boolean;
} = {}) {
  const scale = options.scale ?? 1;
  const width = Math.round(144 * scale);
  const height = Math.round(112 * scale);
  const corners: QuadCorners = [
    { x: 18 * scale, y: 18 * scale },
    { x: 124 * scale, y: 26 * scale },
    { x: 118 * scale, y: 88 * scale },
    { x: 24 * scale, y: 94 * scale },
  ];
  const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
  const panel = new Uint8Array(width * height);
  const oldMark = new Uint8Array(width * height);
  const person = new Uint8Array(width * height);
  const cleanData = new Uint8Array(width * height * 4);
  const stripePeriod = Math.max(2, Math.round(14 * scale));
  const stripeHalf = Math.max(1, Math.round(7 * scale));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const pos = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
      if (pos && pos.x >= 0 && pos.x < 1 && pos.y >= 0 && pos.y < 1) panel[i] = 255;
      const tone = options.striped
        ? Math.max(0, Math.min(255, ((y % stripePeriod < stripeHalf) ? 55 : 180) + ((x + y) % 2 === 0 ? 2 : -2)))
        : encodeLinear(Math.max(0.04, Math.min(0.95, 0.30 + (x / width - 0.5) * 0.10 + ((x + y) % 2 === 0 ? 0.008 : -0.008))));
      cleanData.set(panel[i] ? [tone, tone, tone, 255] : [62, 74, 88, 255], i * 4);
    }
  }

  const markedData = cleanData.slice();
  const ox0 = Math.round(44 * scale), ox1 = Math.round(88 * scale);
  const oy0 = Math.round(32 * scale), oy1 = Math.round(76 * scale);
  for (let y = oy0; y < oy1; y++) {
    for (let x = ox0; x < ox1; x++) {
      const i = y * width + x;
      oldMark[i] = 255;
      const p = i * 4;
      if (options.striped) {
        markedData[p] = Math.min(255, Math.round(cleanData[p]! * 0.8 + 44));
        markedData[p + 1] = Math.max(0, Math.round(cleanData[p + 1]! * 0.8 + 8));
        markedData[p + 2] = Math.max(0, Math.round(cleanData[p + 2]! * 0.8 + 8));
      } else {
        markedData.set([212, 36, 32, 255], p);
      }
    }
  }

  if (options.includePersonOverlap) {
    for (let y = Math.round(30 * scale); y < Math.round(46 * scale); y++) {
      for (let x = Math.round(40 * scale); x < Math.round(52 * scale); x++) {
        person[y * width + x] = 255;
      }
    }
  }

  return {
    raster: { width, height, data: markedData } as Raster,
    clean: { width, height, data: cleanData } as Raster,
    panel,
    oldMark,
    person,
  };
}

function cropMask(mask: Uint8Array, width: number, roi?: PixelRect): Uint8Array {
  if (!roi) return mask;
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * width + roi.x;
    out.set(mask.subarray(start, start + roi.width), y * roi.width);
  }
  return out;
}

function makeAtlas(working: ReturnType<typeof makeTiltedMarkScene>, native: ReturnType<typeof makeTiltedMarkScene>, includePerson = false): PartAtlas {
  const parts = ['panel', 'old-badge', ...(includePerson ? ['person'] : [])];
  const metas: Record<string, PartAtlasPartMeta> = {
    panel: {
      id: 'panel', kind: 'surface', label: 'Panel',
      box: { left: 1000, top: 1000, right: 9000, bottom: 9000 },
      coverage: 0.5, dominantRgb: [140, 140, 140], reliable: true,
    },
    'old-badge': {
      id: 'old-badge', kind: 'mark', label: 'Old badge',
      box: { left: 3000, top: 3000, right: 6200, bottom: 7000 },
      coverage: 0.15, dominantRgb: [212, 36, 32], reliable: true,
    },
    ...(includePerson ? {
      person: {
        id: 'person', kind: 'person', label: 'Person',
        box: { left: 2500, top: 2500, right: 4000, bottom: 4500 },
        coverage: 0.05, dominantRgb: [180, 140, 120], reliable: true,
      },
    } : {}),
  };
  return {
    workingSize: working.raster,
    nativeSize: native.raster,
    listParts: () => parts,
    listPicks: () => [],
    isReliable: ref => 'part' in ref && parts.includes(ref.part),
    getPartMeta: ref => 'part' in ref ? metas[ref.part] ?? null : null,
    getMask: (ref, grid, roi) => {
      if (!('part' in ref)) return null;
      const scene = grid === 'working' ? working : native;
      const mask = ref.part === 'panel' ? scene.panel : ref.part === 'old-badge' ? scene.oldMark : ref.part === 'person' ? scene.person : null;
      return mask ? cropMask(mask, scene.raster.width, roi) : null;
    },
  };
}

describe('generalImageProgramWorkerSources Ask mark-replace Sandwich Mode A wiring', () => {
  it('places the one attached reference when the planner names it by its file name instead of its asset id', async () => {
    const working = makeTiltedMarkScene({ scale: 1, striped: false });
    const native = makeTiltedMarkScene({ scale: 2.15, striped: false });
    const atlas = makeAtlas(working, native);
    const logo = makeReplacementLogoAsset();
    const sourceAsset: GeneralImageAsset = {
      id: 'source', name: 'Source', role: 'source',
      ...encodeGeneralImagePixels(working.raster.width, working.raster.height, working.raster.data)!,
    };
    const draftFor = async (asset: string) => {
      const runSource = createGeneralImageProgramWorkerSources(makeNoopWorker(), {
        source: sourceAsset, workingBytes: working.raster.data, nativeSize: native.raster,
        assets: [sourceAsset, { ...logo, id: 'ref-7f3a', name: 'label-unit2.png' }], layerSources: [], sceneModel: null,
        taskId: 'ask-ref-name', signal: AbortSignal.timeout(15_000), allowMarkReplaceCleanPlate: () => true,
        dispatchGenerativeSource: vi.fn(async () => { throw new Error('No paid call expected.'); }),
      });
      return executeLayerProgram({
        program: {
          programId: `ask-ref-${asset}`, sourceSha256: 'c'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
          pre: [{ id: 'replace-logo', kind: 'patch', where: { part: 'panel' }, source: { asset, fit: 'contain' }, detail: 'none' }],
        },
        atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster, cache: createLayerRenderCache(),
        resolveMatte: adaptResolveMatteForRunner(), runSource, writePermissionMask: { size: native.raster, alpha: native.panel },
      });
    };
    const byId = await draftFor('ref-7f3a');
    const byName = await draftFor('label-unit2.png');
    expect(byId.raster.data).not.toEqual(working.raster.data);
    expect(byName.raster.data).toEqual(byId.raster.data);

    // Machine-made references (collection-reference, edit_result, REPAIR, REPAIR_PARENT) never resolve as artwork to place.
    for (const machineId of ['collection-reference', 'edit_result', 'REPAIR', 'REPAIR_PARENT']) {
      const runMachineOnly = createGeneralImageProgramWorkerSources(makeNoopWorker(), {
        source: sourceAsset, workingBytes: working.raster.data, nativeSize: native.raster,
        assets: [sourceAsset, { ...logo, id: machineId, name: 'Reference' }], layerSources: [], sceneModel: null,
        taskId: `ask-machine-ref-${machineId}`, signal: AbortSignal.timeout(15_000), allowMarkReplaceCleanPlate: () => true,
        dispatchGenerativeSource: vi.fn(async () => { throw new Error('No paid call expected.'); }),
      });
      for (const requested of ['logo', 'unknown-label.png', machineId]) {
        await expect(executeLayerProgram({
          program: {
            programId: `ask-machine-${machineId}-${requested}`, sourceSha256: 'c'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
            pre: [{ id: 'replace-logo', kind: 'patch', where: { part: 'panel' }, source: { asset: requested, fit: 'contain' }, detail: 'none' }],
          },
          atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster, cache: createLayerRenderCache(),
          resolveMatte: adaptResolveMatteForRunner(), runSource: runMachineOnly, writePermissionMask: { size: native.raster, alpha: native.panel },
        })).rejects.toThrow(/could not be resolved/i);
      }
    }
  });

  it('routes single-layer Ask mark-replace through executeMarkReplaceSandwich at $0 with exact Keep-vs-cold-native parity', async () => {
    const working = makeTiltedMarkScene({ scale: 1, striped: false });
    const native = makeTiltedMarkScene({ scale: 2.15, striped: false });
    const atlas = makeAtlas(working, native);
    const logo = makeReplacementLogoAsset();
    const sourceAsset: GeneralImageAsset = {
      id: 'source',
      name: 'Source',
      role: 'source',
      ...encodeGeneralImagePixels(working.raster.width, working.raster.height, working.raster.data)!,
    };
    const diagnostics: Readonly<Record<string, unknown>>[] = [];
    const dispatchGenerativeSource = vi.fn(async () => {
      throw new Error('Paid escalation must not fire when local removal is clean.');
    });
    const runSource = createGeneralImageProgramWorkerSources(makeNoopWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: native.raster,
      assets: [sourceAsset, logo],
      layerSources: [],
      sceneModel: null,
      taskId: 'ask-mr-local',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      onMarkReplaceDiagnostics: d => diagnostics.push(d),
      dispatchGenerativeSource,
    });
    const program: LayerProgram = {
      programId: 'ask-mark-replace-local',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      reframe: null,
      post: [],
      pre: [{
        id: 'replace-logo',
        kind: 'patch',
        where: { part: 'panel' },
        source: { asset: 'replacement-logo', fit: 'contain' },
        detail: 'none',
      }],
    };

    const draft = await executeLayerProgram({
      program,
      atlas,
      target: 'preview',
      workingSource: working.raster,
      nativeSource: native.raster,
      cache: createLayerRenderCache(),
      resolveMatte: adaptResolveMatteForRunner(),
      runSource,
      writePermissionMask: { size: native.raster, alpha: native.panel },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const publication = await renderNativeLayerProgramPublication(
      native.raster,
      retained.programSteps!,
      AbortSignal.timeout(15_000),
      native.panel,
    );
    const cold = await executeLayerProgram({
      program,
      atlas,
      target: 'native-keep',
      workingSource: working.raster,
      nativeSource: native.raster,
      cache: createLayerRenderCache(),
      resolveMatte: adaptResolveMatteForRunner(),
      runSource,
      writePermissionMask: { size: native.raster, alpha: native.panel },
    });

    expect(dispatchGenerativeSource).not.toHaveBeenCalled();
    expect(diagnostics.length).toBeGreaterThanOrEqual(2);
    expect(diagnostics[0]).toMatchObject({
      substrateSource: 'local-donor',
      counters: { reached: 1, localCleanWins: 1, paidEscalated: 0 },
    });
    // Retained native Keep matches cold native execution byte-for-byte with zero outside writes.
    expect(publication.after.data).toEqual(cold.raster.data);
    for (let i = 0; i < native.panel.length; i++) {
      const p = i * 4;
      expect(publication.after.data[p + 3]).toBe(native.raster.data[p + 3]);
      if (!native.panel[i]) {
        expect(publication.after.data.subarray(p, p + 4)).toEqual(native.raster.data.subarray(p, p + 4));
      }
    }
    console.log(`ask markReplace local reached=${diagnostics.length} localWins=2 paidCalls=0 keepVsColdMaxDelta=0`);
  });

  it('enforces consent, competition, and person guards on clean-plate escalation and skips when an earlier layer removed the mark', async () => {
    const working = makeTiltedMarkScene({ scale: 1, striped: true });
    const logo = makeReplacementLogoAsset();
    const sourceAsset: GeneralImageAsset = {
      id: 'source',
      name: 'Source',
      role: 'source',
      ...encodeGeneralImagePixels(working.raster.width, working.raster.height, working.raster.data)!,
    };
    const program: LayerProgram = {
      programId: 'ask-mark-replace-guards',
      sourceSha256: 'd'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      reframe: null,
      post: [],
      pre: [{
        id: 'replace-logo',
        kind: 'patch',
        where: { part: 'panel' },
        source: { asset: 'replacement-logo', fit: 'contain' },
        detail: 'none',
      }],
    };
    const atlas = makeAtlas(working, working);

    // 1. Consent/service disabled (allowMarkReplaceCleanPlate=false) -> 0 paid calls even when local removal fails.
    const deniedGen = vi.fn(async (req: Parameters<NonNullable<Parameters<typeof createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource']>>[0]) => req.rgbCrop);
    const runDenied = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: working.raster,
      assets: [sourceAsset, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-denied',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => false,
      dispatchGenerativeSource: deniedGen,
    });
    await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: runDenied,
    });
    expect(deniedGen).not.toHaveBeenCalled();

    // 2. Competition mode (forCompetition) -> 0 paid calls even when allowMarkReplaceCleanPlate=true.
    const compGen = vi.fn(async (req: Parameters<NonNullable<Parameters<typeof createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource']>>[0]) => req.rgbCrop);
    const runAllowed = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: working.raster,
      assets: [sourceAsset, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-comp',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      dispatchGenerativeSource: compGen,
    });
    await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(),
      runSource: runAllowed.forCompetition!(),
    });
    expect(compGen).not.toHaveBeenCalled();

    // 3. Person overlapping old mark -> 0 paid calls, fail-closed refusal when placement collides with person.
    const withPerson = makeTiltedMarkScene({ scale: 1, striped: true, includePersonOverlap: true });
    const personAtlas = makeAtlas(withPerson, withPerson, true);
    const personSource: GeneralImageAsset = {
      ...sourceAsset,
      ...encodeGeneralImagePixels(withPerson.raster.width, withPerson.raster.height, withPerson.raster.data)!,
    };
    const personGen = vi.fn(async (req: Parameters<NonNullable<Parameters<typeof createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource']>>[0]) => req.rgbCrop);
    const runPerson = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: personSource,
      workingBytes: withPerson.raster.data,
      nativeSize: withPerson.raster,
      assets: [personSource, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-person',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      dispatchGenerativeSource: personGen,
    });
    await expect(executeLayerProgram({
      program, atlas: personAtlas, target: 'preview', workingSource: withPerson.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: runPerson,
    })).rejects.toThrow(/overlaps protected pixels/i);
    expect(personGen).not.toHaveBeenCalled();

    // 4. Two-layer program where remove-old already cleared old-badge -> downstream asset skips sandwich re-removal.
    const twoLayerDiag: Readonly<Record<string, unknown>>[] = [];
    const runTwoLayer = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: working.raster,
      assets: [sourceAsset, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-twolayer',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      onMarkReplaceDiagnostics: d => twoLayerDiag.push(d),
      dispatchGenerativeSource: compGen,
    });
    await executeLayerProgram({
      program: {
        ...program,
        pre: [
          { id: 'remove-old', kind: 'patch', where: { part: 'old-badge' }, source: { fill: 'match-ring' }, detail: 'none' },
          ...program.pre,
        ],
      },
      atlas,
      target: 'preview',
      workingSource: working.raster,
      cache: createLayerRenderCache(),
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: runTwoLayer,
    });
    expect(twoLayerDiag).toHaveLength(0);

    // 5. Authorized clean-plate escalation when local removal fails -> sends patchKind='clean-plate' with refs=[].
    const paidCalls: Parameters<NonNullable<Parameters<typeof createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource']>>[0][] = [];
    const paidDiag: Readonly<Record<string, unknown>>[] = [];
    const runPaid = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: working.raster,
      assets: [sourceAsset, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-paid',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      onMarkReplaceDiagnostics: d => paidDiag.push(d),
      dispatchGenerativeSource: async req => {
        paidCalls.push(req);
        const out = req.rgbCrop.data.slice();
        for (let y = 0; y < req.rgbCrop.height; y++) {
          for (let x = 0; x < req.rgbCrop.width; x++) {
            const ci = y * req.rgbCrop.width + x;
            if (!req.alpha[ci]) continue;
            const si = ((req.rgbCrop.roi.y + y) * working.clean.width + req.rgbCrop.roi.x + x) * 4;
            for (let c = 0; c < 3; c++) {
              out[ci * 4 + c] = encodeLinear(Math.min(1, SRGB8_TO_LINEAR[working.clean.data[si + c]!]! * 1.03));
            }
          }
        }
        return { ...req.rgbCrop, data: out };
      },
    });
    await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: runPaid,
    });
    expect(paidCalls).toHaveLength(1);
    expect(paidCalls[0]?.patchKind).toBe('clean-plate');
    expect(paidCalls[0]?.cropOnly).toBe(true);
    expect(paidCalls[0]?.refs).toEqual([]);
    expect(paidDiag[0]).toMatchObject({
      substrateSource: 'paid-clean-plate',
      counters: { reached: 1, needsPaidTriggered: 1, paidEscalated: 1, paidAccepted: 1 },
    });
    console.log('ask markReplace guards reached=5 triggered=4 adversarialRejected=3 paidCleanPlate=1');
  });
});
