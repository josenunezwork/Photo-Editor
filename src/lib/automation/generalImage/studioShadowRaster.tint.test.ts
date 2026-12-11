import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { deltaE2000Lab, linearRgbToLab, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { parseLayerProgram } from './layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { PartAtlas, PixelRect, Raster, Rgb } from './layerProgramTypes';
import { runSource } from './sources';

/** Largest CIEDE2000 between a shadowed floor pixel and the floor colour darkened to the same luminance. */
const HUE_LIMIT_DE00 = 1.5;

type Floor = (x: number, y: number, width: number, height: number) => Rgb;
const flat = (rgb: Rgb): Floor => () => rgb;

const program = (strength = 0.5) => ({
  programId: 'studio-shadow-tint',
  sourceSha256: 'b'.repeat(64),
  steerEpoch: 0,
  pre: [{
    id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, protect: { part: 'neighbour' },
    source: { op: 'studio-shadow', params: { light: 'top-front', strength } }, detail: 'none',
  }],
  reframe: null,
  post: [],
  intent: [],
  queries: [],
  attempts: [],
});

/** A product on a sweep; its lowest strip and a protected neighbour share the floor colour. */
function sweep(width: number, height: number, floor: Floor) {
  const raster: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const parts: Record<string, Uint8Array> = {
    product: new Uint8Array(width * height), backdrop: new Uint8Array(width * height).fill(255),
    neighbour: new Uint8Array(width * height),
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const u = x / width;
      const v = y / height;
      raster.data.set([...floor(x, y, width, height), 255], i * 4);
      if (u >= 0.2 && u <= 0.8 && v >= 0.2 && v <= 0.56 + u * 0.15) {
        parts.product![i] = 255;
        parts.backdrop![i] = 0;
        if (v < 0.53 + u * 0.15) raster.data.set([60, 62, 70], i * 4);
      }
      if (u > 0.32 && u < 0.38 && v > 0.62 && v < 0.71) parts.neighbour![i] = 64;
    }
  }
  return { raster, parts };
}
type Sweep = ReturnType<typeof sweep>;

function cropMask(mask: Uint8Array, stride: number, roi: PixelRect) {
  const result = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * stride + roi.x;
    result.set(mask.subarray(start, start + roi.width), y * roi.width);
  }
  return result;
}

function atlasFor(working: Sweep, native: Sweep): PartAtlas {
  return {
    workingSize: working.raster, nativeSize: native.raster,
    isReliable: ref => 'part' in ref && ref.part in working.parts,
    listParts: () => Object.keys(working.parts), listPicks: () => [],
    getMask(ref, grid, roi) {
      if (!('part' in ref)) return null;
      const shot = grid === 'working' ? working : native;
      const mask = shot.parts[ref.part];
      if (!mask || !roi) return mask ?? null;
      return cropMask(mask, shot.raster.width, roi);
    },
  };
}

async function render(floor: Floor, strength = 0.5) {
  const working = sweep(120, 120, floor);
  const native = sweep(300, 300, floor);
  const draft = await executeLayerProgram({
    program: parseLayerProgram(program(strength))!, atlas: atlasFor(working, native), workingSource: working.raster,
    target: 'preview', resolveMatte: adaptResolveMatteForRunner(), runSource, cache: createLayerRenderCache(),
  });
  const kept = renderLayerProgramPublication(native.raster, buildLayerProgramOperationRaster(draft).programSteps!).after;
  return { outputs: [[working, draft.raster, 'preview'], [native, kept, 'native Keep']] as const };
}

/** Product and neighbour pixels changed, pixels changed overall, and the deepest per-channel drop. */
function audit(shot: Sweep, after: Raster) {
  let locked = 0, changed = 0, maxDrop = 0;
  for (let i = 0; i < shot.raster.width * shot.raster.height; i++) {
    const p = i * 4;
    let drop = 0, differs = false;
    for (let c = 0; c < 4; c++) {
      if (after.data[p + c] !== shot.raster.data[p + c]) differs = true;
      if (c < 3) drop = Math.max(drop, shot.raster.data[p + c]! - after.data[p + c]!);
    }
    if (!differs) continue;
    changed++;
    maxDrop = Math.max(maxDrop, drop);
    if (shot.parts.product![i] || shot.parts.neighbour![i]) locked++;
  }
  return { locked, changed, maxDrop };
}

/** dE00 between a shadow pixel and its floor colour scaled to the shadow's luminance: the hue and chroma shift. */
function hueShift(floor: Rgb, shadow: Rgb) {
  const lin = (rgb: Rgb) => rgb.map(value => SRGB8_TO_LINEAR[value]!) as unknown as Rgb;
  const luma = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const before = lin(floor), after = lin(shadow);
  const k = luma(after) / luma(before);
  return deltaE2000Lab(linearRgbToLab(before[0] * k, before[1] * k, before[2] * k), linearRgbToLab(...after));
}

function maxHueShift(shot: Sweep, after: Raster, minDrop: number) {
  let worst = 0, measured = 0;
  for (let i = 0; i < shot.raster.width * shot.raster.height; i++) {
    if (shot.parts.product![i]) continue;
    const p = i * 4;
    const floor = [shot.raster.data[p]!, shot.raster.data[p + 1]!, shot.raster.data[p + 2]!] as const;
    const shadow = [after.data[p]!, after.data[p + 1]!, after.data[p + 2]!] as const;
    if (Math.max(...floor.map((value, c) => value - shadow[c]!)) < minDrop) continue;
    measured++;
    worst = Math.max(worst, hueShift(floor, shadow));
  }
  return { worst, measured };
}

describe('studio shadow on mid-tone and tinted sweeps', () => {
  it.each([
    ['beige #e8e4dc', [0xe8, 0xe4, 0xdc]],
    ['grey #b9b9b9', [0xb9, 0xb9, 0xb9]],
    ['mid-grey #808080', [0x80, 0x80, 0x80]],
    ['kraft #c8a882', [0xc8, 0xa8, 0x82]],
    ['blue-grey #96aabe', [0x96, 0xaa, 0xbe]],
  ] as const)('grounds the product on a %s sweep in the floor hue at preview and native Keep', async (_name, rgb) => {
    const { outputs } = await render(flat(rgb));
    for (const [shot, after, grid] of outputs) {
      const { locked, changed, maxDrop } = audit(shot, after);
      expect(locked, grid).toBe(0);
      expect(changed, grid).toBeGreaterThan(grid === 'preview' ? 150 : 900);
      expect(maxDrop, grid).toBeGreaterThanOrEqual(15);
      const { worst, measured } = maxHueShift(shot, after, 6);
      expect(measured, grid).toBeGreaterThan(30);
      expect(worst, `${grid} worst dE00 ${worst.toFixed(3)}`).toBeLessThanOrEqual(HUE_LIMIT_DE00);
    }
  });

  it('measures an equal-sRGB darkening of kraft as off-hue, so the limit discriminates', () => {
    const floor = [0xc8, 0xa8, 0x82] as const;
    expect(hueShift(floor, [0xc8 - 40, 0xa8 - 40, 0x82 - 40])).toBeGreaterThan(HUE_LIMIT_DE00);
  });

  it('admits a mid-grey sweep with a soft vignette and fine sensor noise', async () => {
    const floor: Floor = (x, y, width) => {
      const noise = ((x * 7919 + y * 104729) % 7) - 3;
      const value = Math.round(150 - 14 * Math.abs(x / width - 0.5) + noise);
      return [value, value, value + 2];
    };
    const { outputs } = await render(floor);
    for (const [shot, after, grid] of outputs) {
      expect(audit(shot, after).locked, grid).toBe(0);
      expect(audit(shot, after).maxDrop, grid).toBeGreaterThanOrEqual(15);
    }
  });

  const refused: [string, Floor][] = [
    ['wood planks', (x, y) => {
      const grain = Math.round(24 * Math.sin(x * 0.45 + 3 * Math.sin(y * 0.11)));
      const seam = y % 22 < 2 ? -70 : 0;
      return [176 + grain + seam, 124 + grain + seam, 82 + Math.round(grain * 0.6) + seam];
    }],
    ['flat wood with dark grain lines', (x, y) => ((x + Math.round(4 * Math.sin(y * 0.2))) % 9 === 0
      ? [110, 70, 40] : [178, 128, 86])],
    ['terracotta tile with grout', (x, y) => (x % 36 < 3 || y % 36 < 3 ? [225, 220, 210] : [190, 96, 64])],
    ['grey stone tile with thin grout', (x, y) => (x % 30 < 2 || y % 30 < 2 ? [70, 70, 72] : [150, 150, 148])],
    ['dark sweep #5a5a5a', flat([0x5a, 0x5a, 0x5a])],
    ['dark sweep #666666 just under the bound', flat([0x66, 0x66, 0x66])],
  ];
  it.each(refused)('still refuses %s', async (_name, floor) => {
    await expect(render(floor)).rejects.toMatchObject({ sourceKind: 'op:studio-shadow' });
  });
});

/**
 * Light sweeps take the unchanged original admission. These digests were recorded on main at 166187b8d
 * before the mid-tone admission existed; a change here means a light-sweep output moved. LIGHT_WHITE was
 * re-recorded when the clipped-white cast took the high-key headroom ramp again (contact AO unchanged), and again
 * when the cast kept a share of its strength inside the contact band (e-shadowcontact).
 */
describe('studio shadow on light sweeps stays byte-identical', () => {
  const light: [string, Floor, string][] = [
    ['flat #fafafa', flat([250, 250, 250]), 'LIGHT_FLAT'],
    ['pure white', flat([255, 255, 255]), 'LIGHT_WHITE'],
    ['warm #ece8de', flat([236, 232, 222]), 'LIGHT_WARM'],
    ['cool shaded left half', (x, _y, width) => (x < width / 2 ? [222, 226, 232] : [236, 235, 232]), 'LIGHT_SHADED'],
    ['noisy vignette', (x, y, width) => {
      const value = Math.round(238 - 20 * Math.abs(x / width - 0.5) + ((x * 31 + y * 17) % 5) - 2);
      return [value, value - 1, value - 3];
    }, 'LIGHT_VIGNETTE'],
  ];
  const digests: Record<string, string> = {
    LIGHT_FLAT: 'e5c903c985c27143cb33f46f86f08cc4c5fc18c90363339d15b46b3fab534eb4',
    LIGHT_WHITE: 'd77e2666fe32b8f0526cc2f8e264ae77b94c4a764127b681bab997fbc16e6932',
    LIGHT_WARM: '74edf40933efd8101acde859e76c2f8a27cb449933293c59bfaed96c27e760e9',
    LIGHT_SHADED: 'd24475b80ba9af28650a022e2a617ed2d22e78a2cca33043d61bb889ceb6f15a',
    LIGHT_VIGNETTE: 'bf9dc15f8311e82e50bba3a040891e82f8e2960b2c8d2f497a6d1099e6683f2b',
  };
  it.each(light)('%s', async (_name, floor, key) => {
    const hash = createHash('sha256');
    for (const strength of [0.3, 0.5, 1]) {
      const { outputs } = await render(floor, strength);
      for (const [, after] of outputs) hash.update(after.data);
    }
    expect(`${key}=${hash.digest('hex')}`).toBe(`${key}=${digests[key]}`);
  });
});
