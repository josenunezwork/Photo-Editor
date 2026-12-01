import { describe, expect, it } from 'vitest';
import { applyLayerReframe, reframeLayerProgramPermission } from './layerProgramRunner';
import type { SelectiveCropSpec } from './layerProgramTypes';
import { renderRetainedOperationFrame } from './operationPlanRunner';
import { planSelectiveCrop } from './selectiveCrop';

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

  it('keeps a uniform backdrop opaque across a resampled padding seam', () => {
    const source = { width: 13, height: 31, data: new Uint8Array(13 * 31 * 4).fill(255) };
    const spec = { ...base, width: 16, height: 9, padding: 'auto' } as const;
    const { raster, frame } = applyLayerReframe(source, spec, null, 'preview');
    expect(frame?.crop?.padding).toEqual([255, 255, 255]);
    expect(raster.data.every(value => value === 255)).toBe(true);
  });
});
