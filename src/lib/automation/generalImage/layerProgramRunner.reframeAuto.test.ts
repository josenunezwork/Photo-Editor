import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { LayerSourceRefusedError, createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, Raster, ReframeSpec } from './layerProgramTypes';
import { measureGeneralImageTilt } from './operationSceneFacts';
import { runSource } from './sources';

type Rgb = readonly [number, number, number];

/** Light backdrop crossed by dark bars leaning `degrees` off plumb (a level photo shot with the camera rolled). */
function tiltedFrame(width: number, height: number, degrees: number): Raster {
  const data = new Uint8Array(width * height * 4);
  const angle = degrees * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const period = width / 8, bar = Math.max(3, period / 5);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = (x - width / 2) * cos + (y - height / 2) * sin;
      const phase = ((u % period) + period) % period;
      const value = phase < bar ? 40 : 225;
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/** A plain sweep with a darker product block in the middle. */
function sweep(width: number, height: number, rgb: Rgb): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const product = x > width * 0.3 && x < width * 0.7 && y > height * 0.25 && y < height * 0.8;
      data.set(product ? [90, 60, 40, 255] : [rgb[0], rgb[1], rgb[2], 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function flat(width: number, height: number): Raster {
  return { width, height, data: new Uint8Array(width * height * 4).fill(200) };
}

function atlasFor(working: Raster, native: Raster = working): PartAtlas {
  return {
    workingSize: { width: working.width, height: working.height },
    nativeSize: { width: native.width, height: native.height },
    getMask: () => null, isReliable: () => false, listPicks: () => [], listParts: () => [],
  };
}

function programWith(reframe: ReframeSpec, post: LayerProgram['post'] = []): LayerProgram {
  return {
    programId: 'reframe-auto', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], pre: [], reframe, post,
  };
}

function execute(program: LayerProgram, working: Raster, target: 'preview' | 'native-keep' = 'preview', native = working) {
  return executeLayerProgram({
    program, atlas: atlasFor(working, native), cache: createLayerRenderCache(), target,
    workingSource: working, ...(target === 'native-keep' ? { nativeSource: native } : {}),
    resolveMatte: adaptResolveMatteForRunner(), runSource,
  });
}

/** The tilt left in the centre of a straightened frame, away from the rotated-in corners. */
function residualTilt(raster: Raster): number {
  const width = Math.round(raster.width * 0.6), height = Math.round(raster.height * 0.6);
  const x0 = Math.round(raster.width * 0.2), y0 = Math.round(raster.height * 0.2);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    data.set(raster.data.subarray(((y0 + y) * raster.width + x0) * 4, ((y0 + y) * raster.width + x0 + width) * 4), y * width * 4);
  }
  const tilt = measureGeneralImageTilt({ width, height, data });
  expect(tilt).not.toBeNull();
  return tilt!;
}

function exteriorRgb(raster: Raster, x: number, y: number): Rgb {
  const p = (y * raster.width + x) * 4;
  return [raster.data[p]!, raster.data[p + 1]!, raster.data[p + 2]!];
}

const expand = (padding: Extract<ReframeSpec, { kind: 'frame' }>['padding']): ReframeSpec => ({
  kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding,
  expand: { left: 0, top: 0, right: 100, bottom: 0 },
});

describe('host-resolved straighten angle', () => {
  it('levels a frame tilted 4 degrees at preview and at 2x native Keep with one angle', async () => {
    const working = tiltedFrame(240, 180, 4);
    const native = tiltedFrame(480, 360, 4);
    expect(Math.abs(residualTilt(working))).toBeGreaterThan(3);
    const program = programWith({ kind: 'straighten', width: 0, height: 0, rotationDegrees: null });

    const preview = await execute(program, working, 'preview', native);
    const angle = preview.reframeFrame!.transform.rotation;
    expect(Math.abs(angle)).toBeGreaterThan(3);
    expect(Math.abs(residualTilt(preview.raster))).toBeLessThan(0.5);

    const keep = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(preview).programSteps!).after;
    expect(keep).toMatchObject({ width: 480, height: 360 });
    expect(Math.abs(residualTilt(keep))).toBeLessThan(0.5);

    // A direct native run resolves the angle from the same working pixels, not from the native grid.
    const direct = await execute(program, working, 'native-keep', native);
    expect(direct.reframeFrame!.transform.rotation).toBe(angle);
    expect(Math.abs(residualTilt(direct.raster))).toBeLessThan(0.5);
  });

  it('leaves a level frame exactly as an explicit zero angle does', async () => {
    const working = tiltedFrame(240, 180, 0);
    const level = await execute(programWith({ kind: 'straighten', width: 0, height: 0, rotationDegrees: null }), working);
    const zero = await execute(programWith({ kind: 'straighten', width: 0, height: 0, rotationDegrees: 0 }), working);
    expect(level.reframeFrame!.transform).toEqual(zero.reframeFrame!.transform);
    expect(level.raster.data).toEqual(zero.raster.data);
  });

  it('refuses in plain words instead of rotating by zero when no tilt can be measured', async () => {
    const program = programWith({ kind: 'straighten', width: 0, height: 0, rotationDegrees: null });
    const refusal = await execute(program, flat(120, 90)).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(LayerSourceRefusedError);
    expect((refusal as Error).message).toMatch(/tilt/u);
  });
});

describe('automatic expansion padding', () => {
  it.each([
    ['white', [250, 250, 250]],
    ['cream', [243, 234, 214]],
  ] as const)('continues a %s sweep into a 100 px extension at preview and native Keep', async (_label, rgb) => {
    const working = sweep(200, 150, rgb), native = sweep(400, 300, rgb);
    const preview = await execute(programWith(expand('auto')), working, 'preview', native);
    const keep = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(preview).programSteps!).after;
    expect(keep).toMatchObject({ width: 500, height: 300 });
    for (const [raster, x] of [[preview.raster, preview.raster.width - 1], [keep, 450]] as const) {
      for (const y of [0, Math.floor(raster.height / 2), raster.height - 1]) {
        exteriorRgb(raster, x, y).forEach((value, channel) => expect(Math.abs(value - rgb[channel]!)).toBeLessThanOrEqual(2));
      }
    }
  });
});

/** Output digests recorded on main before this change; these paths must not move. */
const MAIN_DIGESTS: Readonly<Record<string, string>> = {
  'explicit-angle': 'a9c0212d38b2b7eed7c18798c2419bf55184a3815e35eb5e870b4ef390066fe8',
  'explicit-angle-flat': 'ba042eaa8292ae5a0881e9092eccdca6fb4fd2bfb3f8ed307b1a1cc1f82f02ee',
  'expand-rgb': 'c869e14cb36c62cc66abb34d266ce17bc703b17637726447acac051e1c3ab14f',
  'expand-transparent': 'db9316acf43ad0ad6b0f28a2fcdc4c020f8cb69cc374a7cf74b258a10229dc76',
  'expand-auto-outpaint': '2b5938f312496178e3fbbc9d786f58b8295cdd0610cdcf705e13fb41b8cf37a7',
};

describe('paths left as on main', () => {
  const outpaint: LayerProgram['post'] = [{ id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' },
    source: { fill: [40, 80, 120] }, detail: 'none' }];
  it.each([
    ['explicit-angle', programWith({ kind: 'straighten', width: 0, height: 0, rotationDegrees: 2.5 }), tiltedFrame(240, 180, 4)],
    ['explicit-angle-flat', programWith({ kind: 'straighten', width: 0, height: 0, rotationDegrees: -1.5 }), flat(120, 90)],
    ['expand-rgb', programWith(expand([10, 20, 30])), sweep(200, 150, [250, 250, 250])],
    ['expand-transparent', programWith(expand('transparent')), sweep(200, 150, [250, 250, 250])],
    ['expand-auto-outpaint', programWith(expand('auto'), outpaint), sweep(200, 150, [250, 250, 250])],
  ] as const)('%s preview and Keep frame are byte-identical to main', async (label, program, working) => {
    const preview = await execute(program, working);
    const steps = buildLayerProgramOperationRaster(preview).programSteps!;
    const keep = renderLayerProgramPublication(working, steps).after;
    const digest = await sha256Bytes(new TextEncoder().encode(JSON.stringify([
      await sha256Bytes(preview.raster.data), await sha256Bytes(keep.data),
      preview.reframeFrame?.transform, preview.reframeFrame?.localRaster ?? null,
    ])));
    expect(digest).toBe(MAIN_DIGESTS[label]);
  });
});
