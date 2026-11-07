import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recoveryRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';

describe('recovery mask hydration boundary', () => {
  it('uploads persisted recovery masks as top-down pixels while keeping the live bridge in native rows', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const start = source.indexOf('const restoreTiledSession = useCallback');
    const end = source.indexOf('const restoreSessions = useCallback', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const restore = source.slice(start, end);
    expect(restore).toMatch(/mask = recoveryRgbaToMask\(pixels\.data, pixels\.width, pixels\.height\)/u);
    expect(restore).toMatch(/resources\.uploadMaskDataTopDown\(\s*loaded\.layer\.id,\s*sourceSize\.w,\s*sourceSize\.h,\s*loaded\.mask/u);
    expect(source).toContain('uploadMask: (layerId, width, height, data) => compositor.resources.uploadMaskData(layerId, width, height, data)');
  });

  it('keeps recovery coverage in its stored upper-left row order', () => {
    const values = [0, 64, 255, 192, 32, 128];
    const rgba = Uint8Array.from(values.flatMap(value => [value, value, value, 255]));
    expect(recoveryRgbaToMask(rgba, 3, 2)).toEqual(Float32Array.from(values, value => value / 255));
  });
});
