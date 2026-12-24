import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mask8ToFloat32 } from '@/lib/platform/recoveryResourceHash';
import { recoveryRgbaToMask } from '@/ui/canvas/snapshot/snapshotEncode';

describe('recovery mask hydration boundary', () => {
  it('uploads persisted recovery masks as top-down pixels while keeping the live bridge in native rows', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/hooks/useTiledSessionRestore.ts'), 'utf8');
    const start = source.indexOf('const restoreTiledSession = useCallback');
    const end = source.indexOf('return restoreTiledSession;', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const restore = source.slice(start, end);
    expect(restore).toMatch(/maskPixels = await loadTiledRecoveryMaskFloat32\(snapshot, references\.mask\)/u);
    expect(restore).toMatch(/resources\.uploadMaskDataTopDown\(\s*layer\.id,\s*sourceSize\.w,\s*sourceSize\.h,\s*mask/u);
    const canvasView = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    expect(canvasView).toContain('uploadMask: (layerId, width, height, data) => compositor.uploadMaskData(layerId, width, height, data)');
    // The compositor's bridge first pages in lazy mask backups, then uploads in native (bottom-up) rows.
    const compositor = readFileSync(resolve(process.cwd(), 'src/engine/Compositor.ts'), 'utf8');
    const bridgeStart = compositor.indexOf('  uploadMaskData(layerId: string, width: number, height: number, data: Float32Array): Texture {');
    expect(bridgeStart).toBeGreaterThan(-1);
    const bridge = compositor.slice(bridgeStart, compositor.indexOf('\n  }\n', bridgeStart));
    expect(bridge).toContain('this.resources.uploadMaskData(layerId, width, height, data);');
    expect(bridge).not.toContain('TopDown');
  });

  it('keeps recovery coverage in its stored upper-left row order for both 8-bit and legacy RGBA8 masks', () => {
    const values = [0, 64, 255, 192, 32, 128];
    const expected = Float32Array.from(values, value => value / 255);
    expect(mask8ToFloat32(Uint8Array.from(values))).toEqual(expected);
    const rgba = Uint8Array.from(values.flatMap(value => [value, value, value, 255]));
    expect(recoveryRgbaToMask(rgba, 3, 2)).toEqual(expected);
  });

  it('decodes recovered layers with bounded pool concurrency, immediate upload/null release, and settled error cleanup', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/hooks/useTiledSessionRestore.ts'), 'utf8');
    const start = source.indexOf('const restoreTiledSession = useCallback');
    const end = source.indexOf('return restoreTiledSession;', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const restore = source.slice(start, end);

    expect(restore).toContain('Math.min(getRecoveryResourcePoolSize(), layers.length)');
    // Either upload, 16-bit or 8-bit, is followed by the release.
    expect(restore).toMatch(/uploadDeepPixelsToLayer\(layer\.id, deep\);\s*else \{\s*compositor\.uploadPixelsToLayer\(layer\.id,\s*sourceSize\.w,\s*sourceSize\.h,\s*source\);[^}]*\}\s*source = null;/u);
    expect(restore).toMatch(/compositor\.resources\.uploadMaskDataTopDown\(\s*layer\.id,\s*sourceSize\.w,\s*sourceSize\.h,\s*mask,\s*\);\s*mask = null;/u);
    expect(restore).toContain('if (firstError !== null) {');
    expect(restore).toContain('throw firstError;');
  });
});
