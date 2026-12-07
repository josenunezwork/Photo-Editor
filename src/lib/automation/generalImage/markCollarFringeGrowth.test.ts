import { describe, expect, it } from 'vitest';
import { growMatteOverFringe } from './markCollarRepair';
import { MIN_RESIDUE_PIXELS } from './markResidue';

const W = 96, H = 96;

/** A red sticker (radius 14) on a white box; the detector matte stops two pixels short (radius 12). */
function stickerScene(options: { neighbour?: boolean } = {}) {
  const data = new Uint8Array(W * H * 4);
  const matte = new Uint8Array(W * H);
  const sticker = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const d = Math.hypot(x - 40, y - 48);
      let colour = [236, 234, 230];
      if (d <= 14) { colour = [204, 28, 36]; sticker[i] = 1; }
      // White lettering inside the sticker keeps the core from being one flat colour.
      if (d <= 8 && y >= 46 && y <= 50) colour = [245, 245, 245];
      // A red product touching the sticker's right edge.
      if (options.neighbour && x >= 54) colour = [200, 30, 40];
      data.set([...colour, 255], i * 4);
      if (d <= 12) matte[i] = 255;
    }
  }
  return { source: { width: W, height: H, data }, matte, sticker };
}

const count = (mask: Uint8Array) => mask.reduce((sum, v) => sum + (v >= 128 ? 1 : 0), 0);

describe('growMatteOverFringe', () => {
  it('grows a short matte over the red rim until the ring residue is at most the residue threshold', () => {
    const { source, matte, sticker } = stickerScene();
    const growth = growMatteOverFringe({ source, matte, residueThreshold: MIN_RESIDUE_PIXELS });
    expect(growth).not.toBeNull();
    expect(growth!.ringResidueBefore).toBeGreaterThan(MIN_RESIDUE_PIXELS);
    expect(growth!.ringResidueAfter).toBeLessThanOrEqual(MIN_RESIDUE_PIXELS);
    // Every added pixel is sticker or the one-pixel solid margin just beyond it.
    for (let i = 0; i < matte.length; i++) {
      if (growth!.alpha[i]! >= 128 && !sticker[i]) expect(Math.hypot(i % W - 40, Math.floor(i / W) - 48)).toBeLessThan(16);
    }
    expect(count(growth!.alpha)).toBeGreaterThan(count(matte));
    // The core is kept byte for byte.
    for (let i = 0; i < matte.length; i++) if (matte[i]) expect(growth!.alpha[i]).toBe(matte[i]);
  });

  it('never takes a same-coloured neighbour touching the sticker', () => {
    const { source, matte } = stickerScene({ neighbour: true });
    const growth = growMatteOverFringe({ source, matte, residueThreshold: MIN_RESIDUE_PIXELS });
    for (let i = 0; i < matte.length; i++) if (i % W >= 54) expect(growth?.alpha[i] ?? 0).toBe(0);
  });

  it('never grows into a protected object, and still grows the free side of the rim', () => {
    const { source, matte, sticker } = stickerScene();
    const protectedMask = new Uint8Array(W * H);
    // The right half of the rim belongs to a protected part.
    for (let i = 0; i < protectedMask.length; i++) if (sticker[i] && !matte[i] && i % W > 40) protectedMask[i] = 255;
    const growth = growMatteOverFringe({ source, matte, protectedMask, residueThreshold: MIN_RESIDUE_PIXELS });
    expect(growth).not.toBeNull();
    for (let i = 0; i < protectedMask.length; i++) if (protectedMask[i]) expect(growth!.alpha[i]).toBe(0);
    // The free (left) half of the rim settles and is grown.
    let freeRim = 0, freeGrown = 0;
    for (let i = 0; i < matte.length; i++) {
      if (!sticker[i] || matte[i] || i % W >= 32) continue;
      freeRim++;
      if (growth!.alpha[i] === 255) freeGrown++;
    }
    expect(freeGrown).toBe(freeRim);
  });

  it('stays inside the admitted bound', () => {
    const { source, matte } = stickerScene();
    const bound = new Uint8Array(W * H);
    for (let i = 0; i < bound.length; i++) if (Math.hypot(i % W - 40, Math.floor(i / W) - 48) <= 13) bound[i] = 255;
    const growth = growMatteOverFringe({ source, matte, bound, residueThreshold: MIN_RESIDUE_PIXELS });
    if (growth) for (let i = 0; i < bound.length; i++) if (!bound[i]) expect(growth.alpha[i]).toBe(0);
  });

  it('grows the free sides of a sticker whose other side touches a same-coloured neighbour', () => {
    const { source, matte, sticker } = stickerScene({ neighbour: true });
    const growth = growMatteOverFringe({ source, matte, residueThreshold: MIN_RESIDUE_PIXELS });
    expect(growth).not.toBeNull();
    for (let i = 0; i < matte.length; i++) if (i % W >= 54) expect(growth!.alpha[i]).toBe(0);
    let leftRim = 0, leftGrown = 0;
    for (let i = 0; i < matte.length; i++) {
      if (!sticker[i] || matte[i] || i % W >= 34) continue;
      leftRim++;
      if (growth!.alpha[i] === 255) leftGrown++;
    }
    expect(leftGrown).toBe(leftRim);
  });

  it('matches each part of a two-coloured object against its own local rim colour', () => {
    const data = new Uint8Array(W * H * 4);
    const matte = new Uint8Array(W * H);
    const disc = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const d = Math.hypot(x - 40, y - 48);
        let colour = (x + y) % 7 < 3 ? [120, 78, 44] : [132, 86, 50];
        if (d <= 14) { colour = x < 40 ? [204, 28, 36] : [238, 238, 236]; disc[i] = 1; }
        data.set([...colour, 255], i * 4);
        if (d <= 12) matte[i] = 255;
      }
    }
    const growth = growMatteOverFringe({ source: { width: W, height: H, data }, matte, residueThreshold: MIN_RESIDUE_PIXELS });
    expect(growth).not.toBeNull();
    let redRim = 0, redGrown = 0;
    for (let i = 0; i < matte.length; i++) {
      if (!disc[i] || matte[i] || i % W >= 36) continue;
      redRim++;
      if (growth!.alpha[i] === 255) redGrown++;
    }
    expect(redGrown).toBe(redRim);
    for (let i = 0; i < matte.length; i++) {
      if (growth!.alpha[i]! >= 128) expect(Math.hypot(i % W - 40, Math.floor(i / W) - 48)).toBeLessThan(16.5);
    }
  });

  it('leaves a matte that already covers the object unchanged', () => {
    const { source } = stickerScene();
    const full = new Uint8Array(W * H);
    for (let i = 0; i < full.length; i++) if (Math.hypot(i % W - 40, Math.floor(i / W) - 48) <= 14.5) full[i] = 255;
    expect(growMatteOverFringe({ source, matte: full, residueThreshold: MIN_RESIDUE_PIXELS })).toBeNull();
  });

  it('grows a thin white cable matte over its fringe on wood', () => {
    const data = new Uint8Array(W * H * 4);
    const matte = new Uint8Array(W * H);
    const cable = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const off = Math.abs(x - 20 - y * 0.5);
        const wood = (x + y) % 7 < 3 ? [120, 78, 44] : [132, 86, 50];
        const colour = off <= 3.5 ? [238, 238, 236] : wood;
        if (off <= 3.5) cable[i] = 1;
        if (off <= 1.5) matte[i] = 255;
        data.set([...colour, 255], i * 4);
      }
    }
    const growth = growMatteOverFringe({ source: { width: W, height: H, data }, matte, residueThreshold: MIN_RESIDUE_PIXELS });
    expect(growth).not.toBeNull();
    expect(growth!.ringResidueAfter).toBeLessThanOrEqual(MIN_RESIDUE_PIXELS);
    for (let i = 0; i < matte.length; i++) {
      if (growth!.alpha[i]! >= 128) expect(Math.abs(i % W - 20 - Math.floor(i / W) * 0.5)).toBeLessThanOrEqual(5);
    }
  });
  it('grows over a red rim around a white-centred sticker and writes it solid one pixel beyond', () => {
    const data = new Uint8Array(W * H * 4);
    const matte = new Uint8Array(W * H);
    const dist = (i: number) => Math.hypot(i % W - 48, Math.floor(i / W) - 48);
    for (let i = 0; i < W * H; i++) {
      const d = dist(i);
      // Light grey box, 4 px red rim (r 16..20), white centre.
      data.set([...(d <= 16 ? [250, 250, 250] : d <= 20 ? [204, 28, 36] : [214, 212, 208]), 255], i * 4);
      // The detector matte covers the centre and one pixel of rim, feathered inward like a soft SAM edge.
      matte[i] = d <= 12 ? 255 : d <= 17 ? Math.round(255 - (d - 12) * 25) : 0;
    }
    const growth = growMatteOverFringe({ source: { width: W, height: H, data }, matte, residueThreshold: MIN_RESIDUE_PIXELS });
    expect(growth).not.toBeNull();
    for (let i = 0; i < W * H; i++) {
      if (dist(i) <= 21) expect(growth!.alpha[i]).toBe(255);
      if (dist(i) >= 23) expect(growth!.alpha[i]).toBe(0);
    }
    // A removal blend with this alpha leaves no rim colour anywhere in its footprint.
    let red = 0;
    for (let i = 0; i < W * H; i++) {
      const a = growth!.alpha[i]! / 255;
      if (!a) continue;
      const r = data[i * 4]! * (1 - a) + 214 * a, g = data[i * 4 + 1]! * (1 - a) + 212 * a;
      if (r - g > 40) red++;
    }
    expect(red).toBe(0);
  });
});
