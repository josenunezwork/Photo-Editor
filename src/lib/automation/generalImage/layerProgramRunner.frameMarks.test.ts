import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import * as runner from './layerProgramRunner';
import type { LayerProgram, MatteExpr, NormRect, PartAtlas, PartAtlasPartMeta, Raster, ReframeSpec, ResolvedMatte } from './layerProgramTypes';
import { runSource } from './sources';

// ag-framemarks: a baked-in caption band and a corner logo, grounded as marks, must not pull a frame's centring.
const SIZE = 1000;
const PRODUCT = { x0: 300, y0: 150, x1: 600, y1: 650 };
const CAPTION = { x0: 150, y0: 820, x1: 850, y1: 880 };
const LOGO = { x0: 860, y0: 30, x1: 960, y1: 110 };
type Box = typeof PRODUCT;

const FRAME = {
  kind: 'frame', width: 0, height: 0, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255],
} as const satisfies ReframeSpec;

function inside(box: Box, x: number, y: number) {
  return x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1;
}

function scene(extraOnProduct?: Box): Raster {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const rgb = extraOnProduct && inside(extraOnProduct, x, y) ? [200, 0, 0]
        : inside(PRODUCT, x, y) ? [90, 60, 40]
          : inside(CAPTION, x, y) ? ((x >> 3) % 2 ? [30, 30, 30] : [255, 255, 255])
            : inside(LOGO, x, y) ? [200, 0, 0] : [255, 255, 255];
      data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * SIZE + x) * 4);
    }
  }
  return { width: SIZE, height: SIZE, data };
}

function matte(boxes: readonly Box[], size = { width: SIZE, height: SIZE }): ResolvedMatte {
  const alpha = new Uint8Array(size.width * size.height);
  const sx = size.width / SIZE, sy = size.height / SIZE;
  for (const box of boxes) {
    for (let y = Math.floor(box.y0 * sy); y < Math.ceil(box.y1 * sy); y += 1) {
      alpha.fill(255, y * size.width + Math.floor(box.x0 * sx), y * size.width + Math.ceil(box.x1 * sx));
    }
  }
  return { roi: { x: 0, y: 0, ...size }, alpha, band: new Uint8Array(alpha.length), reliable: true };
}

const grid = (box: Box): NormRect => ({ left: box.x0 * 10, top: box.y0 * 10, right: box.x1 * 10, bottom: box.y1 * 10 });
const MARKS = [grid(CAPTION), grid(LOGO)];

/** Placed product box margins, measured on the product's brown pixels. */
function productMargins(raster: Raster) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let y = 0; y < raster.height; y += 1) {
    for (let x = 0; x < raster.width; x += 1) {
      const p = (y * raster.width + x) * 4;
      const r = raster.data[p]!, g = raster.data[p + 1]!, b = raster.data[p + 2]!;
      if (r < 150 && r - b > 30 && g < 120) {
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    }
  }
  return { left, top, right: raster.width - 1 - right, bottom: raster.height - 1 - bottom };
}

const reached = () => (runner as { layerFrameMarkCentringCount?: () => number }).layerFrameMarkCentringCount?.() ?? 0;
const digest = async (raster: Raster) => (await sha256Bytes(raster.data)).slice(0, 16);

function meta(id: string, kind: string, box: NormRect): PartAtlasPartMeta {
  return { id, kind, label: id, box, coverage: 0.01, dominantRgb: [0, 0, 0], reliable: true };
}

function atlasWith(parts: readonly PartAtlasPartMeta[]): PartAtlas {
  return {
    workingSize: { width: SIZE, height: SIZE }, nativeSize: { width: SIZE, height: SIZE },
    getMask: () => null, isReliable: () => true, listPicks: () => [], listParts: () => parts.map(part => part.id),
    listPartMeta: () => parts,
  };
}

const MATTES: Record<string, readonly Box[]> = { product: [PRODUCT], spanning: [PRODUCT, CAPTION, LOGO] };
const resolveMatte = ((expr: MatteExpr) => {
  const part = (expr as { part?: string }).part;
  return part && MATTES[part] ? matte(MATTES[part]!) : null;
}) as unknown as Parameters<typeof runner.executeLayerProgram>[0]['resolveMatte'];

function execute(reframe: ReframeSpec, parts: readonly PartAtlasPartMeta[], target: 'preview' | 'native-keep') {
  const source = scene();
  const program: LayerProgram = {
    programId: 'frame-marks', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], pre: [], reframe, post: [],
  };
  return runner.executeLayerProgram({
    program, atlas: atlasWith(parts), cache: runner.createLayerRenderCache(), target, workingSource: source,
    ...(target === 'native-keep' ? { nativeSource: source } : {}), resolveMatte, runSource,
  });
}

describe('frame centring ignores grounded margin marks (ag-framemarks)', () => {
  it('centres the product within 1 px when the subject matte spans a caption band and a corner logo', () => {
    const source = scene();
    for (const target of ['preview', 'native-keep'] as const) {
      const without = runner.applyLayerReframe(source, FRAME, matte(MATTES.spanning!), target, source);
      const before = reached();
      const { raster } = runner.applyLayerReframe(source, FRAME, matte(MATTES.spanning!), target, source, MARKS);
      const unmarked = productMargins(without.raster), marked = productMargins(raster);
      console.log(`[frameMarks] ${target} margins main-equivalent(no marks) ${JSON.stringify(unmarked)} branch ${JSON.stringify(marked)}`);
      expect(reached()).toBe(before + 1);
      expect(raster).toMatchObject({ width: without.raster.width, height: without.raster.height });
      expect(Math.abs(marked.left - marked.right) / 2).toBeLessThanOrEqual(1);
      expect(Math.abs(marked.top - marked.bottom) / 2).toBeLessThanOrEqual(1);
    }
  });

  it('runs end to end: atlas marks under a subject, and a subjectless frame with one grounded product', async () => {
    const marks = [meta('caption', 'text', grid(CAPTION)), meta('corner-logo', 'logo', grid(LOGO))];
    const product = meta('product', 'product', grid(PRODUCT));
    for (const target of ['preview', 'native-keep'] as const) {
      for (const [reframe, parts] of [
        [{ ...FRAME, subject: { part: 'spanning' } }, marks],
        [FRAME, [...marks, product]],
      ] as const) {
        const before = reached();
        const { raster } = await execute(reframe, parts, target);
        const margins = productMargins(raster);
        console.log(`[frameMarks] e2e ${target} subject=${'subject' in reframe} margins ${JSON.stringify(margins)}`);
        expect(reached()).toBeGreaterThan(before);
        expect(Math.abs(margins.left - margins.right) / 2).toBeLessThanOrEqual(1);
        expect(Math.abs(margins.top - margins.bottom) / 2).toBeLessThanOrEqual(1);
      }
    }
  });

  it('keeps main\'s frame without marks, for a logo on the product, and for a subject that does not reach the marks', async () => {
    const before = reached();
    const source = scene();
    for (const target of ['preview', 'native-keep'] as const) {
      const spanning = await digest(runner.applyLayerReframe(source, FRAME, matte(MATTES.spanning!), target, source).raster);
      expect(await digest(runner.applyLayerReframe(source, FRAME, matte(MATTES.spanning!), target, source, []).raster)).toBe(spanning);
      // A logo printed on the product: its mark overlaps the product's core and is kept in the centring box.
      const onProduct = { x0: 520, y0: 560, x1: 600, y1: 650 };
      const printed = scene(onProduct);
      const plain = await digest(runner.applyLayerReframe(printed, FRAME, matte([PRODUCT]), target, printed).raster);
      expect(await digest(runner.applyLayerReframe(printed, FRAME, matte([PRODUCT]), target, printed, [grid(onProduct)]).raster)).toBe(plain);
      // A subject matte that already excludes the marks keeps main's result.
      const subject = await digest(runner.applyLayerReframe(source, FRAME, matte([PRODUCT]), target, source).raster);
      expect(await digest(runner.applyLayerReframe(source, FRAME, matte([PRODUCT]), target, source, MARKS).raster)).toBe(subject);
      // Subjectless frames: no marks or no single grounded product keep main's whole-source box.
      const whole = await digest(runner.applyLayerReframe(source, FRAME, null, target, source).raster);
      expect(await digest((await execute(FRAME, [], target)).raster)).toBe(whole);
      expect(await digest((await execute(FRAME, [meta('product', 'product', grid(PRODUCT))], target)).raster)).toBe(whole);
      expect(await digest((await execute(FRAME, [meta('caption', 'text', grid(CAPTION))], target)).raster)).toBe(whole);
      console.log(`[frameMarks] ${target} identity digests spanning=${spanning} printed=${plain} subject=${subject} whole=${whole}`);
    }
    expect(reached()).toBe(before);
  });
});
