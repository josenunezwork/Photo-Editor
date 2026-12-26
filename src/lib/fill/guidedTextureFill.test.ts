import { afterEach, describe, expect, it } from 'vitest';
import {
  declineMiganModelForToday,
  miganModelAllowed,
  miganModelDeclinedToday,
  rememberMiganModelYes,
  resetMiganModelChoiceForTests,
  withdrawMiganModelYes,
} from '@/lib/segmentation/miganModelChoice';
import {
  askForInpaintModel,
  promptInpaintModelConsent,
} from '@/lib/shell/inpaintModelRequest';
import { holeTouchesStayingPersonFromLogits } from '@/ui/canvas/segmentation-lazy/miganPersonGuard';
import { analyzeHoleForGuidedFill } from './guidedFillPolicy';
import { alignGuideToBoundary, fillGuidedTexture, miganContextRect } from './guidedTextureFill';
import { FILL_HOLE, FILL_KNOWN } from './textureFill';

function makeRegion(
  w: number,
  h: number,
  paint: (x: number, y: number) => [number, number, number, number],
  inHole: (x: number, y: number) => boolean,
) {
  const pixels = new Uint8ClampedArray(w * h * 4);
  const state = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = y * w + x;
      const [r, g, b, a] = paint(x, y);
      pixels[p * 4] = r;
      pixels[p * 4 + 1] = g;
      pixels[p * 4 + 2] = b;
      pixels[p * 4 + 3] = a;
      state[p] = inHole(x, y) ? FILL_HOLE : FILL_KNOWN;
    }
  }
  return { pixels, state };
}

describe('guided fill routing policy', () => {
  it('keeps small holes, narrow scratches, and plain single-tone surrounds on classical fill', () => {
    const structured = (x: number, y: number): [number, number, number, number] =>
      y < 200 ? [50 + (x % 30), 140, 80, 255] : [220, 210, 190 - (y % 25), 255];

    const small = makeRegion(400, 400, structured, (x, y) => x >= 150 && x < 250 && y >= 150 && y < 250);
    expect(analyzeHoleForGuidedFill(400, 400, small.pixels, small.state).useGuided).toBe(false);

    const scratch = makeRegion(1200, 300, structured, (x, y) => x >= 100 && x < 1100 && y >= 130 && y < 170);
    expect(analyzeHoleForGuidedFill(1200, 300, scratch.pixels, scratch.state)).toMatchObject({
      useGuided: false,
      reason: 'too-narrow',
    });

    const plain = makeRegion(500, 500, () => [180, 182, 185, 255], (x, y) => x >= 120 && x < 340 && y >= 120 && y < 340);
    expect(analyzeHoleForGuidedFill(500, 500, plain.pixels, plain.state)).toMatchObject({
      useGuided: false,
      reason: 'even-ground',
    });
  });

  it('selects guided fill for large holes crossing structured multi-surface surrounds', () => {
    const twoSurfaces = (x: number, y: number): [number, number, number, number] =>
      y < 250 ? [65 + ((x * 7) % 24), 115, 75, 255] : [215, 200, 175 + ((x + y) % 18), 255];
    const large = makeRegion(500, 500, twoSurfaces, (x, y) => x >= 130 && x < 370 && y >= 150 && y < 350);
    const decision = analyzeHoleForGuidedFill(500, 500, large.pixels, large.state);
    expect(decision.useGuided).toBe(true);
    expect(decision.reason).toBe('use-guided');
    expect(decision.ringColorStd).toBeGreaterThanOrEqual(24);
  });
});

describe('staying-person protection guard', () => {
  const preprocess = {
    kind: 'rgba8-aspect-fit-letterbox-256-v1' as const,
    sourceWidth: 256,
    sourceHeight: 256,
    resizedWidth: 256,
    resizedHeight: 256,
    padLeft: 0,
    padTop: 0,
    scale: 1,
  };

  function logitsWithPerson(inFace: (x: number, y: number) => boolean, inBody: (x: number, y: number) => boolean): Float32Array {
    const logits = new Float32Array(256 * 256 * 6);
    for (let y = 0; y < 256; y += 1) {
      for (let x = 0; x < 256; x += 1) {
        const off = (y * 256 + x) * 6;
        if (inFace(x, y)) {
          logits[off] = -4;
          logits[off + 3] = 5; // face-skin
        } else if (inBody(x, y)) {
          logits[off] = -4;
          logits[off + 4] = 5; // clothes
        } else {
          logits[off] = 5; // background
        }
      }
    }
    return logits;
  }

  it('blocks guided fill when the hole touches a staying face or a staying body', () => {
    const logits = logitsWithPerson(
      (x, y) => x >= 90 && x < 160 && y >= 40 && y < 110,
      (x, y) => x >= 70 && x < 180 && y >= 110 && y < 230,
    );
    // Hole overlapping right cheek & background (face stays on the left)
    const touchesFace = new Uint8Array(256 * 256);
    for (let y = 50; y < 110; y += 1) for (let x = 130; x < 210; x += 1) touchesFace[y * 256 + x] = FILL_HOLE;
    expect(holeTouchesStayingPersonFromLogits(logits, preprocess, touchesFace, 256, 256)).toBe(true);

    // Hole touching shoulder/clothes below a staying face
    const touchesBody = new Uint8Array(256 * 256);
    for (let y = 130; y < 210; y += 1) for (let x = 150; x < 230; x += 1) touchesBody[y * 256 + x] = FILL_HOLE;
    expect(holeTouchesStayingPersonFromLogits(logits, preprocess, touchesBody, 256, 256)).toBe(true);

    // Hole touching a headless clothed torso (face cropped out on a high-MP photo)
    const headlessClothes = logitsWithPerson(
      () => false,
      (x, y) => x >= 70 && x < 180 && y >= 20 && y < 140,
    );
    const touchesClothedBody = new Uint8Array(256 * 256);
    for (let y = 110; y < 200; y += 1) for (let x = 90; x < 170; x += 1) touchesClothedBody[y * 256 + x] = FILL_HOLE;
    expect(holeTouchesStayingPersonFromLogits(headlessClothes, preprocess, touchesClothedBody, 256, 256)).toBe(true);
  });

  it('allows guided fill when removing a standalone person completely inside the hole or when no person is present', () => {
    const logits = logitsWithPerson(
      (x, y) => x >= 100 && x < 140 && y >= 70 && y < 110,
      (x, y) => x >= 95 && x < 145 && y >= 110 && y < 190,
    );
    // Hole completely covers the person (nothing of them stays outside the hole)
    const coversWholePerson = new Uint8Array(256 * 256);
    for (let y = 60; y < 200; y += 1) for (let x = 85; x < 155; x += 1) coversWholePerson[y * 256 + x] = FILL_HOLE;
    expect(holeTouchesStayingPersonFromLogits(logits, preprocess, coversWholePerson, 256, 256)).toBe(false);

    // Background-only scene
    const emptyLogits = logitsWithPerson(() => false, () => false);
    expect(holeTouchesStayingPersonFromLogits(emptyLogits, preprocess, coversWholePerson, 256, 256)).toBe(false);
  });
});

describe('guided texture fill pixel lock and determinism', () => {
  it('writes only hole RGB pixels, preserves alpha everywhere, and is deterministic for a fixed seed', () => {
    const w = 96, h = 96;
    const { pixels, state } = makeRegion(
      w,
      h,
      (x, y) => y < 48 ? [70 + ((x * 5) % 20), 120, 85, 255] : [205, 195, 175 + ((x + y) % 15), 255],
      (x, y) => x >= 32 && x < 64 && y >= 32 && y < 64,
    );
    // Corrupt hole pixels to bright magenta in original to ensure guide replaces them cleanly
    for (let i = 0; i < state.length; i += 1) {
      if (state[i] === FILL_HOLE) {
        pixels[i * 4] = 255;
        pixels[i * 4 + 1] = 0;
        pixels[i * 4 + 2] = 255;
      }
    }
    const ctx = miganContextRect(w, h, 32, 32, 64, 64);
    const guideCrop = new Uint8Array(ctx.w * ctx.h * 4);
    for (let y = 0; y < ctx.h; y += 1) {
      for (let x = 0; x < ctx.w; x += 1) {
        const o = (y * ctx.w + x) * 4;
        const gy = ctx.y + y;
        guideCrop[o] = gy < 48 ? 78 : 208;
        guideCrop[o + 1] = gy < 48 ? 120 : 196;
        guideCrop[o + 2] = gy < 48 ? 85 : 180;
        guideCrop[o + 3] = 255;
      }
    }
    const aligned = alignGuideToBoundary(pixels, guideCrop, ctx, state, w, h, 32, 32, 64, 64, null);
    const out1 = fillGuidedTexture({ width: w, height: h, data: pixels }, aligned, state, { seed: 42 })!;
    const out2 = fillGuidedTexture({ width: w, height: h, data: pixels }, aligned, state, { seed: 42 })!;
    expect(out1).toEqual(out2);

    // Zero outside-hole mutations and preserved alpha
    for (let i = 0; i < state.length; i += 1) {
      expect(out1[i * 4 + 3]).toBe(pixels[i * 4 + 3]);
      if (state[i] !== FILL_HOLE) {
        expect(out1[i * 4]).toBe(pixels[i * 4]);
        expect(out1[i * 4 + 1]).toBe(pixels[i * 4 + 1]);
        expect(out1[i * 4 + 2]).toBe(pixels[i * 4 + 2]);
      } else {
        // Magenta hole ink must be gone
        expect(out1[i * 4]! - out1[i * 4 + 1]!).toBeLessThan(120);
      }
    }
  });

  it('excludes unrelated foreground objects far from the hole surround', () => {
    const w = 128, h = 128;
    // Uniform cream rug with an unrelated bright blue object in the top strip far from the hole.
    const { pixels, state } = makeRegion(
      w,
      h,
      (x, y) => (y >= 8 && y < 32 && x >= 32 && x < 96) ? [30, 80, 220, 255] : [220, 210, 195, 255],
      (x, y) => x >= 44 && x < 84 && y >= 72 && y < 108,
    );
    // Even if the guide dips cooler inside the hole, surround filtering must keep the blue foreground object out.
    const guide = new Uint8ClampedArray(pixels);
    for (let i = 0; i < state.length; i += 1) {
      if (state[i] === FILL_HOLE) {
        guide[i * 4] = 80;
        guide[i * 4 + 1] = 110;
        guide[i * 4 + 2] = 200;
      }
    }
    const out = fillGuidedTexture({ width: w, height: h, data: pixels }, guide, state, { seed: 7 })!;
    for (let i = 0; i < state.length; i += 1) {
      if (state[i] === FILL_HOLE) {
        // Must come from the warm cream rug (R > B), never the unrelated blue object (B >> R).
        expect(out[i * 4]!).toBeGreaterThan(out[i * 4 + 2]!);
      }
    }
  });

  it('keeps woven surround texture instead of replacing it with a distant flat wall of the same mean colour', () => {
    const w = 160, h = 160;
    // Top half: flat smooth wall at (200, 195, 185). Bottom half: woven rug at mean (200, 195, 185) with +-24 weave.
    const { pixels, state } = makeRegion(
      w,
      h,
      (x, y) => {
        if (y < 76) return [200, 195, 185, 255];
        const weave = ((x & 2) === 0 ? 1 : -1) * ((y & 2) === 0 ? 22 : -18);
        return [200 + weave, 195 + weave, 185 + weave, 255];
      },
      (x, y) => x >= 56 && x < 104 && y >= 96 && y < 140,
    );
    // Smooth MI-GAN guide inside the rug hole has the exact flat mean (200, 195, 185).
    const guide = new Uint8ClampedArray(pixels);
    for (let i = 0; i < state.length; i += 1) {
      if (state[i] === FILL_HOLE) {
        guide[i * 4] = 200;
        guide[i * 4 + 1] = 195;
        guide[i * 4 + 2] = 185;
      }
    }
    const out = fillGuidedTexture({ width: w, height: h, data: pixels }, guide, state, { seed: 11 })!;
    // Measure texture gradient inside the interior of the filled hole: must stay woven, never flat zero-gradient wall.
    let gradSum = 0;
    let count = 0;
    for (let y = 100; y < 136; y += 1) {
      for (let x = 60; x < 100; x += 1) {
        const p = (y * w + x) * 4;
        const pr = (y * w + x + 1) * 4;
        const pd = ((y + 1) * w + x) * 4;
        gradSum += Math.abs(out[pr]! - out[p]!) + Math.abs(out[pd]! - out[p]!);
        count += 1;
      }
    }
    expect(gradSum / count).toBeGreaterThan(10);
  });
});

describe('MI-GAN model consent and same-day refusal memory', () => {
  afterEach(() => {
    askForInpaintModel(null);
    resetMiganModelChoiceForTests();
  });

  it('settles any prior pending consent prompt instead of stranding it', async () => {
    const first = promptInpaintModelConsent(new AbortController().signal, 'ask');
    const secondController = new AbortController();
    const second = promptInpaintModelConsent(secondController.signal, 'ask');
    expect(await first).toBe('cancelled');
    secondController.abort();
    expect(await second).toBe('cancelled');
  });

  it('defaults to not allowed, remembers Not Now for the rest of that day only, and clears on Download', () => {
    const day1 = new Date(2026, 11, 26, 10, 0, 0);
    const laterDay1 = new Date(2026, 11, 26, 23, 30, 0);
    const day2 = new Date(2026, 11, 27, 0, 5, 0);

    expect(miganModelAllowed()).toBe(false);
    expect(miganModelDeclinedToday(day1)).toBe(false);

    declineMiganModelForToday(day1);
    expect(miganModelAllowed()).toBe(false);
    expect(miganModelDeclinedToday(laterDay1)).toBe(true);
    expect(miganModelDeclinedToday(day2)).toBe(false);

    rememberMiganModelYes();
    expect(miganModelAllowed()).toBe(true);
    expect(miganModelDeclinedToday(laterDay1)).toBe(false);

    withdrawMiganModelYes();
    expect(miganModelAllowed()).toBe(false);
  });
});
