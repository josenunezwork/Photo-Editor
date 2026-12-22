import { startModuleBrowser } from '@/test/moduleBrowser';
import { expect, it } from 'vitest';

/** Composites a photo before and after the canvas grows, on the real compositor. */
it('reveals hidden pixels exactly, and turns the photo onto a larger see-through canvas', async () => {
  const host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await host.browser.newPage();
    await page.goto(host.url);
    const result = await page.evaluate(async () => {
      const [{ Compositor }, docs, layers, geometry, frames] = await Promise.all([
        (0, eval)('import("/src/engine/Compositor.ts")'),
        (0, eval)('import("/src/model/Document.ts")'),
        (0, eval)('import("/src/model/Layer.ts")'),
        (0, eval)('import("/src/lib/document/documentGeometry.ts")'),
        (0, eval)('import("/src/lib/document/pastEdgesFrame.ts")'),
      ]) as [
        typeof import('./Compositor'),
        typeof import('@/model/Document'),
        typeof import('@/model/Layer'),
        typeof import('@/lib/document/documentGeometry'),
        typeof import('@/lib/document/pastEdgesFrame'),
      ];
      const [width, height] = [40, 24];
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
      if (!gl) throw new Error('WebGL2 unavailable');
      const renderer = new Compositor(canvas);
      try {
        // Smooth ramps, so a turned pixel can be compared with where it came from.
        const data = new Uint8Array(width * height * 4);
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([x * 6, y * 10, 120, 255], (y * width + x) * 4);
        const photo = layers.createRasterLayer({ height, id: 'photo', name: 'Photo', width });
        renderer.uploadPixelsToLayer(photo.id, width, height, data);
        const before = docs.createDocument({ height, id: 'doc', layers: [photo], name: 'Doc', width });
        const after = (source: typeof before, operation: Parameters<typeof geometry.planDocumentGeometry>[1]) => {
          const plan = geometry.planDocumentGeometry(source, operation);
          if (plan.kind !== 'planned') throw new Error(plan.kind);
          return plan.after;
        };
        const read = (target: typeof before) => { renderer.invalidate(); return Array.from(renderer.readCompositePixelsSrgb(target).data); };
        const cropped = after(before, { height: 9, kind: 'crop', width: 11, x: 13, y: 7 });
        const revealed = after(cropped, frames.revealAllOperation(cropped)!);
        const turned = after(before, frames.turnCanvasOperation(before, 30)!);
        return { original: read(before), revealed: read(revealed), size: [turned.width, turned.height], turned: read(turned) };
      } finally {
        renderer.dispose();
      }
    });
    expect(result.revealed).toEqual(result.original);

    const [width, height] = result.size as [number, number];
    expect([width, height]).toEqual([48, 42]);
    const at = (x: number, y: number) => result.turned.slice((y * width + x) * 4, (y * width + x) * 4 + 4);
    expect([at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)].map((pixel) => pixel[3])).toEqual([0, 0, 0, 0]);
    const [cosine, sine] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    for (const [fromX, fromY] of [[-14, -6], [14, -6], [-14, 6], [14, 6], [0, 0]] as const) {
      const pixel = at(Math.floor(width / 2 + fromX * cosine - fromY * sine), Math.floor(height / 2 + fromX * sine + fromY * cosine));
      expect(pixel[3]).toBe(255);
      expect(Math.abs(pixel[0]! - (20 + fromX - 0.5) * 6)).toBeLessThanOrEqual(8);
      expect(Math.abs(pixel[1]! - (12 + fromY - 0.5) * 10)).toBeLessThanOrEqual(12);
    }
    await page.close();
  } finally {
    await host.close();
  }
}, 60_000);
