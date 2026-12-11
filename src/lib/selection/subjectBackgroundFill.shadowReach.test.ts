// Guards the reach-bounded `filterKeptStudioShadowField`: its stroke scan, text pass, top cut and connected flood now
// work inside the reach box (pixels with distSq <= maxReach²; the flood on that box grown by one). Its darkening and
// stroke flag must equal, byte for byte, the full-frame filter kept below as the reference, including shadows, text
// and faint matte specks that touch one edge of the reach box only.
// Also guards `findEnclosedBackdrop`, whose planes now cover the subject box grown by `reach`: its mask must equal the
// full-frame search (fast paths off), including backdrop patches that touch one edge of the subject box only.
import { afterEach, describe, expect, it } from 'vitest';
import { estimateStudioSweepField, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { findEnclosedBackdrop, frameRenderHelpersForTest, setFrameFastPathsForTest } from './subjectBackgroundFill';

const { filterKeptStudioShadowField, squaredDistanceLean } = frameRenderHelpersForTest;

type FilterInput = Parameters<typeof filterKeptStudioShadowField>[0];

/** The filter as it was before this change (every pass over the whole frame). */
function referenceFilter(input: FilterInput): { readonly shadowStrokeDetected: boolean } {
  const { darkening, srgbDrop, alpha, distSq, maxReach, productTop, productBottom, refractiveTrimap = false, width, height } = input;
  const n = width * height;
  const maxReachSq = maxReach * maxReach;
  const ridgeRadius = Math.max(7, Math.min(18, Math.round(Math.max(width, height) * 0.016)));
  // In a grounded studio-glass shot, refractive caustics sit in the foot band (bottom 10% and below) and are not text.
  const refractiveGroundTop = refractiveTrimap
    ? Math.floor(productTop + Math.max(0, productBottom - productTop) * 0.90)
    : height;

  // 1) Detect sharp bidirectional stroke structure strictly outside the product silhouette (`alpha === 0`).
  const strokeMask = new Uint8Array(n);
  let anyStroke = false;
  for (let y = 0; y < height; y += 1) {
    if (refractiveTrimap && y >= refractiveGroundTop) continue;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (alpha[i]! > 0 || distSq[i]! <= 2 || distSq[i]! > maxReachSq) continue;
      const d0 = srgbDrop[i]!;
      if (d0 < 14) continue;

      let maxStep = 0;
      const sy0 = Math.max(0, y - 1), sy1 = Math.min(height - 1, y + 1);
      const sx0 = Math.max(0, x - 1), sx1 = Math.min(width - 1, x + 1);
      for (let ny = sy0; ny <= sy1; ny += 1) {
        const nrow = ny * width;
        for (let nx = sx0; nx <= sx1; nx += 1) {
          const ni = nrow + nx;
          if (alpha[ni]! > 0) continue;
          const v = srgbDrop[ni]!;
          if (nx + 1 < width && alpha[ni + 1]! === 0) {
            const s = Math.abs(v - srgbDrop[ni + 1]!);
            if (s > maxStep) maxStep = s;
          }
          if (ny + 1 < height && alpha[ni + width]! === 0) {
            const s = Math.abs(v - srgbDrop[ni + width]!);
            if (s > maxStep) maxStep = s;
          }
        }
      }
      if (maxStep < 10) continue;

      let minL = d0, minR = d0;
      for (let dx = 1; dx <= ridgeRadius && x - dx >= 0; dx += 1) {
        const ni = row + x - dx;
        if (alpha[ni]! > 0) break;
        if (srgbDrop[ni]! < minL) minL = srgbDrop[ni]!;
      }
      for (let dx = 1; dx <= ridgeRadius && x + dx < width; dx += 1) {
        const ni = row + x + dx;
        if (alpha[ni]! > 0) break;
        if (srgbDrop[ni]! < minR) minR = srgbDrop[ni]!;
      }
      let isStroke = d0 - minL >= 12 && d0 - minR >= 12;
      if (!isStroke) {
        let minU = d0, minD = d0;
        for (let dy = 1; dy <= ridgeRadius && y - dy >= 0; dy += 1) {
          const ni = (y - dy) * width + x;
          if (alpha[ni]! > 0) break;
          if (srgbDrop[ni]! < minU) minU = srgbDrop[ni]!;
        }
        for (let dy = 1; dy <= ridgeRadius && y + dy < height; dy += 1) {
          const ni = (y + dy) * width + x;
          if (alpha[ni]! > 0) break;
          if (srgbDrop[ni]! < minD) minD = srgbDrop[ni]!;
        }
        isStroke = d0 - minU >= 12 && d0 - minD >= 12;
      }
      if (isStroke) {
        strokeMask[i] = 1;
        anyStroke = true;
      }
    }
  }

  let shadowStrokeDetected = false;
  if (anyStroke) {
    const labeled = labelComponents(strokeMask, width, height, 8);
    const longest = Math.max(width, height);
    const minGlyphH = Math.max(5, Math.min(14, Math.round(longest * 0.012)));
    const maxGlyphH = Math.max(36, Math.round(longest * 0.15));
    const minGlyphPx = Math.max(8, Math.round(minGlyphH * 1.5));
    // Restrict to glyph-sized components so scattered 2×2 dust specks or vertical glass contours are never mistaken for text.
    const glyphs = labeled.components.filter(c =>
      c.pixels >= minGlyphPx
      && c.box.height >= minGlyphH && c.box.height <= maxGlyphH
      && c.box.width >= 2 && c.box.width <= maxGlyphH * 3
      && c.box.height / Math.max(1, c.box.width) <= 8
      && c.box.width / Math.max(1, c.box.height) <= 10,
    );
    const textLikeIds = new Set<number>();
    const minRowPx = Math.max(28, minGlyphPx * 3);
    for (const seed of glyphs) {
      const seedMidY = seed.box.y + seed.box.height * 0.5;
      const seedBotY = seed.box.y + seed.box.height;
      const rowPeers = glyphs.filter(g => {
        const tol = Math.max(4, Math.round(Math.max(seed.box.height, g.box.height) * 0.45));
        const gMidY = g.box.y + g.box.height * 0.5;
        const gBotY = g.box.y + g.box.height;
        const aligned = Math.abs(gMidY - seedMidY) <= tol || Math.abs(gBotY - seedBotY) <= tol;
        const similarHeight = Math.max(seed.box.height, g.box.height) <= Math.min(seed.box.height, g.box.height) * 2.2;
        return aligned && similarHeight;
      }).sort((a, b) => a.box.x - b.box.x);
      if (rowPeers.length < 3) continue;
      let run: typeof rowPeers = [rowPeers[0]!];
      const commitRun = (items: typeof rowPeers) => {
        if (items.length < 3) return;
        const totalPx = items.reduce((sum, item) => sum + item.pixels, 0);
        if (totalPx >= minRowPx) {
          for (const item of items) textLikeIds.add(item.id);
        }
      };
      for (let k = 1; k < rowPeers.length; k += 1) {
        const prev = run[run.length - 1]!;
        const curr = rowPeers[k]!;
        const maxGap = Math.max(24, Math.round(Math.max(prev.box.height, curr.box.height) * 3.5));
        const gap = curr.box.x - (prev.box.x + prev.box.width);
        if (gap <= maxGap) {
          run.push(curr);
        } else {
          commitRun(run);
          run = [curr];
        }
      }
      commitRun(run);
    }
    if (textLikeIds.size > 0) {
      shadowStrokeDetected = true;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (!textLikeIds.has(labeled.labels[y * width + x]!)) continue;
          const y0 = Math.max(0, y - 2), y1 = Math.min(height - 1, y + 2);
          const x0 = Math.max(0, x - 2), x1 = Math.min(width - 1, x + 2);
          for (let ny = y0; ny <= y1; ny += 1) {
            const nrow = ny * width;
            for (let nx = x0; nx <= x1; nx += 1) {
              if (alpha[nrow + nx]! === 0) darkening[nrow + nx] = 0;
            }
          }
        }
      }
    }
  }

  // 2) Never copy shadow darkening above the product's top (while leaving silhouette pixels untouched).
  const topCutoff = Math.max(0, Math.floor(productTop));
  for (let i = 0; i < topCutoff * width; i += 1) {
    if (alpha[i]! === 0) darkening[i] = 0;
  }

  // 3) Retain only darkening connected to the product silhouette through continuous darkening; never alter `alpha > 0`.
  const connected = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let y = topCutoff; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (alpha[i]! > 0) {
        connected[i] = 1;
        queue[tail++] = i;
      }
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % width;
    const cy = (cur - cx) / width;
    const y0 = Math.max(topCutoff, cy - 1), y1 = Math.min(height - 1, cy + 1);
    const x0 = Math.max(0, cx - 1), x1 = Math.min(width - 1, cx + 1);
    for (let ny = y0; ny <= y1; ny += 1) {
      const nrow = ny * width;
      for (let nx = x0; nx <= x1; nx += 1) {
        const ni = nrow + nx;
        if (!connected[ni] && darkening[ni]! > 0) {
          connected[ni] = 1;
          queue[tail++] = ni;
        }
      }
    }
  }
  for (let i = topCutoff * width; i < n; i += 1) {
    if (!connected[i] && alpha[i]! === 0) darkening[i] = 0;
  }

  return { shadowStrokeDetected };
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Side = 'left' | 'right' | 'top' | 'bottom';
interface Box { x0: number; x1: number; y0: number; y1: number }

/** The reach box the filter must cover, found the slow way. */
function slowReachBox(distSq: ArrayLike<number>, width: number, height: number, reachSq: number): Box {
  const box = { x0: width, x1: -1, y0: height, y1: -1 };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (distSq[y * width + x]! > reachSq) continue;
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
  }
  return box;
}

/**
 * A product rectangle with a soft fringe (alpha 0.35, not a distance site), a contact shadow below it, scattered
 * disconnected darkening, stroke-like text rows, and, when `side` is given, a disconnected shadow blob, a glyph row and
 * a faint matte speck on that edge of the reach box only. Darkening is non-zero only where distSq <= maxReach².
 */
function scene(seed: number, side?: Side): FilterInput {
  const r = rng(seed);
  const width = 120 + Math.floor(r() * 60), height = 90 + Math.floor(r() * 50);
  const maxReach = [8, 10, 13][Math.floor(r() * 3)]!;
  const rw = 20 + Math.floor(r() * 30), rh = 18 + Math.floor(r() * 30);
  // Some scenes push the product against a frame edge so the reach box is clipped there.
  const nearEdge = r() < 0.25;
  const px0 = nearEdge && r() < 0.5 ? Math.floor(r() * 4) : 14 + Math.floor(r() * Math.max(1, width - rw - 28));
  const py0 = nearEdge && r() < 0.5 ? Math.floor(r() * 4) : 14 + Math.floor(r() * Math.max(1, height - rh - 28));
  const px1 = Math.min(width - 1, px0 + rw), py1 = Math.min(height - 1, py0 + rh);
  const n = width * height;
  const half = new Uint8Array(n), alpha = new Float32Array(n);
  for (let y = py0; y <= py1; y += 1) for (let x = px0; x <= px1; x += 1) { half[y * width + x] = 1; alpha[y * width + x] = 1; }
  for (let y = Math.max(0, py0 - 1); y <= Math.min(height - 1, py1 + 1); y += 1) {
    for (let x = Math.max(0, px0 - 1); x <= Math.min(width - 1, px1 + 1); x += 1) if (!half[y * width + x]) alpha[y * width + x] = 0.35;
  }
  const distSq = squaredDistanceLean(half, width, height);
  const reachSq = maxReach * maxReach;
  const darkening = new Float32Array(n), srgbDrop = new Float32Array(n);
  const inReach = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && distSq[y * width + x]! <= reachSq;
  const shade = (x: number, y: number, v: number) => {
    if (!inReach(x, y)) return;
    const i = y * width + x;
    if (alpha[i]! >= 0.5) return;
    darkening[i] = v * (1.05 - Math.sqrt(distSq[i]!) / maxReach);
  };
  // Contact shadow below the product.
  for (let y = py1 + 1; y <= py1 + maxReach; y += 1) for (let x = px0 - 2; x <= px1 + 2; x += 1) shade(x, y, 0.3);
  // Scattered blobs, some connected to the product, most not.
  for (let b = 0; b < 6; b += 1) {
    const bx = px0 - maxReach + Math.floor(r() * (rw + 2 * maxReach)), by = py0 - maxReach + Math.floor(r() * (rh + 2 * maxReach));
    const bs = 1 + Math.floor(r() * 3);
    for (let y = by; y < by + bs; y += 1) for (let x = bx; x < bx + bs; x += 1) shade(x, y, 0.2 + r() * 0.3);
  }
  // Noisy drop values, a few sharp enough to be stroke candidates.
  for (let i = 0; i < n; i += 1) if (distSq[i]! <= reachSq && r() < 0.04) srgbDrop[i] = 10 + r() * 30;
  const glyphRow = (gx: number, gy: number, vertical: boolean) => {
    // Four 2x8 bars (or 8x2 on their side when the row must run down an edge), 6 px apart.
    for (let g = 0; g < 4; g += 1) {
      for (let a = 0; a < 8; a += 1) for (let t = 0; t < 2; t += 1) {
        const x = vertical ? gx + t : gx + g * 6 + t, y = vertical ? gy + g * 12 + a : gy + a;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        srgbDrop[y * width + x] = 32;
        if (inReach(x, y) && alpha[y * width + x] === 0) darkening[y * width + x] = 0.1;
      }
    }
  };
  if (r() < 0.6) glyphRow(px0, py1 + 3, false);
  if (side) {
    const box = slowReachBox(distSq, width, height, reachSq);
    const midX = Math.floor((px0 + px1) / 2), midY = Math.floor((py0 + py1) / 2);
    // [edge pixel, the pixel just outside it] for a blob on that edge, and a second spot 3 px along for the speck.
    const at = (k: number): [number, number, number, number] => side === 'left' ? [box.x0, midY + k, box.x0 - 1, midY + k]
      : side === 'right' ? [box.x1, midY + k, box.x1 + 1, midY + k]
        : side === 'top' ? [midX + k, box.y0, midX + k, box.y0 - 1] : [midX + k, box.y1, midX + k, box.y1 + 1];
    const [ex, ey] = at(-3);
    shade(ex, ey, 0.5);
    const [sx, sy, ox, oy] = at(3);
    shade(sx, sy, 0.5);
    if (ox >= 0 && oy >= 0 && ox < width && oy < height) alpha[oy * width + ox] = 0.2;
    // A stroke on the edge itself: two-pixel bar across the edge line with the ridge on the edge.
    const [gx, gy] = at(-8);
    if (gx >= 0 && gy >= 0 && gx < width && gy < height) srgbDrop[gy * width + gx] = 40;
    if (side === 'bottom' || side === 'top') glyphRow(midX + 6, side === 'bottom' ? box.y1 - 7 : box.y0, false);
    else glyphRow(side === 'right' ? box.x1 - 1 : box.x0, py0, true);
  }
  const productTop = r() < 0.5 ? 0 : py0 - Math.floor(r() * 4);
  return {
    darkening, srgbDrop, alpha, distSq, maxReach, productTop, productBottom: py1 + 1,
    refractiveTrimap: r() < 0.2, width, height,
  };
}

function runBoth(input: FilterInput): { got: Float32Array; want: Float32Array; gotFlag: boolean; wantFlag: boolean; kept: number; removed: number } {
  const before = Float32Array.from(input.darkening);
  const got = Float32Array.from(input.darkening), want = Float32Array.from(input.darkening);
  const gotFlag = filterKeptStudioShadowField({ ...input, darkening: got }).shadowStrokeDetected;
  const wantFlag = referenceFilter({ ...input, darkening: want }).shadowStrokeDetected;
  let kept = 0, removed = 0;
  for (let i = 0; i < want.length; i += 1) {
    if (before[i]! > 0 && want[i]! > 0) kept += 1;
    if (before[i]! > 0 && want[i]! === 0) removed += 1;
  }
  return { got, want, gotFlag, wantFlag, kept, removed };
}

const bytes = (a: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

describe('filterKeptStudioShadowField bounded to the reach box', () => {
  it('matches the full-frame filter on seeded scenes', () => {
    let flagged = 0, removed = 0, kept = 0;
    for (let seed = 1; seed <= 80; seed += 1) {
      const out = runBoth(scene(seed));
      expect(out.gotFlag, `seed ${seed} flag`).toBe(out.wantFlag);
      expect(bytes(out.got).equals(bytes(out.want)), `seed ${seed} darkening`).toBe(true);
      if (out.wantFlag) flagged += 1;
      removed += out.removed; kept += out.kept;
    }
    // The scenes exercise every pass: text found, darkening removed and kept.
    expect(flagged).toBeGreaterThan(10);
    expect(removed).toBeGreaterThan(100);
    expect(kept).toBeGreaterThan(1000);
  });

  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    it(`matches it with shadow, text and a faint speck on the ${side} edge of the reach box only`, () => {
      let edgeKeptBySpeck = 0;
      for (let seed = 101; seed <= 140; seed += 1) {
        const input = scene(seed, side);
        const out = runBoth(input);
        expect(out.gotFlag, `${side} seed ${seed} flag`).toBe(out.wantFlag);
        expect(bytes(out.got).equals(bytes(out.want)), `${side} seed ${seed} darkening`).toBe(true);
        const box = slowReachBox(input.distSq, input.width, input.height, input.maxReach * input.maxReach);
        for (let y = box.y0; y <= box.y1; y += 1) for (let x = box.x0; x <= box.x1; x += 1) {
          const onEdge = side === 'left' ? x === box.x0 : side === 'right' ? x === box.x1 : side === 'top' ? y === box.y0 : y === box.y1;
          const i = y * input.width + x;
          if (onEdge && out.want[i]! > 0 && input.alpha[i] === 0) edgeKeptBySpeck += 1;
        }
      }
      // Some edge shadow survives only through the faint speck outside the box.
      expect(edgeKeptBySpeck).toBeGreaterThan(0);
    });
  }
});


/** A dark product rectangle on a light sweep with a backdrop-coloured patch the matte closed over (alpha 255). */
function enclosedScene(seed: number, side: Side) {
  const r = rng(seed);
  const width = 200 + Math.floor(r() * 50), height = 160 + Math.floor(r() * 40);
  const px0 = Math.floor(width * 0.32) + Math.floor(r() * 10), py0 = Math.floor(height * 0.3) + Math.floor(r() * 10);
  const px1 = Math.floor(width * 0.66) - Math.floor(r() * 10), py1 = Math.floor(height * 0.68) - Math.floor(r() * 10);
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  const patch = new Uint8Array(width * height);
  const mark = (x0: number, y0: number, w: number, h: number) => {
    for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) if (x >= px0 && x <= px1 && y >= py0 && y <= py1) patch[y * width + x] = 1;
  };
  // A large central patch with a thin spur running to `gap` pixels from one box edge: the walk round the spur's tip
  // leaves the box, yet the open share of the ring stays under the 10% that rejects a patch.
  const gap = Math.floor(r() * 4), thick = 1 + Math.floor(r() * 2);
  const midX = Math.floor((px0 + px1) / 2), midY = Math.floor((py0 + py1) / 2);
  const pw = 24 + Math.floor(r() * 10), ph = 24 + Math.floor(r() * 10);
  const cx0 = midX - (pw >> 1), cy0 = midY - (ph >> 1);
  mark(cx0, cy0, pw, ph);
  if (side === 'left') mark(px0 + gap, midY, cx0 - px0 - gap, thick);
  else if (side === 'right') mark(cx0 + pw, midY, px1 - gap - cx0 - pw + 1, thick);
  else if (side === 'top') mark(midX, py0 + gap, thick, cy0 - py0 - gap);
  else mark(midX, cy0 + ph, thick, py1 - gap - cy0 - ph + 1);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, p = i * 4;
    const sweep = 226 + Math.round(16 * (y / height));
    const inside = x >= px0 && x <= px1 && y >= py0 && y <= py1;
    const v = inside && !patch[i] ? 70 + ((x * 7 + y * 3) & 15) : sweep;
    rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v; rgba[p + 3] = 255;
    subjectAlpha[i] = inside ? 255 : 0;
  }
  return { width, height, rgba, subjectAlpha, box: { x0: px0, x1: px1, y0: py0, y1: py1 } };
}

describe('findEnclosedBackdrop bounded to the subject box grown by reach', () => {
  afterEach(() => setFrameFastPathsForTest(true));
  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    it(`matches the full-frame search with a patch near the ${side} edge of the subject box only`, () => {
      let masks = 0, outsideBox = 0;
      for (let seed = 201; seed <= 230; seed += 1) {
        const { box, ...source } = enclosedScene(seed, side);
        const sweep = estimateStudioSweepField({ width: source.width, height: source.height, data: source.rgba }) as StudioSweepField | null;
        expect(sweep).not.toBeNull();
        for (const reach of [3, 6]) {
          const args = { ...source, sweep: sweep!, reach };
          setFrameFastPathsForTest(false);
          const want = findEnclosedBackdrop(args);
          setFrameFastPathsForTest(true);
          const got = findEnclosedBackdrop(args);
          expect(got === null, `${side} seed ${seed} reach ${reach} null`).toBe(want === null);
          if (!want) continue;
          expect(Buffer.from(got!).equals(Buffer.from(want)), `${side} seed ${seed} reach ${reach} mask`).toBe(true);
          masks += 1;
          for (let i = 0; i < want.length; i += 1) {
            const x = i % source.width, y = (i - x) / source.width;
            if (want[i] && (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1)) { outsideBox += 1; break; }
          }
        }
      }
      // The searches found masks, and some reach past the subject box (the walk that the grown planes must hold).
      expect(masks).toBeGreaterThan(5);
      expect(outsideBox).toBeGreaterThan(0);
    });
  }
});
