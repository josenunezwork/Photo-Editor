import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mask8ToFloat32 } from '@/lib/platform/recoveryResourceHash';
import { recoveryRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';

describe('recovery mask hydration boundary', () => {
  it('uploads persisted recovery masks as top-down pixels while keeping the live bridge in native rows', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const start = source.indexOf('const restoreTiledSession = useCallback');
    const end = source.indexOf('const restoreSessions = useCallback', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const restore = source.slice(start, end);
    expect(restore).toMatch(/maskPixels = await loadTiledRecoveryMaskFloat32\(snapshot, references\.mask\)/u);
    expect(restore).toMatch(/resources\.uploadMaskDataTopDown\(\s*layer\.id,\s*sourceSize\.w,\s*sourceSize\.h,\s*mask/u);
    expect(source).toContain('uploadMask: (layerId, width, height, data) => compositor.resources.uploadMaskData(layerId, width, height, data)');
  });

  it('keeps recovery coverage in its stored upper-left row order for both 8-bit and legacy RGBA8 masks', () => {
    const values = [0, 64, 255, 192, 32, 128];
    const expected = Float32Array.from(values, value => value / 255);
    expect(mask8ToFloat32(Uint8Array.from(values))).toEqual(expected);
    const rgba = Uint8Array.from(values.flatMap(value => [value, value, value, 255]));
    expect(recoveryRgbaToMask(rgba, 3, 2)).toEqual(expected);
  });
});
