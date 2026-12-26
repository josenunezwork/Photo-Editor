import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { buildPortraitTouchUpDocument } from '@/ui/dialogs/touchUpPortraitCommit';

import { linearToSrgb8, oklabToLinearRgb, srgb8ToOklab } from './portraitColor';
import {
  renderEyesPatch,
  renderTeethPatch,
  renderUnderEyesPatch,
} from './portraitRegions';
import { analyzePortraitSkin, applyPortraitSmoothSkinPreview, type PortraitImage } from './portraitSkin';
import { detectPortraitSpots, renderPortraitSpotsPatch } from './portraitSpots';
import { planPortraitFullResRegions } from './touchUpPortraitProtocol';

function labToRgb8(L: number, a: number, b: number): [number, number, number] {
  const lin = new Float32Array(3);
  oklabToLinearRgb(L, a, b, lin, 0);
  return [linearToSrgb8(lin[0]!), linearToSrgb8(lin[1]!), linearToSrgb8(lin[2]!)];
}

function makeSkinCanvas(width: number, height: number, skinLab: readonly [number, number, number]): PortraitImage {
  const data = new Uint8Array(width * height * 4);
  const [sr, sg, sb] = labToRgb8(skinLab[0], skinLab[1], skinLab[2]);
  // Neutral dark-gray frame border so skin sits as an interior portrait subject.
  const marginX = Math.round(width * 0.12);
  const marginY = Math.round(height * 0.10);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const inside = x >= marginX && x < width - marginX && y >= marginY && y < height - marginY;
      const grain = ((x * 37 + y * 17) % 5) - 2;
      if (inside) {
        data[o] = Math.min(255, Math.max(0, sr + grain));
        data[o + 1] = Math.min(255, Math.max(0, sg + grain));
        data[o + 2] = Math.min(255, Math.max(0, sb + grain));
      } else {
        data[o] = 60;
        data[o + 1] = 68;
        data[o + 2] = 74;
      }
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function paintDisc(
  img: PortraitImage,
  cx: number,
  cy: number,
  radius: number,
  rgb: readonly [number, number, number],
  softness = 0.6,
): void {
  const r2 = radius * radius;
  for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(img.height - 1, Math.ceil(cy + radius)); y += 1) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(img.width - 1, Math.ceil(cx + radius)); x += 1) {
      const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d2 > r2) continue;
      const t = Math.sqrt(d2) / Math.max(1, radius);
      const w = t <= softness ? 1 : Math.max(0, 1 - (t - softness) / (1 - softness));
      const o = (y * img.width + x) * 4;
      img.data[o] = Math.round(img.data[o]! * (1 - w) + rgb[0] * w);
      img.data[o + 1] = Math.round(img.data[o + 1]! * (1 - w) + rgb[1] * w);
      img.data[o + 2] = Math.round(img.data[o + 2]! * (1 - w) + rgb[2] * w);
    }
  }
}

describe('Touch Up Portrait kernels and group commit', () => {
  it.each([
    ['light skin', [0.78, 0.042, 0.036] as const],
    ['medium skin', [0.62, 0.052, 0.050] as const],
    ['dark skin', [0.40, 0.048, 0.042] as const],
  ])('detects an isolated red blemish on %s while ignoring a freckle cluster and permanent dark mole', (_label, skinLab) => {
    const img = makeSkinCanvas(220, 220, skinLab);
    const blemishRgb = labToRgb8(skinLab[0] - 0.05, skinLab[1] + 0.048, skinLab[2] + 0.008);
    paintDisc(img, 140, 130, 4.5, blemishRgb, 0.5);

    const freckleRgb = labToRgb8(skinLab[0] - 0.07, skinLab[1] + 0.012, skinLab[2] + 0.022);
    const freckles = [[72, 74], [84, 70], [95, 77], [78, 86], [90, 88], [102, 83], [68, 84]];
    for (const [fx, fy] of freckles) paintDisc(img, fx!, fy!, 3, freckleRgb, 0.5);

    const moleRgb = labToRgb8(Math.max(0.14, skinLab[0] - 0.24), skinLab[1] * 0.6, skinLab[2] * 0.7);
    paintDisc(img, 150, 75, 4, moleRgb, 0.6);

    const skin = analyzePortraitSkin(img);
    expect(skin.skinFraction).toBeGreaterThan(0.45);

    const spots = detectPortraitSpots(img, skin);
    expect(spots.length).toBeGreaterThanOrEqual(1);
    const hitBlemish = spots.some((s) => Math.hypot(s.x * img.width - 140, s.y * img.height - 130) < 7);
    const hitMole = spots.some((s) => Math.hypot(s.x * img.width - 150, s.y * img.height - 75) < 8);
    const hitFreckle = spots.some((s) => freckles.some(([fx, fy]) => Math.hypot(s.x * img.width - fx!, s.y * img.height - fy!) < 6));
    expect(hitBlemish).toBe(true);
    expect(hitMole).toBe(false);
    expect(hitFreckle).toBe(false);

    const patch = renderPortraitSpotsPatch(img, spots);
    expect(patch).not.toBeNull();
    const labBefore = new Float32Array(3);
    const labAfter = new Float32Array(3);
    const bo = (130 * img.width + 140) * 4;
    srgb8ToOklab(img.data[bo]!, img.data[bo + 1]!, img.data[bo + 2]!, labBefore, 0);
    const po = ((130 - patch!.y) * patch!.width + (140 - patch!.x)) * 4;
    srgb8ToOklab(patch!.rgba[po]!, patch!.rgba[po + 1]!, patch!.rgba[po + 2]!, labAfter, 0);
    expect(labAfter[1]!).toBeLessThan(labBefore[1]! - 0.02);
  });

  it('heals a manual spot right next to the photo edge instead of silently skipping it', () => {
    const img = makeSkinCanvas(140, 140, [0.64, 0.048, 0.045]);
    // Fill top-left corner with uniform skin so an edge blemish has clean donor skin nearby.
    const [sr, sg, sb] = labToRgb8(0.64, 0.048, 0.045);
    for (let y = 0; y < 50; y += 1) {
      for (let x = 0; x < 50; x += 1) {
        const o = (y * img.width + x) * 4;
        img.data[o] = sr; img.data[o + 1] = sg; img.data[o + 2] = sb; img.data[o + 3] = 255;
      }
    }
    const redBlemish = labToRgb8(0.55, 0.11, 0.04);
    paintDisc(img, 4, 4, 4, redBlemish, 0.7);

    const patch = renderPortraitSpotsPatch(img, [{ id: 'edge-1', x: 4 / 140, y: 4 / 140, radius: 6 / 140, auto: false }]);
    expect(patch).not.toBeNull();
    const labBefore = new Float32Array(3);
    const labAfter = new Float32Array(3);
    const bo = (4 * img.width + 4) * 4;
    srgb8ToOklab(img.data[bo]!, img.data[bo + 1]!, img.data[bo + 2]!, labBefore, 0);
    const po = ((4 - patch!.y) * patch!.width + (4 - patch!.x)) * 4;
    expect(patch!.rgba[po + 3]!).toBeGreaterThan(180);
    srgb8ToOklab(patch!.rgba[po]!, patch!.rgba[po + 1]!, patch!.rgba[po + 2]!, labAfter, 0);
    expect(labAfter[1]!).toBeLessThan(labBefore[1]! - 0.025);
  });

  it('cleans yellow teeth under the eye-white ceiling and rejects clicks that land on cheek skin', () => {
    const img = makeSkinCanvas(200, 200, [0.66, 0.05, 0.048]);
    const lipRgb = labToRgb8(0.52, 0.11, 0.03);
    const toothRgb = labToRgb8(0.74, 0.012, 0.055);
    for (let y = 128; y <= 162; y += 1) {
      for (let x = 68; x <= 132; x += 1) {
        const isTooth = y >= 138 && y <= 152 && x >= 78 && x <= 122;
        const rgb = isTooth ? toothRgb : lipRgb;
        const o = (y * img.width + x) * 4;
        img.data[o] = rgb[0];
        img.data[o + 1] = rgb[1];
        img.data[o + 2] = rgb[2];
      }
    }

    // Clicking cheek skin must be rejected rather than bleaching a patch of skin.
    const cheekClick = renderTeethPatch(img, [{ id: 'cheek', x: 50 / 200, y: 80 / 200 }], 0.76);
    expect(cheekClick.patch).toBeNull();
    expect(cheekClick.foundPixels).toBe(0);
    expect(cheekClick.rejectedClicks).toBe(1);

    // Clicking a real tooth finds teeth, reduces yellow, and stays under the eye-white ceiling.
    const eyeWhiteCeiling = 0.76;
    const result = renderTeethPatch(img, [{ id: 't1', x: 100 / 200, y: 145 / 200 }], eyeWhiteCeiling);
    expect(result.patch).not.toBeNull();
    expect(result.foundPixels).toBeGreaterThan(200);
    expect(result.rejectedClicks).toBe(0);

    const lab = new Float32Array(3);
    let maxToothL = 0;
    let sumToothB = 0;
    let count = 0;
    const p = result.patch!;
    for (let py = 0; py < p.height; py += 1) {
      for (let px = 0; px < p.width; px += 1) {
        const o = (py * p.width + px) * 4;
        if (p.rgba[o + 3]! < 160) continue;
        srgb8ToOklab(p.rgba[o]!, p.rgba[o + 1]!, p.rgba[o + 2]!, lab, 0);
        if (lab[0]! > maxToothL) maxToothL = lab[0]!;
        sumToothB += lab[2]!;
        count += 1;
      }
    }
    expect(count).toBeGreaterThan(100);
    expect(sumToothB / count).toBeLessThan(0.032);
    expect(sumToothB / count).toBeGreaterThan(0);
    expect(maxToothL).toBeLessThanOrEqual(eyeWhiteCeiling + 0.008);
  });

  it('lightens under-eye shadow toward adjacent cheek skin while preserving narrow folds and pores', () => {
    const img = makeSkinCanvas(180, 180, [0.58, 0.048, 0.044]);
    const shadeRgb = labToRgb8(0.47, 0.044, 0.032);
    const foldRgb = labToRgb8(0.32, 0.038, 0.028);
    for (let y = 70; y <= 92; y += 1) {
      for (let x = 55; x <= 125; x += 1) {
        const rgb = Math.abs(y - 80) <= 1 ? foldRgb : shadeRgb;
        const o = (y * img.width + x) * 4;
        img.data[o] = rgb[0];
        img.data[o + 1] = rgb[1];
        img.data[o + 2] = rgb[2];
      }
    }
    // Add one bright pore specular peak inside the shadowed zone to confirm `(origL - fineL)` is preserved.
    const poreO = (86 * img.width + 95) * 4;
    img.data[poreO] = Math.min(255, img.data[poreO]! + 28);
    img.data[poreO + 1] = Math.min(255, img.data[poreO + 1]! + 28);
    img.data[poreO + 2] = Math.min(255, img.data[poreO + 2]! + 28);

    const patch = renderUnderEyesPatch(img, [
      { id: 'ue-1', radius: 0.09, points: [{ x: 65 / 180, y: 82 / 180 }, { x: 115 / 180, y: 82 / 180 }] },
    ]);
    expect(patch).not.toBeNull();
    const p = patch!;

    const shadeIdx = ((86 - p.y) * p.width + (90 - p.x)) * 4;
    const poreIdx = ((86 - p.y) * p.width + (95 - p.x)) * 4;
    const foldIdx = ((80 - p.y) * p.width + (90 - p.x)) * 4;
    const labShade = new Float32Array(3);
    const labPore = new Float32Array(3);
    srgb8ToOklab(p.rgba[shadeIdx]!, p.rgba[shadeIdx + 1]!, p.rgba[shadeIdx + 2]!, labShade, 0);
    srgb8ToOklab(p.rgba[poreIdx]!, p.rgba[poreIdx + 1]!, p.rgba[poreIdx + 2]!, labPore, 0);
    expect(p.rgba[shadeIdx + 3]!).toBeGreaterThan(120);
    expect(labShade[0]!).toBeGreaterThan(0.50);
    // Pore micro-peak stays distinctly brighter than its neighbour (not flat-clipped to targetL).
    expect(labPore[0]!).toBeGreaterThan(labShade[0]! + 0.04);
    expect(p.rgba[foldIdx + 3]!).toBeLessThan(p.rgba[shadeIdx + 3]! * 0.4);
  });

  it('measures eyes locally without enlarging them and removes flash red-eye inside the pupil', () => {
    const img = makeSkinCanvas(200, 200, [0.64, 0.048, 0.046]);
    const scleraRgb = labToRgb8(0.80, 0.024, 0.024);
    for (let y = 85; y <= 105; y += 1) {
      for (let x = 72; x <= 128; x += 1) {
        const nx = (x - 100) / 28;
        const ny = (y - 95) / 10;
        if (nx * nx + ny * ny <= 1) {
          const o = (y * img.width + x) * 4;
          img.data[o] = scleraRgb[0];
          img.data[o + 1] = scleraRgb[1];
          img.data[o + 2] = scleraRgb[2];
        }
      }
    }
    paintDisc(img, 100, 95, 11, labToRgb8(0.32, 0.04, 0.05), 0.9);
    paintDisc(img, 100, 95, 4, [210, 32, 32], 0.85);

    const res = renderEyesPatch(img, [{ id: 'e1', x: 101 / 200, y: 96 / 200 }]);
    expect(res.patch).not.toBeNull();
    expect(res.eyes).toHaveLength(1);
    expect(res.scleraCeilingL).not.toBeNull();
    const p = res.patch!;
    const po = ((95 - p.y) * p.width + (100 - p.x)) * 4;
    expect(p.rgba[po]!).toBeLessThan(100);
    expect(p.rgba[po + 3]!).toBe(255);
  });

  it('keeps the eye ring centered on a pupil with a bright catchlight instead of jumping onto dark upper eyelashes', () => {
    const img = makeSkinCanvas(400, 400, [0.64, 0.048, 0.046]);
    const scleraRgb = labToRgb8(0.82, 0.015, 0.015);
    for (let y = 186; y <= 214; y += 1) {
      for (let x = 160; x <= 240; x += 1) {
        const nx = (x - 200) / 40;
        const ny = (y - 200) / 14;
        if (nx * nx + ny * ny <= 1) {
          const o = (y * img.width + x) * 4;
          img.data[o] = scleraRgb[0]; img.data[o + 1] = scleraRgb[1]; img.data[o + 2] = scleraRgb[2];
        }
      }
    }
    // Brown iris + dark pupil + bright window catchlight in the center of the pupil
    paintDisc(img, 200, 200, 14, labToRgb8(0.30, 0.04, 0.04), 0.9);
    paintDisc(img, 200, 200, 6, [18, 16, 16], 0.9);
    paintDisc(img, 200, 200, 2.2, [245, 245, 245], 0.95);
    // Thick black upper eyelash stripe 11 px above the pupil center
    for (let y = 187; y <= 190; y += 1) {
      for (let x = 168; x <= 232; x += 1) {
        const o = (y * img.width + x) * 4;
        img.data[o] = 10; img.data[o + 1] = 10; img.data[o + 2] = 10;
      }
    }

    const res = renderEyesPatch(img, [{ id: 'e-lash', x: 201 / 400, y: 200 / 400 }]);
    expect(res.eyes).toHaveLength(1);
    const measuredY = res.eyes[0]!.y * 400;
    const measuredX = res.eyes[0]!.x * 400;
    expect(Math.abs(measuredY - 200)).toBeLessThanOrEqual(3);
    expect(Math.abs(measuredX - 200)).toBeLessThanOrEqual(3);
  });

  it('places Under Eyes below Skin, inserts above the active layer below overlays, and skips readback for Skin-only', () => {
    const base = createRasterLayer({ name: 'Portrait', width: 64, height: 64 });
    const overlay = createRasterLayer({ name: 'Title Overlay', width: 64, height: 64 });
    const before = createDocument({
      name: 'Portrait.jpg',
      width: 64,
      height: 64,
      layers: [base, overlay],
      activeLayerId: base.id,
    });
    const skinAlpha = new Uint8Array(32 * 32).fill(200);
    const tinyPatch = new Uint8Array(8 * 8 * 4).fill(180);

    const planned = buildPortraitTouchUpDocument(before, {
      skin: { width: 32, height: 32, alpha8: skinAlpha.buffer, spotSize: 16, opacity: 0.33 },
      layers: [
        { kind: 'spots', x: 10, y: 10, width: 8, height: 8, rgba: tinyPatch.slice().buffer, opacity: 0.4 },
        { kind: 'under-eyes', x: 12, y: 18, width: 8, height: 8, rgba: tinyPatch.slice().buffer, opacity: 0.3 },
        { kind: 'teeth', x: 20, y: 40, width: 8, height: 8, rgba: tinyPatch.slice().buffer, opacity: 0.3 },
        { kind: 'eyes', x: 14, y: 12, width: 8, height: 8, rgba: tinyPatch.slice().buffer, opacity: 0.3 },
      ],
    });
    expect('error' in planned).toBe(false);
    if ('error' in planned) return;

    expect(planned.group.type).toBe('group');
    expect(planned.group.blendMode).toBe('pass-through');
    // Under Eyes sits BELOW Skin so live Smooth Skin smooths right through lightened under-eyes.
    expect(planned.children.map((l) => l.name)).toEqual(['Spots', 'Under Eyes', 'Skin', 'Teeth', 'Eyes']);
    expect(planned.children.every((l) => l.parentId === planned.group.id)).toBe(true);
    // Group inserts directly above the active Portrait layer and BELOW the Title Overlay layer.
    expect(planned.after.layers[0]?.id).toBe(base.id);
    expect(planned.after.layers[1]?.id).toBe(planned.group.id);
    expect(planned.after.layers[planned.after.layers.length - 1]?.id).toBe(overlay.id);

    // Skin-only state plans ZERO full-res regions (no 96 MB readback on 24 MP).
    const skinOnly = planPortraitFullResRegions(6000, 4000, {
      spots: [],
      underEyeStrokes: [],
      teethClicks: [],
      eyeClicks: [],
      strengths: { spots: 40, skin: 33, underEyes: 30, teeth: 30, eyes: 30 },
    });
    expect(skinOnly.spots).toHaveLength(0);
    expect(skinOnly.underEyes).toBeNull();
    expect(skinOnly.eyes).toHaveLength(0);
    expect(skinOnly.teeth).toBeNull();

    // Smooth Skin preview kernel is deterministic with `toneSigma = spotSize * 8`.
    const img = makeSkinCanvas(64, 64, [0.60, 0.05, 0.045]);
    const smoothed = applyPortraitSmoothSkinPreview(img, new Float32Array(64 * 64).fill(1), 12, 0.33);
    expect(smoothed.length).toBe(img.data.length);
  });
});
