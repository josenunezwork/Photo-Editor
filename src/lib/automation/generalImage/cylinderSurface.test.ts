import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import { detectCylindricalSurface, type CylinderSurface } from './cylinderSurface';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, RgbCrop } from './layerProgramTypes';
import { paintBrandMark } from './logoPlacement';
import { maskBoundingBox } from './sceneModelAnalysis';
import { replayContainAssetCrop } from './sources/assetSource';
import { runSourceWithContext } from './sources/runSource';

type Shading = 'lambert' | 'flat' | 'linear' | 'spot';

interface Truth {
  readonly cx: number;
  readonly top: number;
  readonly tilt: number;
  readonly radius: number;
  readonly length: number;
}

/**
 * Renders a side-on cylinder (or a rounded flat panel) with 4×4 supersampled matte coverage.
 * `rim` adds the elliptical end arcs a slightly elevated camera sees; `shading` picks the light.
 */
function scene(scale: number, options: { rim?: boolean; shading?: Shading; shape?: 'cylinder' | 'rounded'; tilt?: number } = {}) {
  const { rim = true, shading = 'lambert', shape = 'cylinder', tilt = 0.06 } = options;
  const width = Math.round(220 * scale), height = Math.round(240 * scale);
  const truth: Truth = { cx: 110 * scale, top: 40 * scale, tilt, radius: 70 * scale, length: 150 * scale };
  const ax = Math.sin(tilt), ay = Math.cos(tilt);
  const sag = rim ? 0.14 * truth.radius : 0;
  const corner = 0.3 * truth.radius;
  const inside = (px: number, py: number) => {
    const dx = px - truth.cx, dy = py - truth.top;
    const s = dx * ay - dy * ax, t = dx * ax + dy * ay;
    if (Math.abs(s) >= truth.radius) return false;
    if (shape === 'rounded') {
      const ex = Math.abs(s) - (truth.radius - corner);
      const ey = Math.max(-t, t - truth.length) + corner;
      if (t < 0 || t > truth.length) return false;
      return ex <= 0 || ey <= 0 || Math.hypot(ex, ey) <= corner;
    }
    const bulge = sag * Math.sqrt(1 - (s / truth.radius) ** 2);
    return t >= -bulge && t <= truth.length + bulge;
  };
  const alpha = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let hits = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (inside(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) hits++;
    const i = y * width + x;
    alpha[i] = Math.round(hits / 16 * 255);
    const dx = x + 0.5 - truth.cx, dy = y + 0.5 - truth.top;
    const ratio = Math.max(-1, Math.min(1, (dx * ay - dy * ax) / truth.radius));
    const light = shading === 'lambert' ? 0.06 + 0.55 * Math.sqrt(1 - ratio * ratio) + 0.08 * ratio
      : shading === 'linear' ? 0.35 + 0.2 * ratio
        : shading === 'spot' ? 0.6 - 0.45 * ratio * ratio
          : 0.4;
    const product = [encodeLinear(light * 0.9), encodeLinear(light * 0.8), encodeLinear(light * 0.7)];
    const back = [38, 52, 70];
    const a = hits / 16;
    data.set([0, 1, 2].map(c => encodeLinear(SRGB8_TO_LINEAR[product[c]!]! * a + SRGB8_TO_LINEAR[back[c]!]! * (1 - a))), i * 4);
    data[i * 4 + 3] = 255;
  }
  const raster: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
  return { raster, alpha, truth };
}

/** Wide artwork: near-white with dark 6-px stripes at known `u`, so the wrap is width-limited. */
const STRIPES = [0.1, 0.25, 0.5, 0.75, 0.9] as const;
function stripeArt(): RgbaImage {
  const width = 240, height = 40;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dark = STRIPES.some(u => Math.abs(x + 0.5 - u * width) < 3);
    data.set(dark ? [20, 20, 20, 255] : [245, 245, 245, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

const lumaAt = (image: { width: number; data: Uint8Array }, x: number, y: number) => {
  const p = (Math.floor(y) * image.width + Math.floor(x)) * 4;
  return 0.2126 * image.data[p]! + 0.7152 * image.data[p + 1]! + 0.0722 * image.data[p + 2]!;
};

/** Lateral image offset (from the true axis) of each dark stripe on the row across the body's middle. */
function measureStripes(image: { width: number; data: Uint8Array }, truth: Truth, thetaMax: number): number[] {
  const ax = Math.sin(truth.tilt), ay = Math.cos(truth.tilt);
  const h = truth.length / 2;
  const reach = truth.radius * Math.sin(thetaMax) - 0.5;
  const samples: { s: number; dark: number }[] = [];
  for (let s = -reach; s <= reach; s += 0.25) {
    const x = truth.cx + s * ay + h * ax, y = truth.top - s * ax + h * ay;
    samples.push({ s, dark: Math.max(0, 200 - lumaAt(image, x, y)) });
  }
  // Each stripe is the darkness centroid of one connected dark run.
  const centres: number[] = [];
  let sum = 0, weight = 0;
  for (const sample of samples) {
    if (sample.dark > 60) { sum += sample.s * sample.dark; weight += sample.dark; continue; }
    if (weight > 0) centres.push(sum / weight);
    sum = 0; weight = 0;
  }
  if (weight > 0) centres.push(sum / weight);
  return centres;
}

/** Where an orthographic cylinder wrap filling ±θm puts each stripe: `R·sin(θ)`. */
function analyticStripes(truth: Truth, insetPx = 2): number[] {
  const thetaMax = 1.15 - Math.min(0.5, insetPx / truth.radius);
  return STRIPES.map(u => truth.radius * Math.sin(-thetaMax + 2 * thetaMax * u));
}

function lateralError(cylinder: CylinderSurface, truth: Truth) {
  const ax = Math.sin(truth.tilt), ay = Math.cos(truth.tilt);
  const dx = cylinder.originX - truth.cx, dy = cylinder.originY - truth.top;
  return Math.abs(dx * ay - dy * ax);
}

describe('detectCylindricalSurface', () => {
  it.each([
    { label: 'rim + Lambertian', rim: true, shading: 'lambert' as const, evidence: 'rim' },
    { label: 'shading only', rim: false, shading: 'lambert' as const, evidence: 'shading' },
    { label: 'rim under flat light', rim: true, shading: 'flat' as const, evidence: 'rim' },
  ])('recovers axis and radius of a rendered cylinder ($label)', ({ rim, shading, evidence }) => {
    for (const scale of [1, 2.15]) {
      const { raster, alpha, truth } = scene(scale, { rim, shading });
      const box = maskBoundingBox(alpha, raster.width, raster.height, 1)!;
      const found = detectCylindricalSurface(raster, alpha, box);
      expect(found, `${evidence} @${scale}`).not.toBeNull();
      expect(found!.evidence).toBe(evidence);
      expect(Math.abs(found!.radius - truth.radius) / truth.radius).toBeLessThan(0.03);
      expect(Math.abs(Math.atan2(found!.axisX, found!.axisY) - truth.tilt) * 180 / Math.PI).toBeLessThan(0.5);
      expect(lateralError(found!, truth)).toBeLessThan(0.75 * scale);
      expect(found!.spanEnd - found!.spanStart).toBeGreaterThan(truth.length * 0.85);
    }
  });

  it.each([
    { label: 'flat panel, even light', shape: 'cylinder' as const, rim: false, shading: 'flat' as const },
    { label: 'flat panel, linear light gradient', shape: 'cylinder' as const, rim: false, shading: 'linear' as const },
    { label: 'flat panel under a spotlight', shape: 'cylinder' as const, rim: false, shading: 'spot' as const },
    { label: 'rounded-corner flat panel', shape: 'rounded' as const, rim: false, shading: 'flat' as const },
    { label: 'rounded-corner panel, linear light', shape: 'rounded' as const, rim: false, shading: 'linear' as const },
  ])('stays planar on a $label', ({ shape, rim, shading }) => {
    for (const scale of [1, 2.15]) {
      const { raster, alpha } = scene(scale, { shape, rim, shading });
      const box = maskBoundingBox(alpha, raster.width, raster.height, 1)!;
      expect(detectCylindricalSurface(raster, alpha, box)).toBeNull();
    }
  });
});

describe('cylinder wrap projection', () => {
  it('paints artwork at the analytic R·sin(θ) positions, unlike a planar quad through the same corners', () => {
    const { raster, alpha, truth } = scene(1);
    const cylinder: CylinderSurface = {
      originX: truth.cx, originY: truth.top, axisX: Math.sin(truth.tilt), axisY: Math.cos(truth.tilt),
      radius: truth.radius, spanStart: 0, spanEnd: truth.length, evidence: 'rim',
    };
    const thetaMax = 1.1;
    const halfH = 0.5 * (2 * thetaMax * truth.radius) * 40 / 240;
    const wrap = { theta0: -thetaMax, theta1: thetaMax, h0: truth.length / 2 - halfH, h1: truth.length / 2 + halfH };
    const painted = paintBrandMark(raster, stripeArt(), { kind: 'surface-cylinder', cylinder, wrap }, { allowed: alpha })!;
    expect(painted).not.toBeNull();
    const expected = STRIPES.map(u => truth.radius * Math.sin(-thetaMax + 2 * thetaMax * u));
    const planar = STRIPES.map(u => truth.radius * Math.sin(thetaMax) * (2 * u - 1));
    const measured = measureStripes(painted, truth, thetaMax);
    expect(measured).toHaveLength(STRIPES.length);
    const cylinderError = Math.max(...measured.map((s, i) => Math.abs(s - expected[i]!)));
    const planarError = Math.max(...planar.map((s, i) => Math.abs(s - expected[i]!)));
    expect(cylinderError).toBeLessThan(0.6);
    expect(planarError).toBeGreaterThan(5);
    // Corners and centre of the artwork land where the forward model puts them.
    const ax = Math.sin(truth.tilt), ay = Math.cos(truth.tilt);
    const at = (s: number, h: number) => ({ x: truth.cx + s * ay + h * ax, y: truth.top - s * ax + h * ay });
    const centre = at(0, truth.length / 2);
    expect(lumaAt(painted, centre.x, centre.y)).toBeLessThan(60); // the u = 0.5 stripe
    const inside = at(truth.radius * Math.sin(thetaMax) - 1.5, wrap.h0 + 1.5);
    const outside = at(truth.radius * Math.sin(thetaMax) + 1.5, wrap.h0 + 1.5);
    expect(lumaAt(painted, inside.x, inside.y)).toBeGreaterThan(200);
    expect(lumaAt(painted, outside.x, outside.y)).toBe(lumaAt(raster, outside.x, outside.y));
  });
});

describe('asset placement on cylindrical parts', () => {
  const program: LayerProgram = {
    programId: 'cylinder-art', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], post: [], reframe: null,
    pre: [{ id: 'art', kind: 'patch', where: { part: 'bottle' }, source: { asset: 'label', fit: 'contain' }, detail: 'none' }],
  };

  it('wraps contain artwork around a bottle at preview and native Keep, byte-equal to cold native', async () => {
    const working = scene(1);
    const native = scene(2.15);
    const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
      if (!roi) return mask;
      const out = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) out.set(mask.subarray((roi.y + y) * width + roi.x, (roi.y + y) * width + roi.x + roi.width), y * roi.width);
      return out;
    };
    const atlas: PartAtlas = {
      workingSize: working.raster, nativeSize: native.raster,
      listParts: () => ['bottle'], listPicks: () => [], isReliable: () => true,
      getMask: (_ref, grid, roi) => grid === 'working'
        ? cropMask(working.alpha, working.raster.width, roi)
        : cropMask(native.alpha, native.raster.width, roi),
    };
    const art = stripeArt();
    let placements = 0;
    const runSource: Parameters<typeof executeLayerProgram>[0]['runSource'] = async (src, crop, alpha, ring) => {
      const out = await runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => art });
      if (out.surfaceAsset) placements++;
      return out;
    };
    const common = {
      program, atlas, workingSource: working.raster, nativeSource: native.raster,
      resolveMatte: adaptResolveMatteForRunner(), runSource,
    };
    const preview = await executeLayerProgram({ ...common, target: 'preview', cache: createLayerRenderCache() });
    const cold = await executeLayerProgram({ ...common, target: 'native-keep', cache: createLayerRenderCache() });

    for (const [result, fixture, scale] of [[preview, working, 1], [cold, native, 2.15]] as const) {
      const measured = measureStripes(result.raster, fixture.truth, 1.15 - 2 / fixture.truth.radius);
      const expected = analyticStripes(fixture.truth);
      expect(measured).toHaveLength(STRIPES.length);
      const worst = Math.max(...expected.map((s, i) => Math.abs((measured[i] ?? Infinity) - s)));
      expect(worst, `stripes ${measured.map(s => s.toFixed(1))} vs ${expected.map(s => s.toFixed(1))}`).toBeLessThan(0.8 * scale);
      // The surface light carries over: white ink near the limb is darker than at the front.
      const ax = Math.sin(fixture.truth.tilt), ay = Math.cos(fixture.truth.tilt);
      const at = (s: number) => {
        const h = fixture.truth.length / 2;
        return lumaAt(result.raster, fixture.truth.cx + s * ay + h * ax, fixture.truth.top - s * ax + h * ay);
      };
      const front = at(fixture.truth.radius * Math.sin(-0.35));
      const limb = at(fixture.truth.radius * Math.sin(-1.0));
      expect(front).toBeGreaterThan(limb + 20);
      // Nothing outside the bottle matte moved.
      for (let i = 0; i < fixture.alpha.length; i++) {
        if (fixture.alpha[i]) continue;
        const p = i * 4;
        if (result.raster.data[p] !== fixture.raster.data[p] || result.raster.data[p + 1] !== fixture.raster.data[p + 1]
          || result.raster.data[p + 2] !== fixture.raster.data[p + 2]) throw new Error(`exterior write at ${i}`);
      }
    }

    expect(placements).toBe(2);
    const retained = buildLayerProgramOperationRaster(preview);
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(20_000), native.alpha,
    );
    let mismatched = 0;
    for (let i = 0; i < publication.after.data.length; i++) if (publication.after.data[i] !== cold.raster.data[i]) mismatched++;
    expect(mismatched).toBe(0);
  });

  it('replays the cylinder wrap at native size exactly as the source plugin renders it', async () => {
    const { raster, alpha } = scene(2.15);
    const ring = new Uint8Array(alpha.length);
    for (const fit of ['contain', 'mark'] as const) {
      const placed = await runSourceWithContext({ asset: 'label', fit }, raster, alpha, ring, { resolveAsset: () => stripeArt() });
      expect(placed.surfaceAsset).toBeDefined();
      const replayed = replayContainAssetCrop({ rgbCrop: raster, alpha, ring, asset: stripeArt(), fit, finish: 'print', insetPx: 2 });
      // The plugin's output is clamped through the matte by the host; the replay clamps itself.
      const clamped = new Uint8Array(raster.data);
      for (let i = 0; i < alpha.length; i++) {
        if (alpha[i] !== 255) continue;
        clamped.set(placed.data.subarray(i * 4, i * 4 + 4), i * 4);
      }
      for (let i = 0; i < alpha.length; i++) {
        if (alpha[i] !== 255) continue;
        expect(replayed!.data.subarray(i * 4, i * 4 + 4)).toEqual(clamped.subarray(i * 4, i * 4 + 4));
      }
    }
  });

  it('refuses the wrap over a protected pixel and falls back without writing it', async () => {
    const { raster, alpha, truth } = scene(1);
    const ring = new Uint8Array(alpha.length);
    const asset = stripeArt();
    const guarded = alpha.slice();
    const hole = Math.round(truth.top + truth.length / 2) * raster.width + Math.round(truth.cx + truth.length / 2 * Math.sin(truth.tilt));
    guarded[hole] = 0;
    const outcome: unknown = await runSourceWithContext({ asset: 'label', fit: 'contain' }, raster, guarded, ring, { resolveAsset: () => asset })
      .catch((error: unknown) => error);
    if (outcome instanceof Error) {
      expect(outcome.message).toContain('protected');
      return;
    }
    const crop = outcome as RgbCrop;
    expect(measureStripes(crop, truth, 1.15 - 2 / truth.radius)).not.toEqual(measureStripes(
      (await runSourceWithContext({ asset: 'label', fit: 'contain' }, raster, alpha, ring, { resolveAsset: () => asset })), truth, 1.15 - 2 / truth.radius));
    expect(crop.data.subarray(hole * 4, hole * 4 + 4)).toEqual(raster.data.subarray(hole * 4, hole * 4 + 4));
  });
});
