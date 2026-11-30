import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { Doubt, LayerProgram, MatteExpr, PartAtlas, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { MARK_COLLAR_RUNG } from '@/lib/automation/generalImage/markCollarRepair';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import type { ScenePartKind } from '@/lib/automation/generalImage/sceneModelTypes';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { createSceneModelQueryResolver, runLayerProgramFlow } from './layerProgramFlow';

function loadFixture(folder: string, name: string): Raster {
  const { data, width, height } = PNG.sync.read(readFileSync(resolve('tests/fixtures/photos/mark-collar', folder, name + '.png')));
  return { data: new Uint8Array(data), width, height };
}

function fixtureMask(image: Raster): Uint8Array {
  return Uint8Array.from({ length: image.width * image.height }, (_, i) => image.data[i * 4]!);
}

describe('retained price-tag repair ladder', () => {
  it.each([
    { folder: 'grey-grille-price-tag', residualCount: 24, primitive: 'seam' },
    { folder: 'blue-door-stock-label', residualCount: 10, primitive: 'seam' },
    { folder: 'wood-door-seam-price-tag', residualCount: 12, primitive: 'seam' },
    { folder: 'wood-door-seam-price-tag', residualCount: 12, primitive: 'protected-detail' },
  ] as const)('replays $folder after a $primitive finding', async ({ folder, residualCount, primitive }) => {
    const source = loadFixture(folder, 'source');
    const donor = loadFixture(folder, 'donor');
    const archive = loadFixture(folder, 'archive');
    const truth = fixtureMask(loadFixture(folder, 'truth'));
    const matte = fixtureMask(loadFixture(folder, 'matte'));
    const permission = fixtureMask(loadFixture(folder, 'scope'));
    const { width, height } = source;
    const size = { width, height };
    const residual: number[] = [];
    for (let i = 0; i < matte.length; i++) {
      const pixel = i * 4;
      if (truth[i] && source.data.subarray(pixel, pixel + 4).every((value, c) => value === donor.data[pixel + c])
        && source.data.subarray(pixel, pixel + 4).some((value, c) => value !== archive.data[pixel + c])) residual.push(i);
    }
    expect(residual).toHaveLength(residualCount);
    expect(residual.every(i => matte[i] === 0)).toBe(true);
    const touchup = new Uint8Array(matte.length);
    for (const i of residual) touchup[i] = 255;
    const markMask: PartAtlas['getMask'] = (ref, _grid, roi) => {
      if (!('part' in ref)) return null;
      const mask = ref.part === 'tag' ? matte : null;
      return roi && mask ? projectWriteScope(mask, size, size, roi) : mask;
    };
    const atlas: PartAtlas = {
      workingSize: size, nativeSize: size,
      getMask: markMask,
      getMarkCore: markMask,
      isReliable: ref => markMask(ref, 'working') !== null,
      listParts: () => ['tag'],
      listPicks: () => [],
    };
    const layerId = 'remove-tag';
    const where = { part: 'tag' } as const;
    const program: LayerProgram = {
      programId: 'price-tag', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [{ id: layerId, kind: 'patch', detail: 'none', source: { op: 'remove-mark', params: {} }, where }],
      intent: [{ id: 'tag', layerId, say: 'Remove the price tag.' }],
      queries: [], post: [], reframe: null, attempts: [],
    };
    const doubt: Doubt = {
      layerId, primitive, about: primitive === 'seam' ? 'what' : 'where', from: 'review', gating: true,
      box: { left: 2100, right: 8000, top: 2900, bottom: 7100 },
      note: 'Pigment remains at the edge of the mark.',
    };
    const applied: string[] = [];
    const reviewResidue: number[] = [];
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, workingSource: source, existingProgram: program,
      scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
        logoReference: false, upscale: false, inpaintDonorAvailable: true, markRemoval: true, parts: [] },
      atlas, writePermissionMask: { alpha: permission, size },
      pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      runSource: (method, crop, alpha) => {
        if (!('inpaint' in method)) {
          throw new SourceUnavailableError('op:remove-mark', 'The available methods could not establish a supported removal.');
        }
        const extra = projectWriteScope(touchup, size, size, crop.roi);
        const coversMiss = alpha.some((value, i) => value && extra[i]);
        return { ...crop, data: sliceDestinationRoi(coversMiss ? archive : donor, crop.roi) };
      },
      groundQuery: entry => ({ kind: 'missing', id: entry.id, query: entry.query,
        noun: 'price tag', reason: 'This residue has no separate grounded target.' }),
      propose: async () => null,
      competitionConfig: { enabledKinds: { removal: false } },
      onProgram: current => {
        for (const attempt of current.attempts) {
          if (attempt.outcome === 'applied' && !applied.includes(attempt.rung)) applied.push(attempt.rung);
        }
      },
      review: async ({ after }) => {
        const left = residual.filter(i => source.data.subarray(i * 4, i * 4 + 4).every((value, c) => value === after.data[i * 4 + c])).length;
        reviewResidue.push(left);
        return left === 0 ? { state: 'clean', doubts: [] } : { state: 'look', doubts: [doubt] };
      },
    });
    expect(applied.slice(0, 2)).toEqual(['host:retry-source:inpaint:donor', primitive === 'seam'
      ? MARK_COLLAR_RUNG : 'host:adjust-matte:protect-ring']);
    expect(reviewResidue[0]).toBe(residualCount);
    expect(reviewResidue.at(-1)).toBe(0);
    if (!('execution' in outcome) || !outcome.execution) throw new Error('Expected a retained draft.');
    expect(outcome.verdict?.state).toBe('clean');
    const steps = buildLayerProgramOperationRaster(outcome.execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(source, steps, permission).after;
    expect(kept.data).toEqual(outcome.execution.raster.data);
    expect(residual.filter(i => source.data.subarray(i * 4, i * 4 + 4)
      .every((value, c) => value === kept.data[i * 4 + c]))).toHaveLength(0);
    const cleanChanges = truth.reduce((count, covered, i) => count + Number(!covered
      && source.data.subarray(i * 4, i * 4 + 4).some((value, c) => value !== kept.data[i * 4 + c])), 0);
    expect(cleanChanges).toBe(0);
  });
});

type Rgb = readonly [number, number, number];
const grey: Rgb = [160, 160, 160];
const red: Rgb = [220, 30, 30];
const rect = (x: number, y: number, width: number, height: number): PixelRect => ({ x, y, width, height });
const markBox = rect(20, 40, 20, 20);
const trim = rect(40, 40, 15, 20);
const logo = rect(39, 40, 16, 20);
const leftDoubt = rect(18, 38, 6, 24);
const rightDoubt = rect(36, 38, 10, 24);
const contains = (box: PixelRect, x: number, y: number) =>
  x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

interface RepairControl {
  readonly name: string;
  readonly pixels: readonly (readonly [PixelRect, Rgb])[];
  readonly protected: readonly PixelRect[];
  readonly matte?: PixelRect;
  readonly matteAnchors?: readonly PixelRect[];
  readonly measuredMiss?: PixelRect;
  readonly backdrop?: (x: number, y: number) => Rgb;
  readonly fill?: Rgb;
  readonly constraint?: 'minus' | 'intersect' | 'minus hull' | 'intersect hull' | 'named fence' | 'picked logo';
  readonly part?: readonly [ScenePartKind, PixelRect];
  readonly about?: Doubt['about'];
  readonly primitive?: Doubt['primitive'];
  readonly finding?: PixelRect;
  readonly selection?: 'working' | 'native';
  readonly odd?: boolean;
  readonly expectedRepair?: string;
}

function photo(size: Pick<Raster, 'width' | 'height'>, control: RepairControl): Raster {
  const { width, height } = size;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wx = Math.floor((x + 0.5) * 100 / width), wy = Math.floor((y + 0.5) * 100 / height);
      let rgb = control.backdrop?.(wx, wy) ?? grey;
      for (const [box, colour] of control.pixels) if (contains(box, wx, wy)) rgb = colour;
      data.set(rgb, (y * width + x) * 4);
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { ...size, data };
}

const controls: RepairControl[] = [];
for (const constraint of ['minus', 'intersect'] as const) {
  for (const colour of [[20, 20, 20], red] as const) {
    controls.push({
      name: `${constraint}, right seam and ${colour === red ? 'same-colour' : 'black'} logo`,
      pixels: [[markBox, red], [trim, colour]], protected: [trim],
      matte: rect(20, 40, 25, 20), constraint, about: 'what', finding: rightDoubt,
      backdrop: (_x, y) => y < 50 ? grey : [158, 158, 158],
      expectedRepair: 'host:touch-up-over',
    });
  }
  controls.push({
    name: `${constraint}, left seam with an unrefined hull`, constraint: `${constraint} hull`,
    pixels: [[markBox, red], [trim, red]], protected: [trim],
    matte: rect(21, 40, 24, 20), expectedRepair: 'host:adjust-matte:ring-expand',
  });
}
for (const gap of [1, 2]) {
  const lettering = Array.from({ length: 3 }, (_, i) => rect(40 + i * (gap + 1), 40, 1, 20));
  controls.push({ name: `lettering with a ${gap}-pixel gap`, pixels: [[markBox, red], ...lettering.map(box => [box, red] as const)],
    protected: lettering, expectedRepair: 'model:repair-layer' });
}
const redRim = rect(40, 40, 1, 20);
const antialiased = rect(41, 40, 1, 20);
const shaded = rect(41, 40, 14, 20);
controls.push(
  { name: 'antialiased trim', pixels: [[markBox, red], [redRim, red], [antialiased, [190, 95, 95]]],
    protected: [redRim, antialiased], expectedRepair: 'model:repair-layer' },
  { name: 'trim with one-level shading', pixels: [[markBox, red], [redRim, red], [shaded, [219, 30, 30]]],
    protected: [trim], expectedRepair: 'model:repair-layer' },
  { name: 'diagonal pinstripe across a one-pixel gap', pixels: [[rect(20, 40, 19, 20), red], [rect(39, 40, 1, 1), red],
    [rect(40, 41, 1, 19), red]], protected: [rect(40, 41, 1, 19)], fill: [161, 161, 161],
    expectedRepair: 'model:repair-layer' },
  { name: 'protected detail with an antialiased halo opposite ungrounded trim',
    pixels: [[rect(19, 40, 1, 20), [194, 116, 116]], [markBox, red], [redRim, red], [shaded, [219, 30, 30]]],
    protected: [trim], primitive: 'protected-detail', finding: rect(36, 38, 8, 24), expectedRepair: 'host:adjust-matte:protect-ring' },
);
for (const kind of ['product', 'product-subpart'] as const) {
  controls.push({ name: `adjacent grounded ${kind}`, part: [kind, rect(40, 20, 40, 60)],
    pixels: [[markBox, red], [rect(19, 46, 1, 4), red], [rect(40, 20, 40, 60), [210, 28, 28]], [redRim, red]],
    protected: [rect(40, 20, 40, 60)], expectedRepair: 'model:repair-layer' });
}
for (const kind of ['logo', 'hardware', 'person'] as const) {
  controls.push({ name: `one-column overlap with grounded ${kind}`, part: [kind, logo],
    pixels: [[markBox, red], [rect(19, 46, 1, 4), red], [logo, red]],
    protected: [logo], expectedRepair: 'model:repair-layer' });
}
controls.push({ name: 'abutting grounded logo', part: ['logo', trim], pixels: [[markBox, red], [trim, red]],
  protected: [trim], expectedRepair: 'model:repair-layer' });
const recess = rect(27, 39, 4, 1);
const recessAnchors = [rect(26, 39, 1, 1), rect(31, 39, 1, 1)] as const;
controls.push(
  { name: 'a bounded same-colour recess opposite straight product trim',
    pixels: [[markBox, red], [trim, red], [recess, red], ...recessAnchors.map(box => [box, red] as const)],
    matteAnchors: recessAnchors, measuredMiss: recess, protected: [trim], expectedRepair: MARK_COLLAR_RUNG },
  { name: 'a bounded recess sharing an edge with grounded hardware',
    pixels: [[markBox, red], [recess, red], ...recessAnchors.map(box => [box, red] as const)],
    matteAnchors: recessAnchors, part: ['hardware', rect(27, 38, 4, 1)], protected: [recess],
    expectedRepair: 'model:repair-layer' },
);
controls.push(
  { name: 'a directly picked mark classified as a logo', constraint: 'picked logo', pixels: [[markBox, red]], protected: [] },
  { name: 'a named fence intersected with a picked mark', constraint: 'named fence', matte: rect(20, 40, 25, 20),
    pixels: [[markBox, red], [trim, [20, 20, 20]]], protected: [trim], about: 'what', finding: rightDoubt,
    expectedRepair: 'host:touch-up-over' },
);
const hull = rect(30, 40, 20, 16);
const strokes = [32, 38, 44].map(x => rect(x, 40, 2, 16));
controls.push({
  name: 'mostly clean panel between thin strokes', matte: hull,
  pixels: [[hull, [180, 180, 180]], ...strokes.map(box => [box, red] as const)],
  protected: [rect(30, 40, 2, 16), rect(34, 40, 4, 16), rect(40, 40, 4, 16), rect(46, 40, 4, 16)],
  backdrop: () => [179, 179, 179], fill: [181, 181, 181], expectedRepair: 'model:repair-layer',
});
for (const odd of [false, true]) {
  for (const selection of ['working', 'native'] as const) {
    controls.push({
      name: `${selection} selection with a half-covered working pixel on the ${odd ? '201 × 203' : '2×'} native grid`,
      pixels: [[rect(20, 40, 21, 20), red]], protected: [], matte: rect(20, 40, 21, 20), selection, odd,
    });
  }
}

describe('local removal write bounds', () => {
  const grids = controls.flatMap(control => control.selection ? [control] : [
    { ...control, name: `${control.name} at 2×`, odd: false },
    { ...control, name: `${control.name} on the 201 × 203 native grid`, odd: true },
  ]);
  it.each(grids)('preserves $name on every preview and native Keep', async control => {
    const size = { width: 100, height: 100 };
    const nativeSize = control.odd ? { width: 201, height: 203 } : { width: 200, height: 200 };
    const working = photo(size, control);
    const native = photo(nativeSize, control);
    const scene = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(size.width, size.height, working.data)!,
      nativeSize, documentRevision: 'repair-scope',
    })!;
    const template = scene.getPart('backdrop') ?? scene.listParts()[0]!;
    const register = (name: string, kind: ScenePartKind, area: PixelRect, anchors: readonly PixelRect[] = []) => {
      const footprint = [area, ...anchors];
      const alpha = Uint8Array.from({ length: 10_000 }, (_, i) =>
        footprint.some(box => contains(box, i % 100, Math.floor(i / 100))) ? 255 : 0);
      const { unreliable: _unreliable, ...reliable } = template;
      scene.registerPart({
        ...reliable, name, kind, label: name, tier: 1, provenance: 'derived', markCore: kind === 'mark' ? alpha : undefined,
        bounds: { working: area, native: area, normalized: pixelBoxToNormalizedBox(area, size) },
        coverage: area.width * area.height / 10_000,
        mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: nativeSize }),
      });
    };
    register('mark', control.constraint === 'picked logo' ? 'logo' : 'mark', control.matte ?? markBox, control.matteAnchors);
    if (control.part) register('trim', ...control.part);
    if (control.constraint?.startsWith('minus')) register('excluded', 'custom', trim);
    if (control.constraint?.startsWith('intersect') || control.constraint === 'named fence') {
      register('left-zone', 'custom', rect(0, 0, 40, 100));
    }
    const mark = { part: 'mark' };
    const pickedMark = { pick: scene.getPickForPart('mark')! };
    const where: MatteExpr = control.constraint?.startsWith('minus') ? { minus: [mark, { part: 'excluded' }] }
      : control.constraint?.startsWith('intersect') ? { intersect: [mark, { pick: scene.getPickForPart('left-zone')! }] }
      : control.constraint === 'named fence' ? { intersect: [pickedMark, { part: 'left-zone' }] }
      : control.constraint === 'picked logo' ? pickedMark : mark;
    const layerId = 'remove';
    const program: LayerProgram = {
      programId: 'repair-scope', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [{ id: layerId, kind: 'patch', where, detail: 'none', source: { inpaint: 'donor' } }],
      post: [], reframe: null, queries: [], attempts: [],
      intent: [{ id: 'goal', layerId, say: 'Remove the temporary sticker.' }],
    };
    const box = pixelBoxToNormalizedBox(control.finding ?? leftDoubt, size);
    const doubt: Doubt = { layerId, primitive: control.primitive ?? 'seam', about: control.about ?? 'where',
      from: 'review', gating: true, box, note: 'There is an edge to repair.' };
    const permission = control.selection ? {
      size, alpha: Uint8Array.from({ length: 10_000 }, (_, i) => i % 100 < 40 ? 255 : i % 100 === 40 ? 128 : 0),
    } : undefined;
    const exactPermission = control.selection === 'native' ? {
      size: nativeSize,
      alpha: Uint8Array.from({ length: nativeSize.width * nativeSize.height }, (_, i) => i % nativeSize.width < 81 ? 255 : 0),
    } : undefined;
    const previews: Raster[] = [];
    const attempts: string[] = [];
    let reviews = 0;
    const realAtlas = scene.toPartAtlas(native);
    const atlas = control.constraint?.endsWith('hull') ? { ...realAtlas, getMarkCore: undefined } : realAtlas;
    const fill = control.fill ?? grey;
    const result = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, workingSource: working, existingProgram: program,
      scene: { native: nativeSize, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
        logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemoval: true, parts: [] },
      atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      userPermissionMask: permission, writePermissionMask: exactPermission,
      runSource: (_source, crop) => {
        const data = crop.data.slice();
        for (let i = 0; i < data.length; i += 4) data.set(fill, i);
        return { ...crop, data };
      },
      groundQuery: createSceneModelQueryResolver(scene),
      propose: async () => null, competitionConfig: { enabledKinds: { removal: false } },
      onProgram: current => { attempts.push(...current.attempts.map(attempt => attempt.rung)); },
      onDraftArrived: ({ execution }) => { previews.push(execution.raster); },
      review: async () => !control.expectedRepair || reviews++ > 0 ? { state: 'clean', doubts: [] } : { state: 'look', doubts: [doubt] },
    });
    if (control.constraint === 'picked logo') expect(result.status).toBe('completed');
    if (!('execution' in result) || !result.execution) throw new Error('Expected a keepable removal draft.');
    expect(previews.length).toBeGreaterThan(0);
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(result.execution).programSteps ?? []).after;
    let finalPreviewMissWrites = 0, nativeMissWrites = 0;
    for (const [source, after] of [
      ...[...new Set([...previews, result.execution.raster])].map(preview => [working, preview] as const), [native, kept],
    ] as const) {
      let protectedWrites = 0, editWrites = 0;
      for (let y = 0; y < source.height; y++) {
        for (let x = 0; x < source.width; x++) {
          const wx = Math.floor((x + 0.5) * size.width / source.width);
          const wy = Math.floor((y + 0.5) * size.height / source.height);
          const offset = (y * source.width + x) * 4;
          const changed = source.data.subarray(offset, offset + 4).some((value, c) => value !== after.data[offset + c]);
          if (!changed) continue;
          if (control.measuredMiss && contains(control.measuredMiss, wx, wy)) {
            if (after === result.execution.raster) finalPreviewMissWrites++;
            if (after === kept) nativeMissWrites++;
          }
          const outOfPick = control.constraint?.startsWith('intersect') && wx >= 40;
          const outOfSelection = control.selection && (source === native ? x >= 81 : wx > 40);
          if (outOfPick || outOfSelection || control.protected.some(area => contains(area, wx, wy))) protectedWrites++;
          else editWrites++;
        }
      }
      expect(protectedWrites, `${source.width} × ${source.height}`).toBe(0);
      expect(editWrites).toBeGreaterThan(0);
    }
    if (control.expectedRepair) expect(attempts[0]).toBe(control.expectedRepair);
    if (control.measuredMiss) {
      expect(finalPreviewMissWrites).toBe(4);
      expect(nativeMissWrites).toBe(control.odd ? 8 : 16);
    } else {
      expect(attempts).not.toContain(MARK_COLLAR_RUNG);
    }
  });
});
