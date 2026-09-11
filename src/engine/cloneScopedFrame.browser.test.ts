import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * F1 — native qualification for the scoped Clone frame.
 *
 * `applyCloneFrame` replaces Clone's per-sample `restoreTarget` +
 * whole-drawable `applyImage` with one scissored
 * `applyImageRegionToDrawable(..., replace: false)` against the gesture's
 * backup. Composite-mode region apply had no production caller before this
 * change — its shader program and uniforms are shared with the whole-drawable
 * paint path, but the *combination* of that program with a scissor, a
 * rect-sized paint texture and a separate source texture had never run on a
 * real GL backend. It compiles and typechecks either way; only a browser can
 * say whether it produces the same pixels.
 *
 * The claim under test is exact, not approximate: replaying a three-sample
 * clone gesture through the scoped path must leave the drawable byte-identical
 * to replaying it through the restore-and-upload path, over the WHOLE drawable
 * and not just the stroke. The fixture deliberately includes fully transparent
 * pixels carrying non-zero RGB, because `srcOver` zeroes the colour of a
 * zero-alpha destination and that is the one place the two paths could diverge
 * outside the rect.
 */
async function replayCloneGesture(page: Page) {
  return page.evaluate(async () => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const width = 128;
    const height = 96;
    const layer = layers.createRasterLayer({ id: 'clone-layer', name: 'Clone layer', width, height });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const renderer = new engine.Compositor(canvas);

    try {
      // Base content. Rows 0-15 are fully transparent but keep a strong colour:
      // straight alpha preserves it, and `srcOver` over a zero-alpha
      // destination does not — so any divergence in how the two paths treat
      // untouched pixels shows up here first.
      const base = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const index = (y * width + x) * 4;
          base[index] = (x * 7 + y * 3) % 256;
          base[index + 1] = (x * 3 + y * 11) % 256;
          base[index + 2] = (x * 13 + y * 5) % 256;
          base[index + 3] = y < 16 ? 0 : 40 + ((x + y) % 216);
        }
      }
      renderer.uploadPixelsToLayer(layer.id, width, height, base);
      if (!renderer.copyLayerTexture(layer.id, 'clone-backup')) throw new Error('backup copy refused');

      // Three cumulative dabs. Dab 1 and 2 overlap: the overlapped pixels gain
      // coverage on the later frame, which is exactly why a frame may only be
      // scoped to the CUMULATIVE footprint.
      const dabs = [
        { x: 20, y: 30, r: 9 },
        { x: 28, y: 34, r: 9 },
        { x: 70, y: 60, r: 11 },
      ];
      const coverage = new Float32Array(width * height);
      const frames: { rect: { x: number; y: number; w: number; h: number }; packed: Uint8Array; whole: Uint8Array }[] = [];
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;

      for (const dab of dabs) {
        const px0 = Math.max(0, dab.x - dab.r);
        const py0 = Math.max(0, dab.y - dab.r);
        const px1 = Math.min(width - 1, dab.x + dab.r);
        const py1 = Math.min(height - 1, dab.y + dab.r);

        for (let y = py0; y <= py1; y += 1) {
          for (let x = px0; x <= px1; x += 1) {
            const distance = Math.hypot(x - dab.x, y - dab.y);
            if (distance > dab.r) continue;
            // Monotonic: coverage only ever rises, as `stampDab` guarantees.
            coverage[y * width + x] = Math.max(coverage[y * width + x] ?? 0, 1 - distance / dab.r);
          }
        }

        x0 = Math.min(x0, px0);
        y0 = Math.min(y0, py0);
        x1 = Math.max(x1, px1);
        y1 = Math.max(y1, py1);
        const rect = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };

        // The clone sample: source RGB, alpha scaled by coverage — built once
        // whole-drawable (what the fallback uploads) and once rect-packed (what
        // the scoped path uploads), from the same coverage buffer.
        const whole = new Uint8Array(width * height * 4);
        for (let index = 0; index < coverage.length; index += 1) {
          const value = coverage[index] ?? 0;
          if (value <= 0) continue;
          whole[index * 4] = (index * 5) % 256;
          whole[index * 4 + 1] = (index * 17) % 256;
          whole[index * 4 + 2] = (index * 29) % 256;
          whole[index * 4 + 3] = Math.round(255 * value);
        }
        const pack = (r: { x: number; y: number; w: number; h: number }) => {
          const packed = new Uint8Array(r.w * r.h * 4);
          for (let row = 0; row < r.h; row += 1) {
            const start = ((r.y + row) * width + r.x) * 4;
            packed.set(whole.subarray(start, start + r.w * 4), row * r.w * 4);
          }
          return packed;
        };
        frames.push({ rect, packed: pack(rect), whole });
      }

      const opacity = 0.7;
      const read = () => Uint8Array.from(renderer.readLayerPixelsSrgb(layer)!.data);
      const same = (left: Uint8Array, right: Uint8Array) => left.length === right.length
        && left.every((value, index) => value === right[index]);

      // Reference: today's path. Begin uploads the whole drawable over the live
      // texture; every later sample restores the backup and uploads the whole
      // drawable again.
      renderer.restoreLayerTexture('clone-backup', layer.id);
      renderer.applyImageToDrawable(layer.id, 'layer', width, height, frames[0]!.whole, opacity, false);
      for (const frame of frames.slice(1)) {
        renderer.restoreLayerTexture('clone-backup', layer.id);
        renderer.applyImageToDrawable(layer.id, 'layer', width, height, frame.whole, opacity, false);
      }
      const reference = read();

      // Scoped: begin is unchanged, every later sample is one scissored
      // composite over the backup across the cumulative rect.
      const applied: boolean[] = [];
      renderer.restoreLayerTexture('clone-backup', layer.id);
      renderer.applyImageToDrawable(layer.id, 'layer', width, height, frames[0]!.whole, opacity, false);
      for (const frame of frames.slice(1)) {
        applied.push(renderer.applyImageRegionToDrawable(
          layer.id, 'layer', 'clone-backup', width, height, frame.rect, frame.packed, opacity, false,
        ));
      }
      const scoped = read();

      // The discriminator: a rect that does not cover the whole footprint whose
      // coverage moved this frame leaves those pixels holding the previous
      // frame's composite. Half the cumulative rect always clips part of the
      // newest dab, so this is the shape of every "too small a rect" mistake.
      renderer.restoreLayerTexture('clone-backup', layer.id);
      renderer.applyImageToDrawable(layer.id, 'layer', width, height, frames[0]!.whole, opacity, false);
      for (const frame of frames.slice(1)) {
        const r = { x: frame.rect.x, y: frame.rect.y, w: Math.max(1, Math.floor(frame.rect.w / 2)), h: frame.rect.h };
        const packed = new Uint8Array(r.w * r.h * 4);
        for (let row = 0; row < r.h; row += 1) {
          const start = ((r.y + row) * width + r.x) * 4;
          packed.set(frame.whole.subarray(start, start + r.w * 4), row * r.w * 4);
        }
        renderer.applyImageRegionToDrawable(layer.id, 'layer', 'clone-backup', width, height, r, packed, opacity, false);
      }
      const truncatedScoped = read();

      const last = frames[frames.length - 1]!;
      return {
        allApplied: applied.every(Boolean),
        appliedCount: applied.length,
        scopedMatchesReference: same(scoped, reference),
        truncatedRectMatchesReference: same(truncatedScoped, reference),
        // Trap 2: the compositor refuses a paint buffer whose length is not
        // exactly rect.w * rect.h * 4, and refusal is silent — a size mistake
        // would degrade to the fallback forever while every pixel stayed right.
        refusesShortBuffer: renderer.applyImageRegionToDrawable(
          layer.id, 'layer', 'clone-backup', width, height, last.rect, last.packed.subarray(0, last.packed.length - 4), opacity, false,
        ),
        refusesWholeDrawableBuffer: renderer.applyImageRegionToDrawable(
          layer.id, 'layer', 'clone-backup', width, height, last.rect, last.whole, opacity, false,
        ),
        transparentRowsDiffer: (() => {
          // Report whether the fixture's zero-alpha band actually carries the
          // colour the assertion above is meant to be sensitive to.
          let coloured = 0;
          for (let index = 0; index < 16 * width; index += 1) {
            if (base[index * 4] !== 0 || base[index * 4 + 1] !== 0) coloured += 1;
          }
          return coloured;
        })(),
        glError: gl.getError(),
      };
    } finally {
      renderer.dispose();
      canvas.remove();
    }
  });
}

describe('scoped Clone frame native qualification', () => {
  it('replays a clone gesture through the region seam byte-identically to restore-and-upload', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await replayCloneGesture(page);

        // The seam was actually taken. Without this the equality below would
        // pass on a change that silently never scoped anything.
        expect(result.appliedCount).toBe(2);
        expect(result.allApplied).toBe(true);
        expect(result.scopedMatchesReference).toBe(true);
        // Non-vacuous: the same replay over a rect that clips the newest dab
        // does NOT match, so the assertion above is discriminating.
        expect(result.truncatedRectMatchesReference).toBe(false);
        expect(result.refusesShortBuffer).toBe(false);
        expect(result.refusesWholeDrawableBuffer).toBe(false);
        expect(result.transparentRowsDiffer).toBeGreaterThan(0);
        expect(result.glError).toBe(0);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 60_000);
});
