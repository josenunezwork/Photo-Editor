import { describe, expect, it } from 'vitest';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeLayerHash, computeMatteDigest, computeRasterDigest, createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { computeRing, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { measureOutsideMatteViolation } from '@/lib/automation/generalImage/measuredVerification';
import { runSource } from '@/lib/automation/generalImage/sources';
import { layerSourceVerificationMatte, renderLayerSource } from '@/lib/automation/generalImage/sources/layerSourceComposite';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { forgeMatteEdge } from './forgeMatteEdge';

describe('known-answer mixed photo edges in the LayerProgram compositor', () => {
  it.each(['tone', 'composite'] as const)('reduces %s error on the contour and inside a hole, with byte-exact Keep', async kind => {
    const width = 112, height = 90;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        data.set([60 + (x >> 2), 105 + (y >> 2), 150 + ((x + y) >> 3), 255], (y * width + x) * 4);
      }
    }
    const sample = forgeMatteEdge({ width, height, data }, 'tests/fixtures/photos/smb/contour.png', kind);
    const old = await sample.execute(true);
    const result = await sample.execute();
    if (kind === 'composite') {
      expect(result.raster.data).toEqual(old.raster.data);
    } else {
      expect(sample.imageBandError(result.raster)).toBeLessThan(sample.imageBandError(old.raster));
    }
    expect(sample.outside(result.raster)).toMatchObject({ violatedPixels: 0, maxDelta: 0 });
    const retained = buildLayerProgramOperationRaster(result);
    const published = renderLayerProgramPublication(sample.source, retained.programSteps!);
    expect(published.after.data).toEqual(result.raster.data);
  });
});

it('grows the repair hole past the mixed pixels and fences a hostile patch at publication', async () => {
  const width = 40, height = 30;
  const mask = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4);
  const bg = [44, 88, 122, 255];
  const subject = [223, 24, 39, 255];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const core = x >= 12 && x < 27 && y >= 8 && y < 22;
      mask[i] = core ? 255 : 0;
      data.set(core ? subject : x === 11 && y >= 8 && y < 22 ? [147, 70, 99, 255] : bg, i * 4);
    }
  }
  const source = { width, height, data };
  const roi = { x: 0, y: 0, width, height };
  const mixed = 15 * width + 11;
  const cleanTail = mixed - 1;
  const outside = mixed - 5;
  const repair = { inpaint: 'lama' } as const;
  const partAtlas: PartAtlas = {
    workingSize: source, nativeSize: source, getMask: () => mask, isReliable: () => true, listPicks: () => [], listParts: () => ['mark'],
  };
  const matte = { ...resolveMatte({ part: 'mark' }, undefined, partAtlas, 'working'), roi };
  let dispatches = 0;
  const result = await renderLayerSource(repair, { ...source, roi }, matte, undefined, (_op, crop, hole) => {
    const grown = dispatches++ === 0;
    expect(hole[mixed]).toBe(grown ? 255 : 0);
    expect(hole[cleanTail]).toBe(grown ? 255 : 0);
    const output = new Uint8Array(crop.data.length).fill(255);
    for (let i = 0; i < hole.length; i++) {
      if (hole[i]) output.set(bg, i * 4);
    }
    return { ...crop, data: output };
  }, source, 'none');
  expect([...result.raster.data.slice(mixed * 4, mixed * 4 + 4)].map((v, c) => Math.abs(v - bg[c]!))).toEqual([2, 1, 1, 0]);
  expect(result.raster.data.slice(outside * 4, outside * 4 + 4)).toEqual(data.slice(outside * 4, outside * 4 + 4));

  const verifiedMatte = layerSourceVerificationMatte(repair, matte);
  expect(measureOutsideMatteViolation(source, result.raster, [verifiedMatte]).violatedPixels).toBe(0);
  const leaked = result.raster.data.slice();
  leaked[outside * 4] = 0;
  expect(measureOutsideMatteViolation(source, { ...source, data: leaked }, [verifiedMatte]).violatedPixels).toBe(1);

  const repainted = await renderLayerSource({ fill: 'match-ring' }, { ...source, roi }, matte, undefined, runSource, source, 'none');
  expect(Math.max(...repainted.raster.data.slice(mixed * 4, mixed * 4 + 4).map((v, c) => Math.abs(v - bg[c]!)))).toBeLessThanOrEqual(2);

  const protectedMatte = { ...matte, edge: 'bounded' as const };
  const bounded = await renderLayerSource(repair, { ...source, roi }, protectedMatte, undefined, (_op, crop, hole) => {
    expect(hole[mixed]).toBe(0);
    return { ...crop, data: new Uint8Array(crop.data.length).fill(255) };
  }, source, 'none');
  expect(bounded.raster.data.slice(mixed * 4, mixed * 4 + 4)).toEqual(data.slice(mixed * 4, mixed * 4 + 4));
});

it('treats a narrow protected slot as a contour and preserves its centre byte for byte', async () => {
  const width = 24, height = 24;
  const data = new Uint8Array(width * height * 4);
  const selection = new Uint8Array(width * height).fill(255);
  const slot = new Uint8Array(width * height);
  const oldColour = [48, 87, 142];
  const hardware = [238, 219, 193];
  const target = [85, 132, 78];
  const mixed = (front: number[], back: number[]) => front.map((code, c) =>
    encodeLinear(0.6 * SRGB8_TO_LINEAR[code]! + 0.4 * SRGB8_TO_LINEAR[back[c]!]!));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x === 12) slot[y * width + x] = 255;
      const rgb = x === 12 ? hardware : (x === 11 || x === 13) ? mixed(oldColour, hardware) : oldColour;
      data.set([...rgb, 255], (y * width + x) * 4);
    }
  }
  const source = { width, height, data };
  const roi = { x: 0, y: 0, width, height };
  const atlas: PartAtlas = {
    workingSize: source, nativeSize: source, getMask: ref => 'part' in ref && ref.part === 'slot' ? slot : selection,
    isReliable: () => true, listPicks: () => [], listParts: () => ['surface', 'slot'],
  };
  const matte = resolveMatte({ part: 'surface' }, { part: 'slot' }, atlas, 'working');
  const result = await renderLayerSource({ fill: [85, 132, 78] }, { ...source, roi }, matte, undefined, runSource, source, 'none');
  const pixel = (x: number) => [...result.raster.data.slice((12 * width + x) * 4, (12 * width + x) * 4 + 3)];
  expect(pixel(12)).toEqual(hardware);
  const wanted = mixed(target, hardware);
  for (const x of [11, 13]) {
    expect(Math.max(...pixel(x).map((code, channel) => Math.abs(code - wanted[channel]!)))).toBeLessThanOrEqual(2);
  }
});

function contourFixture(decorate: (x: number, y: number) => readonly number[]) {
  const width = 40, height = 32;
  const roi = { x: 0, y: 0, width, height };
  const data = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      data.set([...decorate(x, y), 255], i * 4);
      alpha[i] = x >= 20 ? 255 : 0;
    }
  }
  const crop = { width, height, roi, data };
  const matte = { roi, alpha, band: computeRing(alpha, width, height, 6), reliable: true, edge: 'open' as const };
  const atlas: PartAtlas = {
    workingSize: crop, nativeSize: crop, getMask: () => alpha, isReliable: () => true, listPicks: () => [], listParts: () => ['surface'],
  };
  return { crop, matte, atlas };
}

const exposure = { op: 'masked-tone', params: { exposureMilliEv: -1000 } } as const;

function renderContour(fixture: ReturnType<typeof contourFixture>, cache = createLayerRenderCache(2)) {
  const { crop, matte, atlas } = fixture;
  return executeLayerProgram({
    program: { programId: 'contour', sourceSha256: '0'.repeat(64), steerEpoch: 0, queries: [], intent: [],
      pre: [{ id: 'tone', kind: 'patch', where: { part: 'surface' }, source: exposure, detail: 'none' }], reframe: null, post: [], attempts: [] },
    atlas, workingSource: crop, target: 'preview', cache,
    resolveMatte: () => matte, runSource,
  });
}

it('replays cached mixed pixels through the same mask as the preview', async () => {
  const fixture = contourFixture(x => [x < 19 ? 220 : x === 19 ? 180 : 85, 139, 190]);
  const cache = createLayerRenderCache(2);
  await renderContour(fixture, cache);
  const preview = await renderContour(fixture, cache);
  expect(preview.cacheHits).toBe(1);
  const kept = renderLayerProgramPublication(fixture.crop, buildLayerProgramOperationRaster(preview).programSteps!);
  expect(kept.after.data.every((v, i) => v === preview.raster.data[i])).toBe(true);
});

it('fits at publication resolution instead of projecting a baked working-background pixel', async () => {
  const front = [85, 139, 190];
  const mixed = (back: number[]) => front.map((value, c) =>
    encodeLinear((SRGB8_TO_LINEAR[value]! + SRGB8_TO_LINEAR[back[c]!]!) / 2));
  const workingBg = [212, 224, 229];
  const nativeBg = [240, 226, 187];
  const fixture = contourFixture(x => x >= 20 ? front : x === 19 ? mixed(workingBg) : workingBg);
  const preview = await renderContour(fixture);
  const width = fixture.crop.width * 3, height = fixture.crop.height * 3;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([...(x >= 60 ? front : x === 59 ? mixed(nativeBg) : nativeBg), 255], (y * width + x) * 4);
  }
  const kept = renderLayerProgramPublication({ width, height, data }, buildLayerProgramOperationRaster(preview).programSteps!);
  const clean = (40 * width + 58) * 4;
  const edge = clean + 4;
  expect(kept.after.data.slice(clean, clean + 4)).toEqual(data.slice(clean, clean + 4));
  const expected = front.map((value, c) => encodeLinear(SRGB8_TO_LINEAR[value]! / 4 + SRGB8_TO_LINEAR[nativeBg[c]!]! / 2));
  expect(Math.max(...[...kept.after.data.slice(edge, edge + 3)].map((value, c) => Math.abs(value - expected[c]!)))).toBeLessThanOrEqual(2);
  const permission = new Uint8Array(width * height).fill(255);
  permission[edge / 4] = 0;
  const guarded = renderLayerProgramPublication({ width, height, data }, buildLayerProgramOperationRaster(preview).programSteps!, permission);
  expect(guarded.after.data.slice(edge, edge + 4)).toEqual(data.slice(edge, edge + 4));
});

it.each(['replace-background', 'cutout-background'] as const)('keeps the %s Source output at translucent edges', async op => {
  const { crop, matte } = contourFixture((x, y) => x < 20 ? [234, 230, 224] : y > 23 ? [167, 163, 156] : [50, 81, 114]);
  for (let y = 6; y < 26; y++) matte.alpha[y * crop.width + 20] = 100;
  const source = { op, params: { mode: 'solid', red: 84, green: 105, blue: 133 } } as const;
  const old = await renderLayerSource(source, crop, { ...matte, edge: undefined }, undefined, runSource, crop, 'none');
  const result = await renderLayerSource(source, crop, matte, undefined, runSource, crop, 'none');
  expect(result.raster.data.every((v, i) => v === old.raster.data[i])).toBe(true);
});

it('keeps a collinear contact shadow outside a tone edit', async () => {
  const { crop, matte } = contourFixture(x => x >= 20 ? [52, 52, 52] : x === 19 ? [131, 131, 131] : [212, 212, 212]);
  const result = await renderLayerSource(exposure, crop, matte, undefined, runSource, crop, 'none');
  const p = (16 * crop.width + 19) * 4;
  expect(result.raster.data.slice(p, p + 4)).toEqual(crop.data.slice(p, p + 4));
});

it('does not expand removal into a grounded neighbour with the colour of the mark', async () => {
  const { crop, matte, atlas } = contourFixture(x => x >= 20 ? [226, 45, 20] : x === 19 ? [121, 64, 113] : [62, 69, 129]);
  const protectedPixel = 16 * crop.width + 19;
  const lettering = new Uint8Array(matte.alpha.length);
  lettering[protectedPixel] = 255;
  const parts: PartAtlas = { ...atlas, getMask: ref => 'part' in ref && ref.part === 'label' ? lettering : matte.alpha,
    listParts: () => ['label', 'mark'], listEdgeProtectedParts: () => ['label'] };
  const result = await renderLayerSource({ fill: 'match-ring' }, crop, adaptResolveMatteForRunner(() => matte)({ part: 'mark' }, undefined, parts, 'working'), { raster: crop, atlas: parts, grid: 'working', frame: null }, runSource, crop, 'none');
  expect(result.raster.data.slice(protectedPixel * 4, protectedPixel * 4 + 4)).toEqual(crop.data.slice(protectedPixel * 4, protectedPixel * 4 + 4));
});

it('keeps the winning competed correction at full precision on the working grid', async () => {
  const { crop, matte, atlas } = contourFixture(x => x >= 20 ? [226, 45, 20] : x === 19 ? [121, 64, 113] : [62, 69, 129]);
  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
  const winner = await runLayerCompetition({
    layer, intent: 'Remove the mark', baseRaster: crop, matte, runSource, sharePreviews: false,
    proposals: proposeLayerCandidates(layer),
  });
  expect(winner).not.toBeNull();
  const candidate = winner!.winner;
  expect(candidate.alpha[16 * crop.width + 19]).toBeGreaterThan(0);
  const chosen = { ...layer, source: candidate.proposal.source, detail: candidate.proposal.detail };
  const cache = createLayerRenderCache(2);
  cache.set(await computeRasterDigest(crop), computeLayerHash(chosen, await computeMatteDigest(matte), 'preview'), {
    raster: candidate.raster, patch: candidate.crop, patchAlpha: candidate.alpha, nativeReplay: candidate.nativeReplay,
  });
  const preview = await executeLayerProgram({
    program: { programId: 'removal', sourceSha256: '0'.repeat(64), steerEpoch: 0, queries: [], intent: [],
      pre: [chosen], reframe: null, post: [], attempts: [] },
    atlas, workingSource: crop, target: 'preview', cache, resolveMatte: () => matte, runSource,
  });
  const kept = renderLayerProgramPublication(crop, buildLayerProgramOperationRaster(preview).programSteps!);
  expect(preview.cacheHits).toBe(1);
  expect(kept.after.data).toEqual(preview.raster.data);
});

it.each([[130, 130, 130], [134, 131, 129]] as const)('uses the previous Source result on ambiguous contrast %i/%i/%i', async (r, g, b) => {
  const { crop, matte } = contourFixture(x => x >= 20 ? [r, g, b] : [130, 130, 130]);
  const before = await renderLayerSource(exposure, crop, { ...matte, edge: undefined }, undefined, runSource, crop, 'none');
  const after = await renderLayerSource(exposure, crop, matte, undefined, runSource, crop, 'none');
  expect(after.raster.data).toEqual(before.raster.data);
});

it('renders a native cutout beyond the encoded mask limit', async () => {
  const width = 4200, height = 4000;
  const roi = { x: 0, y: 0, width, height };
  const data = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height).fill(255);
  for (let i = 0; i < alpha.length; i++) data.set([218, 213, 203, 255], i * 4);
  for (let y = 1800; y < 2200; y++) {
    for (let x = 1900; x < 2300; x++) {
      const i = y * width + x;
      data.set([82, 66, 54, 255], i * 4);
      alpha[i] = 0;
    }
  }
  const crop = { width, height, roi, data };
  const cut = await runSource({ op: 'cutout-background', params: { mode: 'transparent', edgeSoftness: 1 } }, crop, alpha, new Uint8Array(alpha.length));
  expect(cut).toMatchObject({ width, height });
  expect(cut.data[3]).toBe(0);
  expect(cut.data[(2000 * width + 2100) * 4 + 3]).toBe(255);
}, 30_000);
