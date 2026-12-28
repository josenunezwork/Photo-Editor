import { describe, expect, it } from 'vitest';

import { isCableRemovalRequest } from '@/lib/command/cableRemovalRequest';
import { useEditorStore } from '@/state/editorStore';
import { closeFindCables, closeFindSpecks, getActiveFindOverlay, openFindCables, openFindSpecks } from '@/ui/canvas/findSpecksState';
import { leastCableScore, USUAL_CABLE_CERTAINTY } from './cableCertainty';
import { findCables, snapManualCable, snapManualCableChunks, type CableImage, type CablePoint } from './findCables';
import { removeCables, type CableHealPatch } from './removeCables';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number]): CableImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y);
      const q = (y * width + x) * 4;
      data[q] = r; data[q + 1] = g; data[q + 2] = b; data[q + 3] = 255;
    }
  }
  return { width, height, data };
}

function drawLine(img: CableImage, curveY: (x: number) => number, halfWidth: number, color: [number, number, number], xFrom = 0, xTo = img.width - 1, gapX?: [number, number]): void {
  for (let x = Math.max(0, Math.floor(xFrom)); x <= Math.min(img.width - 1, Math.ceil(xTo)); x += 1) {
    if (gapX && x >= gapX[0] && x <= gapX[1]) continue;
    const cy = curveY(x);
    for (let y = Math.max(0, Math.floor(cy - halfWidth - 2)); y <= Math.min(img.height - 1, Math.ceil(cy + halfWidth + 2)); y += 1) {
      const d = Math.abs(y - cy);
      const alpha = d <= halfWidth ? 1 : Math.max(0, 1 - (d - halfWidth));
      if (alpha <= 0) continue;
      const q = (y * img.width + x) * 4;
      img.data[q] = Math.round(img.data[q]! * (1 - alpha) + color[0] * alpha);
      img.data[q + 1] = Math.round(img.data[q + 1]! * (1 - alpha) + color[1] * alpha);
      img.data[q + 2] = Math.round(img.data[q + 2]! * (1 - alpha) + color[2] * alpha);
    }
  }
}

function applyPatches(base: Uint8Array | Uint8ClampedArray, width: number, patches: readonly CableHealPatch[]): Uint8Array {
  const after = new Uint8Array(base);
  for (const patch of patches) {
    for (let y = 0; y < patch.rect.h; y += 1) for (let x = 0; x < patch.rect.w; x += 1) {
      if (!patch.mask[y * patch.rect.w + x]) continue;
      const dst = ((patch.rect.y + y) * width + (patch.rect.x + x)) * 4;
      const src = (y * patch.rect.w + x) * 4;
      after[dst] = patch.after[src]!;
      after[dst + 1] = patch.after[src + 1]!;
      after[dst + 2] = patch.after[src + 2]!;
    }
  }
  return after;
}

function minDistanceToPolyline(pt: CablePoint, poly: readonly CablePoint[]): number {
  let best = Infinity;
  for (let i = 1; i < poly.length; i += 1) {
    const a = poly[i - 1]!, b = poly[i]!;
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2)) : 0;
    const d = Math.hypot(pt.x - (a.x + dx * t), pt.y - (a.y + dy * t));
    if (d < best) best = d;
  }
  return best;
}

describe('Find Cables and Wires', () => {
  const threshold = leastCableScore(USUAL_CABLE_CERTAINTY);

  it('finds a sagging dark cable across sky, leaves a crossing pole undetected and untouched, and heals cleanly via healAlong', async () => {
    const W = 480, H = 320;
    const truth = makeImage(W, H, (_x, y) => [175 + Math.round((y / H) * 35), 198 + Math.round((y / H) * 28), 228]);
    const photo: CableImage = { width: W, height: H, data: new Uint8Array(truth.data) };
    const sagY = (x: number) => 85 + 26 * Math.sin((x / W) * Math.PI);
    drawLine(photo, sagY, 2.2, [28, 30, 34], 0, W - 1, [225, 250]);
    // Vertical brown pole stopping 50px short of the top edge: must NOT be extended to y=0 or altered during removal.
    for (let y = 50; y < H; y += 1) {
      for (let x = 228; x <= 247; x += 1) {
        const q = (y * W + x) * 4;
        photo.data[q] = 110; photo.data[q + 1] = 85; photo.data[q + 2] = 68;
        truth.data[q] = 110; truth.data[q + 1] = 85; truth.data[q + 2] = 68;
      }
    }

    const found = findCables(photo).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(1);
    const cable = found[0]!;
    expect(cable.length).toBeGreaterThan(W * 0.7);
    expect(cable.gaps?.length ?? 0).toBeGreaterThanOrEqual(1);

    let hits = 0;
    const total = 40;
    for (let i = 0; i < total; i += 1) {
      const x = (i + 0.5) * (W / total);
      if (minDistanceToPolyline({ x, y: sagY(x) }, cable.points) <= 6) hits += 1;
    }
    expect(hits / total).toBeGreaterThanOrEqual(0.9);

    const beforeCopy = new Uint8Array(photo.data);
    const patches = await removeCables(photo, found, { signal: new AbortController().signal, inPlace: true });
    expect(patches).not.toBeNull();
    expect(patches!.length).toBeGreaterThan(0);

    // Every patch carries exact pre-heal bytes for commit verification without a full-photo clone.
    for (const patch of patches!) {
      for (let y = 0; y < patch.rect.h; y += 1) for (let x = 0; x < patch.rect.w; x += 1) {
        const orig = ((patch.rect.y + y) * W + (patch.rect.x + x)) * 4;
        const loc = (y * patch.rect.w + x) * 4;
        expect(patch.before[loc]).toBe(beforeCopy[orig]);
      }
    }

    const after = applyPatches(beforeCopy, W, patches!);
    let errBefore = 0, errAfter = 0, count = 0;
    for (let x = 20; x < 210; x += 3) {
      const y = Math.round(sagY(x));
      const q = (y * W + x) * 4;
      errBefore += Math.abs(beforeCopy[q]! - truth.data[q]!);
      errAfter += Math.abs(after[q]! - truth.data[q]!);
      count += 1;
    }
    expect(errBefore / count).toBeGreaterThan(80);
    expect(errAfter / count).toBeLessThan(12);

    // Zero pole pixels may be modified across the bridged gap.
    let poleAltered = 0;
    for (let y = 70; y <= 145; y += 1) {
      for (let x = 230; x <= 245; x += 1) {
        const q = (y * W + x) * 4;
        if (after[q] !== truth.data[q] || after[q + 1] !== truth.data[q + 1] || after[q + 2] !== truth.data[q + 2]) {
          poleAltered += 1;
        }
      }
    }
    expect(poleAltered).toBe(0);
  });

  it('finds closely-spaced parallel overhead power lines (3 wires 20px apart) without accepting dense gratings', () => {
    const W = 600, H = 360;
    const sky = makeImage(W, H, (_x, y) => [176 + Math.round((y / H) * 32), 200 + Math.round((y / H) * 24), 232]);
    const offsets = [95, 115, 135];
    for (const y0 of offsets) {
      drawLine(sky, (x) => y0 + 22 * Math.sin((x / W) * Math.PI), 1.6, [26, 28, 32]);
    }
    const found = findCables(sky).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(3);
  });

  it('skips an occluding brick chimney with a bright window when healing a wide 18px bridged cable', async () => {
    const W = 480, H = 280;
    const truth = makeImage(W, H, (_x, y) => [180 + Math.round((y / H) * 28), 202 + Math.round((y / H) * 20), 232]);
    const photo: CableImage = { width: W, height: H, data: new Uint8Array(truth.data) };
    const sagY = (x: number) => 108 + 18 * Math.sin((x / W) * Math.PI);
    drawLine(photo, sagY, 9.0, [26, 28, 32], 0, W - 1, [210, 270]);
    // 60px brick chimney with a bright window right where the cable passes behind it
    for (let y = 30; y < H; y += 1) {
      for (let x = 210; x <= 270; x += 1) {
        const q = (y * W + x) * 4;
        const isWindow = x >= 226 && x <= 254 && y >= 100 && y <= 152;
        const col: [number, number, number] = isWindow ? [238, 240, 244] : ((y >> 3) % 2 === 0 ? [152, 74, 58] : [138, 66, 52]);
        photo.data[q] = col[0]; photo.data[q + 1] = col[1]; photo.data[q + 2] = col[2];
        truth.data[q] = col[0]; truth.data[q + 1] = col[1]; truth.data[q + 2] = col[2];
      }
    }

    const found = findCables(photo).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(1);
    const patches = await removeCables(photo, found, { signal: new AbortController().signal });
    expect(patches).not.toBeNull();
    const after = applyPatches(photo.data, W, patches!);

    let windowAltered = 0;
    for (let y = 100; y <= 152; y += 1) {
      for (let x = 226; x <= 254; x += 1) {
        const q = (y * W + x) * 4;
        if (after[q] !== truth.data[q] || after[q + 1] !== truth.data[q + 1] || after[q + 2] !== truth.data[q + 2]) {
          windowAltered += 1;
        }
      }
    }
    expect(windowAltered).toBe(0);

    // Cable outside the chimney is still healed cleanly
    let errAfter = 0, count = 0;
    for (let x = 30; x < 185; x += 4) {
      const q = (Math.round(sagY(x)) * W + x) * 4;
      errAfter += Math.abs(after[q]! - truth.data[q]!);
      count += 1;
    }
    expect(errAfter / count).toBeLessThan(15);
  });

  it('does not mark a false occluded gap when a dark cable grazes a dark spot on one side', () => {
    const W = 440, H = 240;
    const photo = makeImage(W, H, (_x, y) => [198 + Math.round((y / H) * 18), 192 + Math.round((y / H) * 14), 182]);
    for (let y = 74; y <= 122; y += 1) for (let x = 196; x <= 244; x += 1) {
      const r = Math.hypot(x - 220, y - 98);
      if (r <= 24) {
        const q = (y * W + x) * 4, v = Math.round(28 + (1 - r / 24) * 32);
        photo.data[q] = v; photo.data[q + 1] = v; photo.data[q + 2] = v + 8;
      }
    }
    drawLine(photo, () => 126, 3.5, [28, 28, 30], 0, W - 1);
    // Natural sensor grain along the cable (a real photo is never bitwise constant)
    for (let x = 0; x < W; x += 1) for (let y = 122; y <= 130; y += 1) {
      const q = (y * W + x) * 4, g = ((x * 37 + y * 17) % 15) - 7;
      photo.data[q] = Math.max(0, photo.data[q]! + g);
      photo.data[q + 1] = Math.max(0, photo.data[q + 1]! + g);
      photo.data[q + 2] = Math.max(0, photo.data[q + 2]! + g);
    }

    const found = findCables(photo).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(1);
    expect(found[0]!.gaps ?? []).toHaveLength(0);
  });

  it('heals across a dark soft shadow as dark as the cable while keeping a red disc gap within 3px', () => {
    const W = 520, H = 240, cy = 120, discX = 360, discR = 22;
    const photo = makeImage(W, H, (x, y) => {
      // Soft dark shadow across x=140..180 where both sides drop to the cable's own darkness.
      const dx = Math.max(0, Math.abs(x - 160) - 18), dy = Math.max(0, Math.abs(y - cy) - 24);
      const d = Math.hypot(dx, dy);
      const s = d >= 18 ? 0 : 0.5 * (1 + Math.cos((Math.PI * d) / 18));
      const base: [number, number, number] = [210, 206, 198];
      const dark: [number, number, number] = [28, 28, 30];
      return [
        Math.round(base[0] * (1 - s) + dark[0] * s),
        Math.round(base[1] * (1 - s) + dark[1] * s),
        Math.round(base[2] * (1 - s) + dark[2] * s),
      ];
    });
    drawLine(photo, () => cy, 3.5, [28, 28, 30], 0, W - 1);
    // Slight natural grain along the strip so the bridge sees real image texture.
    for (let x = 0; x < W; x += 1) for (let y = cy - 6; y <= cy + 6; y += 1) {
      const q = (y * W + x) * 4, g = ((x * 37 + y * 17) % 15) - 7;
      photo.data[q] = Math.max(0, Math.min(255, photo.data[q]! + g));
      photo.data[q + 1] = Math.max(0, Math.min(255, photo.data[q + 1]! + g));
      photo.data[q + 2] = Math.max(0, Math.min(255, photo.data[q + 2]! + g));
    }
    // Red disc in front of the cable at x = 360, radius 22 (occludes x = 338..382).
    for (let y = cy - discR - 1; y <= cy + discR + 1; y += 1) for (let x = discX - discR - 1; x <= discX + discR + 1; x += 1) {
      if (Math.hypot(x - discX, y - cy) <= discR) {
        const q = (y * W + x) * 4;
        photo.data[q] = 212; photo.data[q + 1] = 42; photo.data[q + 2] = 48;
      }
    }

    const found = findCables(photo).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(1);
    const cable = found[0]!;
    const gaps = cable.gaps ?? [];
    expect(gaps).toHaveLength(1);
    const xAt = (dist: number): number => {
      let acc = 0;
      for (let i = 1; i < cable.points.length; i += 1) {
        const a = cable.points[i - 1]!, b = cable.points[i]!, seg = Math.hypot(b.x - a.x, b.y - a.y);
        if (acc + seg >= dist) return a.x + (b.x - a.x) * (seg > 0 ? (dist - acc) / seg : 0);
        acc += seg;
      }
      return cable.points.at(-1)!.x;
    };
    const [gx0, gx1] = [xAt(gaps[0]![0]), xAt(gaps[0]![1])].sort((a, b) => a - b);
    expect(Math.abs(gx0! - (discX - discR))).toBeLessThanOrEqual(3);
    expect(Math.abs(gx1! - (discX + discR))).toBeLessThanOrEqual(3);
  });

  it('joins a cord running across a dark uneven patch wider than 24% of the short side', () => {
    const W = 480, H = 200; // short side 200: 24% = 48px, 45% = 90px
    const sagY = (x: number) => 86 + 18 * Math.sin((x / W) * Math.PI);
    const photo = makeImage(W, H, (x, y) => {
      if (x >= 202 && x <= 278 && y >= 40 && y <= 165) {
        const tex = ((x * 29 + y * 13) % 15) - 7;
        const base = x < 214 || x > 266 ? 26 + Math.round(tex * 0.6) : 46 + Math.round(Math.sin((x + y) * 0.22) * 6) + Math.round(tex * 0.7);
        return [Math.max(0, base + 8), Math.max(0, base + 2), Math.max(0, base - 2)];
      }
      return [196, 166, 146];
    });
    drawLine(photo, sagY, 2.5, [26, 26, 30], 0, W - 1);

    const found = findCables(photo).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(1);
    const cable = found[0]!;
    expect(cable.length).toBeGreaterThan(W * 0.9);
    expect(cable.gaps ?? []).toHaveLength(0);
    for (const x of [215, 240, 265]) {
      expect(minDistanceToPolyline({ x, y: sagY(x) }, cable.points)).toBeLessThanOrEqual(3);
    }
  });

  it('leaves a dark uneven patch wider than 24% of the short side alone when the cord passes behind it', () => {
    const W = 480, H = 200;
    const sagY = (x: number) => 86 + 18 * Math.sin((x / W) * Math.PI);
    const photo = makeImage(W, H, (x, y) => {
      if (x >= 202 && x <= 278 && y >= 40 && y <= 165) {
        const tex = ((x * 29 + y * 13) % 15) - 7;
        const base = x < 214 || x > 266 ? 26 + Math.round(tex * 0.6) : 46 + Math.round(Math.sin((x + y) * 0.22) * 6) + Math.round(tex * 0.7);
        return [Math.max(0, base + 8), Math.max(0, base + 2), Math.max(0, base - 2)];
      }
      return [196, 166, 146];
    });
    drawLine(photo, sagY, 2.5, [26, 26, 30], 0, W - 1, [202, 278]);

    const found = findCables(photo).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(2);
    for (const cable of found) {
      for (const p of cable.points) {
        expect(p.x < 204 || p.x > 276).toBe(true);
      }
      for (const x of [214, 240, 266]) {
        expect(minDistanceToPolyline({ x, y: sagY(x) }, cable.points)).toBeGreaterThan(cable.width * 1.5);
      }
    }
  });

  it('keeps outer cable halves on a tight vertical portrait instead of dropping a long merge on gap ratio', () => {
    const W = 320, H = 400; // short side 320: 24% = 77px, 45% = 144px; 122px patch (38%) would exceed 0.32 totGap/length
    const sagY = (x: number) => 190 + 14 * Math.sin((x / W) * Math.PI);
    const photo = makeImage(W, H, (x, y) => {
      if (x >= 99 && x <= 221 && y >= 100 && y <= 300) {
        const tex = ((x * 29 + y * 13) % 15) - 7;
        const base = x < 114 || x > 206 ? 26 + Math.round(tex * 0.6) : 48 + Math.round(Math.sin((x + y) * 0.22) * 6) + Math.round(tex * 0.7);
        return [Math.max(0, base + 8), Math.max(0, base + 2), Math.max(0, base - 2)];
      }
      return [196, 166, 146];
    });
    drawLine(photo, sagY, 2.5, [26, 26, 30], 0, W - 1);

    const found = findCables(photo).finds.filter((f) => f.score >= threshold);
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.some((c) => c.points.some((p) => p.x < 80))).toBe(true);
    expect(found.some((c) => c.points.some((p) => p.x > 240))).toBe(true);
  });

  it('does not bridge a cord behind a same-color foreground pillar within 24% of the short side', () => {
    const W = 360, H = 200; // 24% short side = 48px; pillar is 40px wide
    const photo = makeImage(W, H, (x, y) => (x >= 160 && x <= 200 && y >= 30 ? [28, 28, 32] : [200, 195, 188]));
    drawLine(photo, (x) => 100 + 8 * Math.sin((x / W) * Math.PI), 2.5, [28, 28, 32], 0, W - 1, [160, 200]);

    const found = findCables(photo).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(2);
    for (const cable of found) {
      for (const p of cable.points) expect(p.x < 163 || p.x > 197).toBe(true);
    }
  });

  const drawGlossyBlackCable = (img: CableImage, curveY: (x: number) => number, widthPx: number) => {
    const r = widthPx / 2;
    for (let x = 0; x < img.width; x += 1) {
      const cy = curveY(x), k0 = Math.hypot(1, curveY(x + 1) - cy);
      for (let v = Math.floor(cy - r * k0 - 2); v <= cy + r * k0 + 2; v += 1) {
        const o = (v - cy) / k0, cover = Math.max(0, Math.min(1, r + 0.5 - Math.abs(o)));
        if (!cover || v < 0 || v >= img.height) continue;
        const k = 32 * (1 - 0.25 * (o / r) ** 2) + 18 * Math.max(0, 1 - Math.abs(o / r + 0.4) * 3);
        const q = (v * img.width + x) * 4;
        for (let c = 0; c < 3; c += 1) img.data[q + c] = Math.round(img.data[q + c]! * (1 - cover) + k * cover);
      }
    }
  };

  it('finds a 14 px black cable with a highlight on a smooth high-resolution ground', () => {
    const W = 4800, H = 200;
    const sky = makeImage(W, H, (_x, y) => [175 + Math.round((y / H) * 35), 198 + Math.round((y / H) * 28), 228]);
    const sagY = (x: number) => H * 0.42 + 24 * Math.sin((x / W) * Math.PI);
    drawGlossyBlackCable(sky, sagY, 14);

    const found = findCables(sky).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(1);
    expect(found[0]!.length).toBeGreaterThan(W * 0.9);
  });

  it('finds a thick 32 px cable on a high-resolution photo with width within 2 px', () => {
    const W = 2400, H = 240;
    const sky = makeImage(W, H, (_x, y) => [175 + Math.round((y / H) * 35), 198 + Math.round((y / H) * 28), 228]);
    const sagY = (x: number) => H * 0.45 + 16 * Math.sin((x / W) * Math.PI);
    drawGlossyBlackCable(sky, sagY, 32);

    const found = findCables(sky).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(1);
    expect(found[0]!.length).toBeGreaterThan(W * 0.9);
    expect(Math.abs(found[0]!.width - 32)).toBeLessThanOrEqual(2);
  });

  it('finds a pale round cable on a pale wall above the default certainty threshold', () => {
    const W = 960, H = 480;
    const wall = makeImage(W, H, () => [210, 210, 210]);
    const sagY = (x: number) => 170 + 48 * Math.sin((x / W) * Math.PI);
    for (let x = 0; x < W; x += 1) {
      const cy = sagY(x), k0 = Math.hypot(1, sagY(x + 1) - cy);
      for (let y = Math.floor(cy - 10 * k0); y <= Math.ceil(cy + 10 * k0); y += 1) {
        const o = Math.abs(y - cy) / k0;
        if (o > 8 || y < 0 || y >= H) continue;
        const v = Math.round(216 - 35 * (o / 8) ** 2), q = (y * W + x) * 4;
        wall.data[q] = v; wall.data[q + 1] = v; wall.data[q + 2] = v;
      }
    }
    const found = findCables(wall).finds.filter((f) => f.score >= threshold);
    expect(found).toHaveLength(1);
    expect(found[0]!.width).toBeGreaterThan(14);
    expect(found[0]!.length).toBeGreaterThan(W * 0.85);

    // An interior pale round cable (not touching either border) must still be paired instead of dropped as single-rim clutter.
    const inner = makeImage(W, H, () => [214, 212, 204]);
    for (let x = 50; x < W - 50; x += 1) {
      const cy = sagY(x), k0 = Math.hypot(1, sagY(x + 1) - cy);
      for (let y = Math.floor(cy - 10 * k0); y <= Math.ceil(cy + 10 * k0); y += 1) {
        const o = Math.abs(y - cy) / k0;
        if (o > 8.5 || y < 0 || y >= H) continue;
        const v = Math.round(216 - 35 * (o / 8.5) ** 3), q = (y * W + x) * 4;
        inner.data[q] = v; inner.data[q + 1] = v; inner.data[q + 2] = v;
      }
    }
    const innerFound = findCables(inner).finds;
    expect(innerFound).toHaveLength(1);
    expect(innerFound[0]!.width).toBeGreaterThan(14);
  });

  it('deduplicates straddling cables across passes, caps width at 49 px, and keeps a thick cable beside a thin wire', () => {
    const minShowable = leastCableScore(100);
    // Straddling 27 px interior cable: Pass 1 and Pass 2 must collapse to one find even below default threshold.
    const dup = makeImage(2400, 240, () => [200, 200, 200]);
    for (let x = 820; x <= 1580; x += 1) {
      const cy = 120 + 0.06 * (x - 1200);
      for (let v = Math.floor(cy - 15); v <= Math.ceil(cy + 15); v += 1) {
        const o = Math.abs(v - cy);
        if (o > 13.5) continue;
        const t = o <= 9.5 ? 140 : 175, q = (v * 2400 + x) * 4;
        dup.data[q] = t; dup.data[q + 1] = t; dup.data[q + 2] = t;
      }
    }
    const dupFinds = findCables(dup).finds;
    expect(dupFinds).toHaveLength(1);
    expect(dupFinds[0]!.score).toBeGreaterThanOrEqual(minShowable);

    // 53 px banded pole whose half-res core passes evaluateCandidate but widens past 49 px in withWholeSides.
    const pole = makeImage(2400, 280, () => [200, 200, 200]);
    for (let x = 0; x < 2400; x += 1) {
      const cy = 140 + 10 * Math.sin((x / 2400) * Math.PI);
      for (let v = Math.floor(cy - 29); v <= Math.ceil(cy + 29); v += 1) {
        const o = Math.abs(v - cy);
        if (o > 26.6) continue;
        const t = o <= 16 ? 40 : 135, q = (v * 2400 + x) * 4;
        pole.data[q] = t; pole.data[q + 1] = t; pole.data[q + 2] = t;
      }
    }
    expect(findCables(pole).finds).toHaveLength(0);

    // Distinct 5 px wire + 32 px cable 58 px apart: width-adaptive dedup keeps both.
    const pair = makeImage(2400, 360, (_x, y) => [175 + Math.round((y / 360) * 35), 198 + Math.round((y / 360) * 28), 228]);
    drawLine(pair, (x) => 140 + 14 * Math.sin((x / 2400) * Math.PI), 2.5, [145, 145, 145]);
    drawGlossyBlackCable(pair, (x) => 198 + 14 * Math.sin((x / 2400) * Math.PI), 32);
    expect(findCables(pair).finds.filter((f) => f.score >= threshold)).toHaveLength(2);
  });

  it('suppresses parallel bars that straddle 24 px across passes and returns no unshowable finds', () => {
    const W = 2400, H = 1200;
    const bars = makeImage(W, H, () => [190, 200, 215]);
    [18, 22, 28, 34].forEach((w, idx) => {
      const y0 = 260 + idx * 200, r = w / 2;
      for (let x = 350; x <= 2050; x += 1) for (let y = Math.floor(y0 - r - 1); y <= Math.ceil(y0 + r + 1); y += 1) {
        const cover = Math.max(0, Math.min(1, r + 0.5 - Math.abs(y - y0)));
        if (!cover) continue;
        const q = (y * W + x) * 4;
        for (let c = 0; c < 3; c += 1) bars.data[q + c] = Math.round(bars.data[q + c]! * (1 - cover) + 32 * cover);
      }
    });
    expect(findCables(bars).finds).toHaveLength(0);
  });

  it('rejects a sharp horizon step edge and a dense ribbed grating', () => {
    const W = 420, H = 280;
    const horizon = makeImage(W, H, (_x, y) => (y < 140 ? [210, 224, 240] : [55, 72, 48]));
    expect(findCables(horizon).finds.filter((f) => f.score >= threshold)).toHaveLength(0);

    const ribs = makeImage(W, H, (_x, y) => {
      const bar = y % 12 < 3;
      return bar ? [75, 75, 75] : [195, 195, 195];
    });
    expect(findCables(ribs).finds.filter((f) => f.score >= threshold)).toHaveLength(0);
  });

  it('rejects an interior bar that begins and ends in same-colored blocks (lamp pole / handle)', () => {
    const W = 440, H = 300;
    const lamp = makeImage(W, H, () => [208, 202, 192]);
    for (let y = 210; y < 270; y += 1) for (let x = 160; x < 280; x += 1) {
      const q = (y * W + x) * 4;
      lamp.data[q] = 40; lamp.data[q + 1] = 38; lamp.data[q + 2] = 36;
    }
    for (let y = 40; y < 105; y += 1) for (let x = 175; x < 265; x += 1) {
      const q = (y * W + x) * 4;
      lamp.data[q] = 40; lamp.data[q + 1] = 38; lamp.data[q + 2] = 36;
    }
    for (let y = 100; y < 215; y += 1) for (let x = 216; x <= 224; x += 1) {
      const q = (y * W + x) * 4;
      lamp.data[q] = 40; lamp.data[q + 1] = 38; lamp.data[q + 2] = 36;
    }
    expect(findCables(lamp).finds.filter((f) => f.score >= threshold)).toHaveLength(0);
  });

  it('snaps rough manual strokes both directly and across worker chunks', () => {
    const W = 320, H = 200;
    const photo = makeImage(W, H, () => [200, 206, 214]);
    drawLine(photo, () => 100, 2, [35, 35, 38], 30, 290);
    const rough = [{ x: 40, y: 106 }, { x: 160, y: 94 }, { x: 280, y: 105 }];
    const snapped = snapManualCable(photo, rough, 'manual-1');
    expect(snapped).not.toBeNull();
    expect(snapped!.manual).toBe(true);
    expect(Math.abs(snapped!.points[snapped!.points.length >> 1]!.y - 100)).toBeLessThan(2.5);

    const chunked = snapManualCableChunks(
      [{ rect: { x: 0, y: 0, w: W, h: H }, data: new Uint8Array(photo.data), points: rough }],
      { width: W, height: H },
      rough,
      'manual-2',
    );
    expect(chunked).not.toBeNull();
    expect(Math.abs(chunked!.points[chunked!.points.length >> 1]!.y - 100)).toBeLessThan(2.5);

    // On a high-res photo with a thick gray cable matching the tan ground in lightness beside its darker shadow,
    // manual snapping measures the full cable width instead of locking onto the narrow contact-shadow seam.
    const bw = 640, bh = 220;
    const cordPhoto = makeImage(bw, bh, (_x, y) => (y >= 90 && y <= 112 ? [156, 156, 156] : y > 112 && y <= 119 ? [105, 88, 70] : [178, 152, 122]));
    const roughBig = [{ x: 20, y: 103 }, { x: 320, y: 98 }, { x: 620, y: 102 }];
    const thick = snapManualCableChunks([{ rect: { x: 0, y: 0, w: bw, h: bh }, data: new Uint8Array(cordPhoto.data), points: roughBig }], { width: 2048, height: 2048 }, roughBig, 'manual-thick', 22);
    expect(thick).not.toBeNull();
    expect(thick!.width).toBeGreaterThanOrEqual(16);
  });

  it('keeps Find Specks and Find Cables mutually exclusive without resurrecting Find Cables on close', () => {
    useEditorStore.getState().newDocument(64, 64, 'white');
    try {
      openFindCables();
      expect(getActiveFindOverlay()).toBe('cables');
      openFindSpecks();
      expect(getActiveFindOverlay()).toBe('specks');
      closeFindSpecks();
      expect(getActiveFindOverlay()).toBe('none');
      openFindSpecks();
      openFindCables();
      expect(getActiveFindOverlay()).toBe('cables');
      closeFindCables();
      expect(getActiveFindOverlay()).toBe('none');
    } finally {
      closeFindCables();
      closeFindSpecks();
      useEditorStore.getState().setDocument(null);
    }
  });

  it('recognizes Ask cable and power line removal requests without stealing compound edits', () => {
    expect(isCableRemovalRequest('remove the cables')).toBe(true);
    expect(isCableRemovalRequest('take the power lines out')).toBe(true);
    expect(isCableRemovalRequest('please erase the overhead wires from the sky')).toBe(true);
    expect(isCableRemovalRequest('remove the cables and wires')).toBe(true);
    expect(isCableRemovalRequest('remove the cables and brighten the photo')).toBe(false);
    expect(isCableRemovalRequest('remove the car')).toBe(false);
  });
});
