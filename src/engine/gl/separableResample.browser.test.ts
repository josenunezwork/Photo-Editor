import { startModuleBrowser } from '@/test/moduleBrowser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('resizing on the GPU and on the CPU', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser(); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it.each([
    { name: 'smaller', width: 37, height: 23 },
    { name: 'larger', width: 211, height: 140 },
    { name: 'narrower and taller', width: 40, height: 97 },
    { name: 'one axis only', width: 45, height: 71 },
  ])('gives the same pixels for photos and masks, in strips or at once ($name)', async ({ width, height }) => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async target => {
        const [{ createGL }, { Texture }, { FullscreenQuad }, { SeparableResampler }, raw, geometry, exported] = await Promise.all([
          (0, eval)('import("/src/engine/gl/context.ts")'), (0, eval)('import("/src/engine/gl/texture.ts")'),
          (0, eval)('import("/src/engine/gl/quad.ts")'), (0, eval)('import("/src/engine/gl/separableResample.ts")'),
          (0, eval)('import("/src/engine/gl/rawTextureSnapshot.ts")'), (0, eval)('import("/src/engine/documentGeometryResources.ts")'),
          (0, eval)('import("/src/lib/export/resize.ts")'),
        ]) as [typeof import('./context'), typeof import('./texture'), typeof import('./quad'), typeof import('./separableResample'), typeof import('./rawTextureSnapshot'), typeof import('@/engine/documentGeometryResources'), typeof import('@/lib/export/resize')];
        const { gl } = createGL(document.createElement('canvas'));
        const color = await (0, eval)('import("/src/lib/color/color.ts")') as typeof import('@/lib/color/color');
        const sw = 90, sh = 71;
        const texture = (w: number, h: number, float: boolean) => new Texture(gl, { width: w, height: h, internalFormat: float ? gl.RGBA16F : gl.RGBA8, format: gl.RGBA, type: float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE });
        let seed = 7;
        const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
        const bytes = Uint8Array.from({ length: sw * sh * 4 }, (_, i) => {
          const x = (i >> 2) % sw;
          return i % 4 === 3 ? (x < 30 ? 255 : x < 60 ? Math.floor(random() * 256) : 0) : Math.floor(random() * 256);
        });
        const linear = Float32Array.from(bytes, (byte, i) => i % 4 === 3 ? byte / 255 : color.srgbToLinearChannel(byte / 255));
        const resampler = new SeparableResampler(gl, new FullscreenQuad(gl), true);
        const plan = (w: number, h: number, mask: boolean) => [{ layerId: 'a', width: w, height: h, source: !mask, mask }];
        const compare = (mask: boolean, operation: import('@/lib/document/documentGeometry').DocumentGeometryOperation, window: { x: number; y: number; width: number; height: number }) => {
          const source = texture(sw, sh, !mask);
          source.uploadPixels(mask ? bytes : linear, gl.RGBA, mask ? gl.UNSIGNED_BYTE : gl.FLOAT);
          const role = mask ? 'resource-mask' as const : 'resource-color' as const;
          const snapshot = raw.captureRawTextureSnapshot(gl, source, role);
          const cpu = geometry.transformDocumentGeometryResourceBundle({ beforePlan: plan(sw, sh, mask), afterPlan: plan(target.width, target.height, mask), operation },
            { entries: [{ layerId: 'a', source: mask ? null : snapshot, mask: mask ? snapshot : null }], byteLength: snapshot.data.byteLength }, 1 << 26).entries[0]!;
          const expected = (mask ? cpu.mask : cpu.source)!.data;
          const draws = [[{ start: 0, end: target.height }], [{ start: 0, end: 9 }, { start: 9, end: target.height }]].map(strips => {
            const output = texture(target.width, target.height, !mask);
            for (const rows of strips) resampler.draw({ source, target: output, coverage: !mask, window, rows });
            return raw.captureRawTextureSnapshot(gl, output, role).data;
          });
          let worst = 0;
          for (let i = 0; i < expected.length; i += 1) {
            // Colour under nothing is unseen, and the nearest pixel may tie.
            if (!mask && expected[i | 3] === 0) continue;
            worst = Math.max(worst, Math.abs(expected[i]! - draws[0]![i]!));
          }
          return { worst, strips: draws[0]!.every((value, i) => value === draws[1]![i]) };
        };
        const whole = { x: 0, y: 0, width: sw, height: sh };
        const scale = { kind: 'scale-image' as const, width: target.width, height: target.height };
        const photo = compare(false, scale, whole), masked = compare(true, scale, whole);

        // The export's own resize of the same opaque photo, top row first.
        const opaque = bytes.slice().map((byte, i) => i % 4 === 3 ? 255 : byte);
        const reference = exported.resizeExportPixels({ width: sw, height: sh, data: opaque }, target.width, target.height).data;
        const source = texture(sw, sh, true);
        source.uploadPixels(Float32Array.from(opaque, (byte, i) => i % 4 === 3 ? 1 : color.srgbToLinearChannel(byte / 255)), gl.RGBA, gl.FLOAT);
        const output = texture(target.width, target.height, true);
        resampler.draw({ source, target: output, coverage: true, window: whole });
        const drawn = raw.captureRawTextureSnapshot(gl, output, 'resource-color').data;
        let fromExport = 0;
        reference.forEach((byte, i) => { if (i % 4 !== 3) fromExport = Math.max(fromExport, Math.abs(byte - color.linearToSrgbChannel(drawn[i]!) * 255)); });
        return { photo, masked, fromExport, error: gl.getError() };
      }, { width, height });
      expect(result.error).toBe(0);
      expect(result.photo.strips && result.masked.strips).toBe(true);
      expect(result.photo.worst).toBeLessThan(0.002);
      expect(result.masked.worst).toBeLessThanOrEqual(1);
      expect(result.fromExport).toBeLessThan(0.6);
    } finally {
      await page.close();
    }
  });

  it('draws the same after many sizes, when the table it needs is the oldest one kept', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const [{ createGL }, { Texture }, { FullscreenQuad }, { SeparableResampler }, raw] = await Promise.all([
          (0, eval)('import("/src/engine/gl/context.ts")'), (0, eval)('import("/src/engine/gl/texture.ts")'), (0, eval)('import("/src/engine/gl/quad.ts")'),
          (0, eval)('import("/src/engine/gl/separableResample.ts")'), (0, eval)('import("/src/engine/gl/rawTextureSnapshot.ts")'),
        ]) as [typeof import('./context'), typeof import('./texture'), typeof import('./quad'), typeof import('./separableResample'), typeof import('./rawTextureSnapshot')];
        const { gl } = createGL(document.createElement('canvas'));
        const texture = (width: number, height: number) => new Texture(gl, { width, height, internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, filter: gl.NEAREST, wrap: gl.CLAMP_TO_EDGE });
        const source = texture(64, 64), quad = new FullscreenQuad(gl);
        source.uploadPixels(Float32Array.from({ length: 64 * 64 * 4 }, (_, i) => (i % 4 === 3 ? 1 : (i % 97) / 97)), gl.RGBA, gl.FLOAT);
        const drawn = (resampler: InstanceType<typeof SeparableResampler>, width: number, height: number) => {
          const target = texture(width, height);
          resampler.draw({ source, target, coverage: true, window: { x: 0, y: 0, width: 64, height: 64 } });
          return raw.captureRawTextureSnapshot(gl, target, 'resource-color').data;
        };
        const used = new SeparableResampler(gl, quad, true);
        // Eight tables, the one for 10 the oldest; then 10 again, with one more that is new.
        for (const size of [10, 12, 14, 16, 18, 20, 22, 24]) drawn(used, size, size);
        const after = drawn(used, 30, 10), fresh = drawn(new SeparableResampler(gl, quad, true), 30, 10);
        return { same: after.every((value, i) => value === fresh[i]), seen: fresh.some((value, i) => i % 4 === 0 && value > 0), error: gl.getError() };
      });
      expect(result).toEqual({ same: true, seen: true, error: 0 });
    } finally {
      await page.close();
    }
  });
});
