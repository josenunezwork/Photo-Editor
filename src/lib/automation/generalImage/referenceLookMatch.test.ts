import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { isCurveMap } from '@/engine/ops/registry';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { fitStudioIllumination, verifiedStudioIlluminationGain } from '@/lib/marketplace/plainBackgroundCutout';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, Raster, Rgb } from './layerProgramTypes';
import { resolveMatte } from './matteExpr';
import { measureReferenceLook, planReferenceLookMatch } from './referenceLookMatch';

function photo(backdrop: Rgb, paint: Rgb, metal: Rgb, width = 300, height = 300, hardwareHeight = 38): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = x * 300 / width, sy = y * 300 / height;
    const subject = sx >= 59 && sx < 241 && sy >= 59 && sy < 241;
    const hardware = sx >= 121 && sx < 151 && sy >= 105 && sy < 105 + hardwareHeight;
    const highlight = sx < 130 || sx >= 141;
    const rgb = hardware ? highlight ? metal : [48, 48, 48]
      : subject ? paint : backdrop;
    data.set([...rgb, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

const source = photo([205, 209, 214], [36, 57, 91], [161, 171, 178]);
const reference = photo([242, 241, 239], [172, 124, 86], [191, 188, 186]);
const pixel = (photo: Raster, x: number, y: number) =>
  Array.from(photo.data.subarray((y * photo.width + x) * 4, (y * photo.width + x) * 4 + 4)) as [number, number, number, number];
const error = (a: Raster, b: Raster, x: number, y: number) => {
  const [r, g, blue] = pixel(a, x, y), [br, bg, bb] = pixel(b, x, y);
  return deltaE2000Lab(srgb8ToLab(r, g, blue), srgb8ToLab(br, bg, bb));
};

function studioPair(width: number, height: number, reference: boolean): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x + 0.5) / width, v = (y + 0.5) / height;
    const body = u >= 0.31 && u < 0.69 && v >= 0.25 && v < 0.67;
    const hole = u >= 0.43 && u < 0.57 && v >= 0.36 && v < 0.49;
    const handle = u >= 0.29 && u < 0.31 && v >= 0.38 && v < 0.386;
    const attenuation = u > 0.34 && u < 0.66 && v > 0.67 && v < 0.85
      ? 1 - 0.48 * Math.sin(Math.PI * (u - 0.34) / 0.32) * (0.85 - v) / 0.18 : 1;
    const level = reference ? 222 - 9 * (2 * u - 1) + 5 * (2 * v - 1) : 215 + 25 * (2 * u - 1);
    const rgb = body && !hole || handle ? [72, 87, 94]
      : [level, level + 2, level + 3].map(value => encodeLinear(SRGB8_TO_LINEAR[Math.round(value)]! * attenuation));
    data.set([...rgb, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

describe('reference look match', () => {
  it('preserves adjustment nodes and masks for existing and mid-grey product fixtures', () => {
    const grey = photo([255, 255, 255], [165, 165, 165], [215, 215, 215], 600, 600, 26);
    const darker = photo([255, 255, 255], [146, 146, 146], [175, 175, 175], 600, 600, 26);
    for (const image of [grey, darker]) {
      expect(measureReferenceLook(image)?.evidence.anchors).toContainEqual(expect.objectContaining({ kind: 'neutral-hardware' }));
    }
    const digest = (from: Raster, to: Raster, backdropOnly?: boolean) => {
      const plan = planReferenceLookMatch(from, to, backdropOnly).map(({ name, node, size, mask }) => ({
        name, node, width: size.width, height: size.height,
        mask: createHash('sha256').update(mask).digest('hex'),
      }));
      return createHash('sha256').update(JSON.stringify(plan)).digest('hex');
    };
    expect([digest(source, reference), digest(source, reference, true), digest(grey, darker)]).toMatchInlineSnapshot(`
      [
        "a1026f358b90012b3b5e523e174dbf2a504318a99d1c1bd13f7a7248afe5c9df",
        "8d6e52d0b8f6ced41f90645b66d5eda6e304cfd983afc452589624b3d72fd8b2",
        "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
      ]
    `);
  });

  it('matches a verified paper field without altering a thin product edge or enclosed paper at preview and native Keep', async () => {
    const working = studioPair(320, 290, false);
    const native = studioPair(643, 587, false);
    const target = studioPair(337, 311, true);
    const fineDetail = [53, 129] as const;
    native.data.set([184, 184, 184, 255], (fineDetail[1] * native.width + fineDetail[0]) * 4);
    const atlas: PartAtlas = {
      workingSize: working, nativeSize: native, isReliable: () => true,
      listPicks: () => [], listParts: () => ['whole-photo', 'keep'],
      getMask: (ref, grid, roi) => {
        const size = grid === 'working' ? working : native;
        const box = roi ?? { x: 0, y: 0, ...size };
        const mask = new Uint8Array(box.width * box.height);
        if ('part' in ref && ref.part === 'whole-photo') return mask.fill(255);
        const x = Math.floor(size.width * 0.08) - box.x, y = Math.floor(size.height * 0.42) - box.y;
        if (x >= 0 && x < box.width && y >= 0 && y < box.height) mask[y * box.width + x] = 255;
        return mask;
      },
    };
    const program: LayerProgram = {
      programId: 'paper', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [], post: [], reframe: null,
      intent: [{ id: 'tone', layerId: 'paper', say: 'Match only the studio backdrop.' }],
      pre: [],
    };
    const runSource = vi.fn(() => { throw new Error('Backdrop match must run on the device.'); });
    const permission = Uint8Array.from({ length: working.width * working.height }, (_, i) =>
      Number(i % working.width < working.width - 16) * 255);
    const execute = (params: Record<string, unknown>) => executeLayerProgram({
      program: { ...program, pre: [{ id: 'paper', kind: 'patch', where: { part: 'whole-photo' }, protect: { part: 'keep' },
        source: { op: 'match-reference-look', params }, detail: 'none' }] },
      atlas, cache: createLayerRenderCache(), workingSource: working, target: 'preview', resolveMatte, runSource,
      readToneReference: () => target, userPermissionMask: { size: working, alpha: permission },
    });
    const preview = await execute({ backdropOnly: true });
    const scalar = await execute({});
    const retained = buildLayerProgramOperationRaster(preview);
    const keep = renderLayerProgramPublication(native, retained.programSteps!);
    expect(runSource).not.toHaveBeenCalled();
    const probes = [[0.09, 0.14], [0.83, 0.13], [0.17, 0.8], [0.89, 0.86]] as const;
    const paperError = (image: Raster, truth: Raster) => Math.max(...probes.map(([x, y]) =>
      error(image, truth, Math.floor(x * image.width), Math.floor(y * image.height))));
    expect(paperError(preview.raster, studioPair(320, 290, true)))
      .toBeLessThan(paperError(scalar.raster, studioPair(320, 290, true)) * 0.25);
    expect(preview.retainedAdjustments).toHaveLength(1);
    expect(preview.retainedAdjustments[0]?.node.params.studioLightField).toHaveLength(9);
    expect(preview.retainedPatches).toHaveLength(0);
    expect(keep.layers.map(layer => layer.kind)).toEqual(['adjust']);
    expect(pixel(keep.after, ...fineDetail)).toEqual(pixel(native, ...fineDetail));
    expect(pixel(keep.after, fineDetail[0] - 2, fineDetail[1])).not.toEqual(pixel(native, fineDetail[0] - 2, fineDetail[1]));
    for (const [before, after] of [[working, preview.raster], [native, keep.after]] as const) {
      const truth = studioPair(before.width, before.height, true);
      expect(paperError(after, truth)).toBeLessThan(1);
      const protectedX = Math.floor(before.width * 0.08), protectedY = Math.floor(before.height * 0.42);
      expect(pixel(after, protectedX, protectedY)).toEqual(pixel(before, protectedX, protectedY));
      let protectedWrites = 0, maxSeam = 0;
      for (let y = 0; y < before.height; y++) for (let x = 0; x < before.width; x++) {
        const u = (x + 0.5) / before.width, v = (y + 0.5) / before.height;
        const i = (y * before.width + x) * 4;
        const protectedPixel = (x / before.width >= (working.width - 16) / working.width)
          || u >= 0.31 && u < 0.69 && v >= 0.25 && v < 0.67
          || u >= 0.29 && u < 0.31 && v >= 0.38 && v < 0.386;
        for (let c = 0; c < 4; c++) {
          protectedWrites += Number((protectedPixel || c === 3) && after.data[i + c] !== before.data[i + c]);
        }
        if (x > 0 && u < 0.9 && v < 0.2) maxSeam = Math.max(maxSeam, Math.abs(after.data[i]! - after.data[i - 4]!));
      }
      expect(protectedWrites).toBe(0);
      expect(maxSeam).toBeLessThanOrEqual(2);
      expect(error(after, truth, Math.floor(before.width * 0.5), Math.floor(before.height * 0.75))).toBeLessThan(1);
    }
  });

  it('refuses clipped, textured and spatially ambiguous paper fits on known clean tiles', () => {
    const width = 256, height = 256;
    const paper = (codeAt: (x: number, y: number) => number): Raster => {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const code = codeAt(x, y);
        data.set([code, code, code, 255], (y * width + x) * 4);
      }
      return { width, height, data };
    };
    const clean = new Uint8Array(width * height).fill(255);
    const flat = fitStudioIllumination(paper(() => 220), clean);
    const ramp = paper((x, y) => Math.round(208 + 15 * x / width + 7 * y / height));
    const fit = fitStudioIllumination(ramp, clean);
    expect(flat).not.toBeNull();
    expect(fit).not.toBeNull();
    expect(verifiedStudioIlluminationGain(fit!, flat!, (_c, code) => code)).toHaveLength(9);
    expect(verifiedStudioIlluminationGain(flat!, flat!, (_c, code) => code)).toBeNull();
    expect(fitStudioIllumination(paper(x => x < width / 8 ? 255 : 221), clean)).toBeNull();
    expect(fitStudioIllumination(paper((x, y) => 221 + ((x + y) % 9 < 4 ? -6 : 6)), clean)).toBeNull();
    expect(fitStudioIllumination(ramp, clean.map((value, i) => i % width < width / 3 ? value : 0))).toBeNull();
  });

  it('renders the planner source as two editable curves, protects a same-colour neighbour and retains native scope', async () => {
    const native = photo([205, 209, 214], [36, 57, 91], [161, 171, 178], 603, 599);
    const nativeProtected = [81, 83] as const;
    const atlas: PartAtlas = {
      workingSize: source, nativeSize: native, isReliable: () => true,
      listPicks: () => [], listParts: () => ['whole-photo', 'keep'],
      getMask: (ref, grid, roi) => {
        const size = grid === 'working' ? source : native;
        const box = roi ?? { x: 0, y: 0, ...size };
        const mask = new Uint8Array(box.width * box.height);
        if ('part' in ref && ref.part === 'whole-photo') return mask.fill(255);
        for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
          const sx = x + box.x, sy = y + box.y;
          if ((sx >= 57 * size.width / 300 && sx < 73 * size.width / 300
            && sy >= 80 * size.height / 300 && sy < 97 * size.height / 300)
            || (grid === 'native-roi' && sx === nativeProtected[0] && sy === nativeProtected[1])) {
            mask[y * box.width + x] = 255;
          }
        }
        return mask;
      },
    };
    const program: LayerProgram = {
      programId: 'match', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [], post: [], reframe: null,
      intent: [{ id: 'tone', layerId: 'match', say: 'Match the studio lighting.' }],
      pre: [{ id: 'match', kind: 'patch', where: { part: 'whole-photo' }, protect: { part: 'keep' },
        source: { op: 'match-reference-look', params: {} }, detail: 'none' }],
    };
    const permission = Uint8Array.from({ length: source.width * source.height }, (_, i) => i % source.width < 270 ? 255 : 0);
    const readToneReference = vi.fn(() => reference);
    const runSource = vi.fn(() => { throw new Error('Reference tone must not ask a worker for pixels.'); });
    const cache = createLayerRenderCache();
    const execute = (read = readToneReference) => executeLayerProgram({
      program, atlas, cache, workingSource: source, target: 'preview', resolveMatte, runSource, readToneReference: read,
      userPermissionMask: { size: source, alpha: permission },
    });
    const preview = await execute();
    expect(readToneReference).toHaveBeenCalledTimes(1);
    expect(runSource).not.toHaveBeenCalled();
    expect(preview.retainedPatches).toHaveLength(0);
    expect(preview.retainedAdjustments).toHaveLength(2);
    expect(preview.retainedAdjustments.map(item => item.curveSampling)).toEqual(['editor', 'editor']);
    expect(preview.retainedAdjustments.every(item => isCurveMap(item.node.params.curves))).toBe(true);
    expect(error(preview.raster, reference, 20, 20)).toBeLessThan(error(source, reference, 20, 20));
    expect(error(preview.raster, reference, 126, 115)).toBeLessThan(error(source, reference, 126, 115));
    const [r, g, b] = pixel(preview.raster, 128, 175);
    expect(r).toBeLessThan(g);
    expect(g).toBeLessThan(b);

    const retained = buildLayerProgramOperationRaster(preview);
    expect(retained.adjustments?.map(item => item.curveSampling)).toEqual(['editor', 'editor']);
    const keep = renderLayerProgramPublication(native, retained.programSteps!);
    expect(keep.base).toBe(native);
    expect(keep.layers.map(layer => layer.kind)).toEqual(['adjust', 'adjust']);
    expect([keep.after.width, keep.after.height]).toEqual([603, 599]);
    expect(pixel(keep.after, ...nativeProtected)).toEqual(pixel(native, ...nativeProtected));
    expect(pixel(keep.after, nativeProtected[0] - 3, nativeProtected[1])).not.toEqual(pixel(native, nativeProtected[0] - 3, nativeProtected[1]));
    for (const [before, after] of [[source, preview.raster], [native, keep.after]] as const) {
      const extraWrites = before.data.reduce((count, byte, index) => {
        const x = (index >> 2) % before.width * 300 / before.width;
        const y = Math.floor((index >> 2) / before.width) * 300 / before.height;
        const protectedPixel = x >= 58 && x <= 72 && y >= 81 && y <= 96;
        const outsideSelection = x >= 270;
        return count + Number((index % 4 === 3 || protectedPixel || outsideSelection) && byte !== after.data[index]);
      }, 0);
      expect(extraWrites).toBe(0);
    }
    const other = await execute(vi.fn(() => photo([180, 182, 184], [172, 124, 86], [191, 188, 186])));
    expect(other.outputDigest).not.toBe(preview.outputDigest);
  });

  it('keeps an already matching photo and declines a reference without comparable evidence', () => {
    expect(planReferenceLookMatch(source, source)).toEqual([]);
    const clipped = photo([255, 255, 255], [36, 57, 91], [161, 171, 178]);
    const empty = photo([255, 255, 255], [36, 57, 91], [161, 171, 178]);
    empty.data.fill(255);
    expect(measureReferenceLook(empty)).toBeNull();
    expect(planReferenceLookMatch(clipped, empty)).toEqual([]);
  });

  it('does not use the tint of two hardware anchors when the exposure solver rejects their material match', () => {
    const brightHardware = photo([255, 255, 255], [172, 124, 86], [224, 226, 229]);
    const hardware = (image: Raster) => measureReferenceLook(image)?.evidence.anchors.find(anchor => anchor.kind === 'hardware');
    expect(hardware(source)?.canExp).toBe(true);
    expect(hardware(brightHardware)?.canExp).toBe(true);
    const tones = planReferenceLookMatch(source, brightHardware);
    expect(tones).toHaveLength(1);
    expect(tones[0]?.mask[115 * source.width + 125]).toBe(0);
    expect(tones[0]?.mask[20 * source.width + 20]).toBe(255);
  });

  it('matches a near-white studio sweep without using the paint of a product near the frame edge', () => {
    const cropped = { ...source, data: source.data.slice() };
    for (let y = 241; y < 300; y++) for (let x = 120; x < 177; x++) {
      cropped.data.set([36, 57, 91, 255], (y * 300 + x) * 4);
    }
    const clipped = photo([251, 253, 253], [172, 124, 86], [172, 124, 86]);
    expect(measureReferenceLook(cropped)?.backdropRgb).toBeDefined();
    expect(measureReferenceLook(clipped)?.backdropWhiteBalance).toBe(false);
    const tones = planReferenceLookMatch(cropped, clipped);
    expect(tones).toHaveLength(1);
    expect(tones[0]?.mask[20 * 300 + 20]).toBe(255);
    expect(tones[0]?.mask[297 * 300 + 145]).toBe(0);
    const backdropOnly = planReferenceLookMatch(cropped, clipped, true);
    expect(backdropOnly[0]?.node).toEqual(tones[0]?.node);
    expect(backdropOnly[0]?.mask[297 * 300 + 145]).toBe(0);
  });

  it('extends a backdrop adjustment into a connected neutral studio shadow while excluding the product', () => {
    const shaded = { ...source, data: source.data.slice() };
    for (let y = 241; y < 289; y++) for (let x = 100; x < 200; x++) {
      const darken = 1 - 0.19 * Math.sin(Math.PI * (x - 100) / 100) * (289 - y) / 48;
      shaded.data.set([205 * darken, 209 * darken, 214 * darken, 255], (y * 300 + x) * 4);
    }
    const measured = measureReferenceLook(shaded);
    const shadow = 250 * 300 + 149;
    expect(measured?.backdrop?.[shadow]).toBe(0);
    expect(measured?.backdropWrite?.[shadow]).toBeGreaterThan(0);
    expect(measured?.backdropWrite?.[220 * 300 + 149]).toBe(0);
  });

  it('uses one continuous lighting curve on the paper seen through a clear studio product', () => {
    const width = 260, height = 360;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const paper = Math.round(229 - 18 * y / height - 8 * Math.abs(x / width - 0.5));
      const cap = x >= 112 && x < 148 && y >= 24 && y < 62;
      const neck = x >= 115 && x < 145 && y >= 62 && y < 105;
      const body = x >= 78 && x < 182 && y >= 105 && y < 328;
      const label = x >= 88 && x < 172 && y >= 158 && y < 232;
      const rim = neck && (x <= 118 || x >= 141) || body && (x <= 82 || x >= 177 || y <= 109 || y >= 318);
      const level = paper - (rim ? 28 : neck || body ? 2 : 0);
      data.set(cap || label ? [185, 28, 34, 255] : [level, level, level + 1, 255], (y * width + x) * 4);
    }
    const glass = { width, height, data };
    expect(measureReferenceLook(glass)?.transmitsBackdrop).toBe(true);
    const tones = planReferenceLookMatch(glass, reference);
    expect(tones).toHaveLength(1);
    expect(tones[0]?.mask[275 * width + 125]).toBe(tones[0]?.mask[275 * width + 71]);
    expect(tones[0]?.mask[275 * width + 125]).toBe(255);
    const backdropOnly = planReferenceLookMatch(glass, reference, true);
    expect(backdropOnly[0]?.node.type).toBe('curves');
    expect(backdropOnly[0]?.mask[275 * width + 125]).toBe(0);
  });
});
