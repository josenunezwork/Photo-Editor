import { describe, expect, it } from 'vitest';
import { applyLayerReframe, createLayerRenderCache, executeLayerProgram, reframeLayerProgramPermission } from './layerProgramRunner';
import type { LayerProgram, NormRect, PartAtlasPartMeta, SelectiveCropSpec } from './layerProgramTypes';
import { renderRetainedOperationFrame } from './operationPlanRunner';
import { groundedCropMarks, planSelectiveCrop } from './selectiveCrop';

const base = {
  kind: 'crop', width: 0, height: 0, margin: 0, padding: 'refuse',
  box: { left: 2000, top: 1000, right: 8000, bottom: 9000 },
} as const satisfies SelectiveCropSpec;

describe('selective crop geometry and retained replay', () => {
  it.each([[1000, 1000], [1200, 1500], [1600, 900]])(
    'encloses the fractional target and its relative margins at %i × %i', (width, height) => {
      const source = { width: 4031, height: 3023 };
      const box = { left: 1201, top: 4043, right: 4911, bottom: 7631 };
      const margin = 0.11;
      const geometry = planSelectiveCrop(source, { ...base, box, margin, width, height });
      expect(geometry.status).toBe('fits');
      if (!('transform' in geometry)) throw new Error(geometry.status);
      const { centerX, centerY, scale, output } = geometry.transform;
      expect(output).toEqual({ width, height });
      const dx = (box.right - box.left) * margin;
      const dy = (box.bottom - box.top) * margin;
      expect(centerX - width / (2 * scale)).toBeLessThanOrEqual((box.left - dx) * source.width / 10_000);
      expect(centerY - height / (2 * scale)).toBeLessThanOrEqual((box.top - dy) * source.height / 10_000);
      expect(centerX + width / (2 * scale)).toBeGreaterThanOrEqual((box.right + dx) * source.width / 10_000);
      expect(centerY + height / (2 * scale)).toBeGreaterThanOrEqual((box.bottom + dy) * source.height / 10_000);
    },
  );

  it('shifts a viewport to keep a subject that reaches the photo edge', () => {
    const box = { left: 6500, top: 4500, right: 10_000, bottom: 8500 };
    const geometry = planSelectiveCrop({ width: 100, height: 80 }, { ...base, box, width: 1, height: 1, native: true });
    expect(geometry).toMatchObject({
      status: 'fits', transform: { output: { width: 35, height: 35 }, centerX: 82.5, scale: 1 },
    });
  });

  it('moves a square crop past a clipped caption without growing it', () => {
    const source = { width: 100, height: 100 };
    const box = { left: 3000, top: 3500, right: 7000, bottom: 6500 };
    const caption = { left: 4900, top: 6600, right: 5800, bottom: 7700 };
    const spec = { ...base, box, width: 1, height: 1, native: true };
    expect(planSelectiveCrop(source, spec)).toMatchObject({ transform: { centerY: 50 } });
    expect(planSelectiveCrop(source, spec, [caption])).toMatchObject({
      status: 'fits', transform: { centerY: 46, output: { width: 40, height: 40 } },
    });
    expect(planSelectiveCrop(source, spec, [{ ...caption, top: 8000, bottom: 9000 }])).toEqual(planSelectiveCrop(source, spec));
  });

  it('leaves a resampling margin outside a grounded mark even when its raw box starts at the crop edge', () => {
    const width = 100, height = 100;
    const source = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    for (let y = 66; y < 77; y++) {
      for (let x = 49; x < 58; x++) source.data.set([20, 30, 50, 255], (y * width + x) * 4);
    }
    const box = { left: 3000, top: 3500, right: 7000, bottom: 6500 };
    const mark = { left: 4900, top: 6600, right: 5800, bottom: 7700 };
    const spec = { ...base, box, width: 80, height: 80 };
    const marks = groundedCropMarks([{ id: 'logo', kind: 'logo', label: 'Logo', box: mark, reliable: true,
      coverage: 1, dominantRgb: [20, 30, 50] }], source);
    const unguarded = applyLayerReframe(source, spec, null, 'preview', source, [mark]).raster;
    expect(unguarded.data.some(value => value !== 255)).toBe(true);
    const { raster, frame } = applyLayerReframe(source, spec, null, 'preview', source, marks);
    expect(raster.data.every(value => value === 255)).toBe(true);
    expect(renderRetainedOperationFrame(source, frame!.requestedSize!, frame!)).toEqual(raster);
  });

  it('includes the complete grounded mark touching the subject at preview and native Keep', async () => {
    const source = { width: 101, height: 79, data: new Uint8Array(101 * 79 * 4).fill(255) };
    const box = { left: 2000, top: 2000, right: 6000, bottom: 6000 };
    const mark = { left: 5742, top: 3900, right: 6500, bottom: 5100 };
    const parts: PartAtlasPartMeta[] = [
      { id: 'logo', kind: 'logo', reliable: true, coverage: 1, dominantRgb: [42, 62, 82], label: 'Logo', box: mark },
      { id: 'guess', kind: 'text', reliable: false, coverage: 1, dominantRgb: [0, 0, 0], label: 'Possible caption',
        box: { ...mark, right: 8500 } },
    ];
    const paint = (bounds: NormRect) => {
      for (let y = Math.floor(bounds.top * 79 / 10_000); y < Math.ceil(bounds.bottom * 79 / 10_000); y++) {
        for (let x = Math.floor(bounds.left * 101 / 10_000); x < Math.ceil(bounds.right * 101 / 10_000); x++) {
          source.data.set([42, 62, 82, 255], (y * 101 + x) * 4);
        }
      }
    };
    paint(box);
    paint(mark);
    const original = source.data.slice();
    const reframe = { ...base, box, width: 1, height: 1, native: true };
    const program: LayerProgram = {
      programId: 'grounded-crop', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [], post: [], queries: [], attempts: [], intent: [], reframe,
    };
    const cache = createLayerRenderCache();
    const render = (parts: readonly PartAtlasPartMeta[]) => executeLayerProgram({
      program, cache, target: 'preview', workingSource: source,
      atlas: { workingSize: source, nativeSize: source, getMask: () => null, isReliable: () => true,
        listPicks: () => [], listParts: () => [], listPartMeta: () => parts },
      resolveMatte: () => { throw new Error('Unexpected matte'); },
      runSource: () => { throw new Error('Unexpected Source'); },
    });
    expect(groundedCropMarks(parts, source)).toEqual([{ left: 5642, top: 3773, right: 6600, bottom: 5227 }]);
    expect((await render([])).raster).toMatchObject({ width: 41, height: 41 });
    const preview = await render(parts);
    expect(preview.raster).toMatchObject({ width: 47, height: 47 });
    const frame = preview.reframeFrame!;
    const keep = renderRetainedOperationFrame(source, frame.requestedSize!, frame);
    const { centerX, centerY } = frame.crop!.transform;
    const left = centerX - 23.5;
    const top = centerY - 23.5;
    expect(left).toBe(20);
    expect(left + keep.width).toBe(67);
    const expected = new Uint8Array(47 * 47 * 4);
    for (let row = 0; row < 47; row++) {
      const offset = ((row + top) * source.width + left) * 4;
      expected.set(original.subarray(offset, offset + 47 * 4), row * 47 * 4);
    }
    expect(preview.raster.data).toEqual(expected);
    expect(keep.data).toEqual(expected);
    expect(source.data).toEqual(original);
  });

  it('returns a separate refusal for an oversized output', () => {
    expect(planSelectiveCrop({ width: 800, height: 600 },
      { ...base, width: 16_384, height: 16_384 })).toEqual({ status: 'too-large' });
  });

  it('refuses an impossible crop or pads only the exterior with the existing backdrop', () => {
    const source = { width: 10, height: 10, data: new Uint8Array(400) };
    for (let p = 0; p < source.data.length; p += 4) source.data.set([25, 66, 99, 255], p);
    source.data.set([235, 41, 9, 117], (4 * 10 + 4) * 4);
    const spec = { ...base, width: 16, height: 9, native: true } as const;
    expect(planSelectiveCrop(source, spec)).toEqual({ status: 'cannot-fit' });
    expect(() => applyLayerReframe(source, spec, null, 'preview')).toThrow(/allow padding/i);
    const { raster, frame } = applyLayerReframe(source, { ...spec, padding: 'auto' }, null, 'preview');
    expect(frame?.crop?.padding).toEqual([25, 66, 99]);
    expect(raster).toMatchObject({ width: 16, height: 9 });
    expect(raster.data.slice(0, 4)).toEqual(Uint8Array.of(25, 66, 99, 255));
    const { centerX, centerY } = frame!.crop!.transform;
    const outputX = 4 - (centerX - raster.width / 2), outputY = 4 - (centerY - raster.height / 2);
    const offset = (outputY * raster.width + outputX) * 4;
    expect(raster.data.slice(offset, offset + 4)).toEqual(Uint8Array.of(235, 41, 9, 117));
    expect(renderRetainedOperationFrame(source, frame!.requestedSize!, frame!)).toEqual(raster);
  });

  it('copies every source byte at unit scale and respects a touching same-colour neighbour', () => {
    const source = { width: 8, height: 4, data: new Uint8Array(128).fill(255) };
    for (let y = 1; y <= 2; y++) {
      for (let x = 2; x <= 4; x++) source.data.set([12, 34, 56, 255], (y * source.width + x) * 4);
    }
    source.data.set([91, 27, 143, 0], (1 * source.width + 2) * 4);
    const original = source.data.slice();
    const spec = { ...base, box: { left: 2500, top: 2500, right: 5000, bottom: 7500 } };
    const { raster: preview, frame } = applyLayerReframe(source, spec, null, 'preview');
    const output = frame!.requestedSize!;
    const keep = renderRetainedOperationFrame(source, output, frame!);
    const expected = new Uint8Array([...original.slice(40, 48), ...original.slice(72, 80)]);
    expect(preview).toEqual({ width: 2, height: 2, data: expected });
    expect(keep).toEqual(preview);
    expect(source.data).toEqual(original);
    const permission = new Uint8Array(8 * 4);
    permission[1 * source.width + 4] = 255;
    expect(reframeLayerProgramPermission({ alpha: permission, size: source }, frame!, output, true)?.alpha)
      .toEqual(new Uint8Array(4));
  });

  it('continues a noisy gradient only outside the photo at preview and native Keep', () => {
    const width = 96, height = 137;
    const source = { width, height, data: new Uint8Array(width * height * 4) };
    const subject = { left: 3200, top: 0, right: 6800, bottom: 10_000 };
    const label = { left: 0, top: 4300, right: 650, bottom: 5500 };
    const trend = (x: number, y: number) => 90 + 0.32 * x + 0.21 * y;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const grain = ((Math.imul(x + 17, 1979339339) ^ Math.imul(y + 9, 1820609017)) >>> 0) % 7 - 3;
        const value = Math.round(trend(x, y) + grain);
        source.data.set(x <= 6 && y >= 58 && y <= 74 || x >= 32 && x <= 64
          ? [20, 30, 50, 255] : [value, value + 8, value + 16, 255], (y * width + x) * 4);
      }
    }
    const spec = { ...base, box: subject, width: 1, height: 1, native: true, padding: 'auto' } as const;
    const { raster: preview, frame } = applyLayerReframe(source, spec, null, 'preview', source, [label]);
    const keep = renderRetainedOperationFrame(source, frame!.requestedSize!, frame!);
    expect(keep).toEqual(preview);
    expect(frame?.crop?.backdrop?.marks).toEqual([label]);
    const left = frame!.crop!.transform.centerX - keep.width / 2;
    const residuals: number[] = [];
    let oldError = 0;
    for (let y = 0; y < height; y++) {
      const begin = (y * keep.width - left) * 4;
      expect(keep.data.subarray(begin, begin + width * 4))
        .toEqual(source.data.subarray(y * width * 4, (y + 1) * width * 4));
      for (let col = 0; col < keep.width; col++) {
        const x = col + left;
        if (x >= 0 && x < width) continue;
        const datum = (y * keep.width + col) * 4;
        const value = keep.data[datum]!;
        residuals.push(value - trend(x, y));
        oldError += (frame!.crop!.padding![0] - trend(x, y)) ** 2;
        expect(keep.data[datum + 3]).toBe(255);
      }
    }
    const error = residuals.reduce((sum, value) => sum + value ** 2, 0);
    expect(error).toBeLessThan(oldError / 10);
    expect(Math.sqrt(error / residuals.length)).toBeGreaterThan(1);
    expect(Math.sqrt(error / residuals.length)).toBeLessThan(5);
    const solid = applyLayerReframe(source, { ...spec, padding: [11, 31, 51] }, null, 'native-keep').raster;
    expect(solid.data.slice(0, 4)).toEqual(Uint8Array.of(11, 31, 51, 255));
  });

  it('does not amplify a shallow edge ripple into stripes across wide padding', () => {
    const width = 120, height = 240;
    const source = { width, height, data: new Uint8Array(width * height * 4) };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const ripple = x <= 12 ? 15 * x / 12 * Math.sin(y * 2 * Math.PI / 13) : 0;
        const value = 180 + Math.round(ripple);
        source.data.set([value, value, value, 255], (y * width + x) * 4);
      }
    }
    const spec = { ...base, box: { left: 3000, top: 0, right: 7000, bottom: 10_000 },
      padding: 'auto', width: 1, height: 1, native: true } as const;
    const { raster, frame } = applyLayerReframe(source, spec, null, 'preview');
    const left = frame!.crop!.transform.centerX - raster.width / 2;
    const farColumn = -left - 50;
    expect(farColumn).toBeGreaterThanOrEqual(0);
    let averageSquareError = 0;
    for (let y = 24; y < height - 24; y++) {
      const value = raster.data[(y * raster.width + farColumn) * 4]!;
      averageSquareError += (value - 180) ** 2 / (height - 48);
    }
    expect(Math.sqrt(averageSquareError)).toBeLessThan(7);
  });

  it('keeps a uniform backdrop opaque across a resampled padding seam', () => {
    const source = { width: 13, height: 31, data: new Uint8Array(13 * 31 * 4).fill(255) };
    const spec = { ...base, width: 16, height: 9, padding: 'auto' } as const;
    const { raster, frame } = applyLayerReframe(source, spec, null, 'preview');
    expect(frame?.crop?.padding).toEqual([255, 255, 255]);
    expect(raster.data.every(value => value === 255)).toBe(true);
  });
});
