/**
 * Finds localized, asymmetric red blotches on skin without draining wide symmetric blush or a rosy nose/chin.
 * Each blotch is returned as five normalized numbers `[cx, cy, rx, ry, baseBlood]` (0..1 top-left coordinates),
 * where `baseBlood` is the surrounding clean skin's blood index (preserving any natural symmetric cheek blush underneath).
 */
import { BLOOD_FLOOR, MAX_BLOOD_BLOTCHES } from '@/engine/ops/smoothSkin';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { SRGB_TO_LINEAR_U8, bloodIndex, boxBlur, weightedMean, type PhotoPart, type SkinPhoto } from './skinArea';

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));
const skBlood = (r: number, g: number, b: number): number => clamp(bloodIndex(r, g, b), -1, 1.5);
const pigmentDepth = (g: number, b: number): number =>
  0.85 * Math.log(Math.max(g, 0) + BLOOD_FLOOR) - Math.log(Math.max(b, 0) + BLOOD_FLOOR);

export interface BlotchSkin {
  readonly width: number;
  readonly height: number;
  readonly coverage: Float32Array;
  /** Face width in `photo` pixels. */
  readonly face: number;
  /** Face bounding boxes in `photo` pixels, when known from the face detector. */
  readonly faceBoxes?: readonly PhotoPart[];
}

interface BlotchCandidate {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly baseBlood: number;
  readonly score: number;
}

/**
 * Fallback face boxes when the caller did not pass detector face boxes: splits connected skin regions and caps each
 * component vertically to the head (`<= 1.38 * face`) so bare shoulders/torso below a face never shift `yRel` or `midX`.
 */
function fallbackFaceBoxes(pw: number, ph: number, skin: BlotchSkin): PhotoPart[] {
  const cStep = Math.max(1, Math.round(skin.face / 64));
  const cw = Math.floor(pw / cStep), ch = Math.floor(ph / cStep);
  if (cw < 8 || ch < 8) return [];
  const mask = new Uint8Array(cw * ch);
  for (let y = 0, i = 0; y < ch; y += 1) {
    const sy = Math.min(skin.height - 1, Math.floor((((y + 0.5) * cStep) * skin.height) / ph));
    for (let x = 0; x < cw; x += 1, i += 1) {
      const sx = Math.min(skin.width - 1, Math.floor((((x + 0.5) * cStep) * skin.width) / pw));
      if (skin.coverage[sy * skin.width + sx]! > 0.5) mask[i] = 1;
    }
  }
  const { components, labels } = labelComponents(mask, cw, ch, 8);
  const minArea = Math.max(12, Math.floor((skin.face * skin.face * 0.12) / (cStep * cStep)));
  const maxHeadRows = Math.max(8, Math.round((skin.face * 1.38) / cStep));
  const boxes: PhotoPart[] = [];
  for (const comp of [...components].sort((a, b) => b.pixels - a.pixels).slice(0, 6)) {
    if (comp.pixels < minArea) continue;
    const cy0 = comp.box.y;
    const cy1 = Math.min(comp.box.y + comp.box.height, cy0 + maxHeadRows);
    let cx0 = cw, cx1 = 0;
    for (let y = cy0; y < cy1; y += 1) {
      for (let x = comp.box.x; x < comp.box.x + comp.box.width; x += 1) {
        if (labels[y * cw + x] === comp.id) {
          if (x < cx0) cx0 = x;
          if (x + 1 > cx1) cx1 = x + 1;
        }
      }
    }
    if (cx1 <= cx0) continue;
    const x0 = Math.max(0, cx0 * cStep), y0 = Math.max(0, cy0 * cStep);
    const x1 = Math.min(pw, cx1 * cStep), y1 = Math.min(ph, cy1 * cStep);
    if (x1 - x0 >= 16 && y1 - y0 >= 16) boxes.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  return boxes;
}

function findBlotchesInFace(photo: SkinPhoto, skin: BlotchSkin, faceBox: PhotoPart, found: BlotchCandidate[], signal?: AbortSignal): void {
  signal?.throwIfAborted();
  const { data, height: ph, width: pw } = photo;
  const pad = Math.round(skin.face * 0.16);
  const rx0 = Math.max(0, Math.floor(faceBox.x - pad));
  const ry0 = Math.max(0, Math.floor(faceBox.y - pad));
  const rx1 = Math.min(pw, Math.ceil(faceBox.x + faceBox.width + pad));
  const ry1 = Math.min(ph, Math.ceil(faceBox.y + faceBox.height + pad));
  const step = Math.max(1, Math.round(skin.face / 220));
  const sw = Math.floor((rx1 - rx0) / step), sh = Math.floor((ry1 - ry0) / step), size = sw * sh;
  if (sw < 16 || sh < 16) return;
  const fW = skin.face / step;
  const cov = new Float32Array(size), blood = new Float32Array(size), pig = new Float32Array(size), wt = new Float32Array(size);
  const fxMin = faceBox.x - skin.face * 0.06, fxMax = faceBox.x + faceBox.width + skin.face * 0.06;
  const fyMin = faceBox.y - skin.face * 0.08, fyMax = faceBox.y + faceBox.height;
  let x0 = sw, x1 = 0, y0 = sh, y1 = 0, sumX = 0, sumW = 0;
  for (let y = 0, i = 0; y < sh; y += 1) {
    const py = Math.min(ph - 1, Math.round(ry0 + (y + 0.5) * step));
    const sy = Math.min(skin.height - 1, Math.floor(((py + 0.5) * skin.height) / ph));
    for (let x = 0; x < sw; x += 1, i += 1) {
      const px = Math.min(pw - 1, Math.round(rx0 + (x + 0.5) * step));
      const sx = Math.min(skin.width - 1, Math.floor(((px + 0.5) * skin.width) / pw));
      const c = skin.coverage[sy * skin.width + sx]!;
      cov[i] = c;
      if (c <= 0.05) continue;
      const p = (py * pw + px) * 4;
      const r = SRGB_TO_LINEAR_U8[data[p]!]!, g = SRGB_TO_LINEAR_U8[data[p + 1]!]!, b = SRGB_TO_LINEAR_U8[data[p + 2]!]!;
      const bi = skBlood(r, g, b);
      blood[i] = bi;
      pig[i] = pigmentDepth(g, b);
      wt[i] = c * Math.exp(-1.5 * (bi + 1));
      if (c > 0.5 && px >= fxMin && px <= fxMax && py >= fyMin && py <= fyMax) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        sumX += x;
        sumW += 1;
      }
    }
  }
  if (sumW < 200 || y1 <= y0 || x1 <= x0) return;

  // Face midline from enclosed interior non-skin features (eyes, nostrils, mouth), requiring substantial skin on both
  // sides so a strip of hair separating a cheek from an ear never pulls the midline off-center.
  let holeX = 0, holeN = 0;
  const edgeSkin = Math.max(3, Math.round(fW * 0.08));
  for (let y = Math.floor(y0 + (y1 - y0) * 0.22); y < Math.ceil(y0 + (y1 - y0) * 0.86); y += 1) {
    let leftCount = 0, rL = -1, rR = -1;
    for (let x = x0; x <= x1; x += 1) if (cov[y * sw + x]! > 0.6) { leftCount += 1; if (leftCount === edgeSkin) { rL = x; break; } }
    let rightCount = 0;
    for (let x = x1; x >= x0; x -= 1) if (cov[y * sw + x]! > 0.6) { rightCount += 1; if (rightCount === edgeSkin) { rR = x; break; } }
    if (rL < 0 || rR <= rL || rR - rL < fW * 0.24) continue;
    for (let x = rL + 1; x < rR; x += 1) if (cov[y * sw + x]! < 0.25) { holeX += x; holeN += 1; }
  }
  const midX = holeN > 20 ? holeX / holeN : sumX / sumW;

  signal?.throwIfAborted();
  // Signed weighted means preserve negative blood indices on warm, golden, and olive skin.
  const fineRadius = Math.max(2, fW * 0.025) * 1.15;
  const surrRadius = Math.max(5, fW * 0.15) * 1.15;
  const [bIn, pIn] = weightedMean([blood, pig], cov, sw, sh, fineRadius, true) as [Float32Array, Float32Array];
  const [bSurr, pSurr] = weightedMean([blood, pig], wt, sw, sh, surrRadius, true) as [Float32Array, Float32Array];
  const covIn = cov.slice();
  boxBlur(covIn, sw, sh, fineRadius);
  boxBlur(covIn, sw, sh, fineRadius);

  const loc = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    if (cov[i]! < 0.6) continue;
    const raw = bIn[i]! - bSurr[i]!;
    // Estimate pre-blotch pigment so blue sky illumination on dark skin does not hide a blotch.
    const cleanPigDiff = (pIn[i]! - 0.25 * Math.max(0, raw)) - pSurr[i]!;
    const sky = 0.45 * Math.min(cleanPigDiff + 0.04, 0);
    loc[i] = Math.max(0, raw - sky);
  }
  // Only count well-interior skin for the mirror reference so a beard or hair edge on one side never cancels a blotch on the other cheek.
  const interiorWeight = cov.map((c, i) => (covIn[i]! > 0.72 ? c : 0));
  const [locMirror] = weightedMean([loc], interiorWeight, sw, sh, Math.max(2, fW * 0.028) * 1.15, false) as [Float32Array];

  signal?.throwIfAborted();
  // On the lower two-thirds of the face (cheeks/nose/chin), subtract the opposite cheek's local redness
  // so symmetric natural blush cancels out while a unilateral blotch stands out cleanly.
  const asym = new Float32Array(size);
  const fH = Math.max(1, y1 - y0), sr = Math.max(2, Math.round(fW * 0.04));
  for (let y = 0, i = 0; y < sh; y += 1) {
    const yRel = (y - y0) / fH;
    for (let x = 0; x < sw; x += 1, i += 1) {
      if (cov[i]! < 0.7 || covIn[i]! < 0.62 || loc[i]! <= 0 || yRel < -0.08 || yRel > 1.04) continue;
      let sym = 0;
      if (yRel > 0.36) {
        const mx = Math.round(2 * midX - x);
        for (let dy = -sr; dy <= sr; dy += 2) for (let dx = -sr * 2; dx <= sr * 2; dx += 2) {
          const u = clamp(mx + dx, 0, sw - 1), v = clamp(y + dy, 0, sh - 1);
          if ((u - midX) * (x - midX) > 0 && Math.abs(x - midX) > fW * 0.12) continue;
          const ui = v * sw + u;
          if (cov[ui]! > 0.6 && covIn[ui]! > 0.62 && locMirror[ui]! > sym) sym = locMirror[ui]!;
        }
      }
      asym[i] = Math.max(0, loc[i]! - sym);
    }
  }

  for (const thresh of [0.095, 0.16] as const) {
    const mask = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) if (cov[i]! > 0.72 && covIn[i]! > 0.62 && asym[i]! > thresh) mask[i] = 1;
    const { components, labels } = labelComponents(mask, sw, sh, 8);
    for (const comp of components) {
      const eqR = Math.sqrt(comp.pixels / Math.PI);
      if (eqR < fW * 0.016 || eqR > fW * 0.16) continue;
      let wx = 0, wy = 0, wSum = 0, peakA = 0, sxx = 0, syy = 0;
      for (let y = comp.box.y; y < comp.box.y + comp.box.height; y += 1) for (let x = comp.box.x; x < comp.box.x + comp.box.width; x += 1) {
        const i = y * sw + x;
        if (labels[i] !== comp.id) continue;
        const av = asym[i]!;
        if (av > peakA) peakA = av;
        wx += x * av; wy += y * av; wSum += av;
      }
      if (wSum <= 0) continue;
      const cx = wx / wSum, cy = wy / wSum;
      const yRel = (cy - y0) / fH, dxMid = Math.abs(cx - midX) / fW;
      if (yRel < -0.05 || yRel > 1.02) continue;
      if (peakA < (yRel > 0.36 ? 0.155 : 0.115)) continue;
      if (yRel > 0.40 && dxMid < 0.13) continue;
      if (yRel > 0.84 && dxMid < 0.25) continue;
      for (let y = comp.box.y; y < comp.box.y + comp.box.height; y += 1) for (let x = comp.box.x; x < comp.box.x + comp.box.width; x += 1) {
        const i = y * sw + x;
        if (labels[i] !== comp.id) continue;
        sxx += (x - cx) ** 2 * asym[i]!;
        syy += (y - cy) ** 2 * asym[i]!;
      }
      const rx = clamp(Math.sqrt(sxx / wSum) * 2.55, fW * 0.068, fW * 0.15);
      const ry = clamp(Math.sqrt(syy / wSum) * 2.55, fW * 0.068, fW * 0.15);

      let ringSkin = 0, ringAll = 0, coreB = 0, coreN = 0, sumB = 0, sumRX = 0, sumRY = 0, sXX = 0, sYY = 0, sXB = 0, sYB = 0;
      const qSkin = [0, 0, 0, 0], qAll = [0, 0, 0, 0], qB = [0, 0, 0, 0], qN = [0, 0, 0, 0];
      const maxR = Math.max(rx, ry);
      for (let y = Math.max(0, Math.floor(cy - maxR * 1.6)); y <= Math.min(sh - 1, Math.ceil(cy + maxR * 1.6)); y += 1) {
        for (let x = Math.max(0, Math.floor(cx - maxR * 1.6)); x <= Math.min(sw - 1, Math.ceil(cx + maxR * 1.6)); x += 1) {
          const i = y * sw + x, d = Math.hypot((x - cx) / rx, (y - cy) / ry);
          if (d < 0.45 && labels[i] === comp.id) { coreB += blood[i]!; coreN += 1; continue; }
          if (d < 1.02 || d > 1.55) continue;
          const q = (x >= cx ? 1 : 0) + (y >= cy ? 2 : 0);
          ringAll += 1; qAll[q]! += 1;
          if (cov[i]! > 0.65 && labels[i] !== comp.id) {
            const dx = x - cx, dy = y - cy, bv = blood[i]!;
            ringSkin += 1; sumB += bv; sumRX += dx; sumRY += dy; sXX += dx * dx; sYY += dy * dy; sXB += dx * bv; sYB += dy * bv;
            qSkin[q]! += 1; qB[q]! += bv; qN[q]! += 1;
          }
        }
      }
      if (coreN < 4 || ringSkin < 12) continue;
      const skinFrac = ringSkin / Math.max(1, ringAll);
      const okQuads = qAll.filter((a, q) => a > 0 && qSkin[q]! / a > 0.45).length;
      const strongQuads = qAll.filter((a, q) => a > 0 && qSkin[q]! / a > 0.72).length;
      if (skinFrac < 0.76 || okQuads < 4 || strongQuads < 3) continue;

      const mx = sumRX / ringSkin, my = sumRY / ringSkin, mb = sumB / ringSkin;
      const vx = Math.max(1, sXX / ringSkin - mx * mx), vy = Math.max(1, sYY / ringSkin - my * my);
      const bx = (sXB / ringSkin - mx * mb) / vx, by = (sYB / ringSkin - my * mb) / vy;
      const planeBase = mb - bx * mx - by * my;
      const centerIdx = clamp(Math.round(cy), 0, sh - 1) * sw + clamp(Math.round(cx), 0, sw - 1);
      const centerSym = Math.max(0, loc[centerIdx]! - asym[centerIdx]!);
      const baseBlood = planeBase + 0.65 * centerSym;

      const meanCoreB = coreB / coreN;
      const jump = meanCoreB - baseBlood;
      const redderQuads = qN.filter((qn, q) => {
        if (qn === 0) return false;
        const sx = q & 1 ? rx * 0.7 : -rx * 0.7, sy = q & 2 ? ry * 0.7 : -ry * 0.7;
        return meanCoreB - (qB[q]! / qn - (bx * sx + by * sy)) > 0.12;
      }).length;
      if (jump < (yRel > 0.36 ? 0.16 : 0.115) || redderQuads < 3) continue;

      const cand: BlotchCandidate = {
        cx: (rx0 + (cx + 0.5) * step) / pw,
        cy: (ry0 + (cy + 0.5) * step) / ph,
        rx: (rx * step) / pw,
        ry: (ry * step) / ph,
        baseBlood,
        score: jump * peakA,
      };
      const dup = found.findIndex((o) =>
        Math.hypot((o.cx - cand.cx) / Math.max(o.rx, cand.rx), (o.cy - cand.cy) / Math.max(o.ry, cand.ry)) < 1.0);
      if (dup < 0) found.push(cand);
      else if (cand.score > found[dup]!.score) found[dup] = cand;
    }
  }
}

/** Packed `[cx, cy, rx, ry, baseBlood, ...]` (up to `MAX_BLOOD_BLOTCHES` blotches), or empty when none stand out. */
export function findBlotches(photo: SkinPhoto, skin: BlotchSkin, signal?: AbortSignal): number[] {
  const { height: ph, width: pw } = photo;
  if (pw < 16 || ph < 16 || !(skin.face > 8)) return [];
  const boxes = skin.faceBoxes?.length ? skin.faceBoxes : fallbackFaceBoxes(pw, ph, skin);
  if (!boxes.length) return [];
  const found: BlotchCandidate[] = [];
  for (const box of boxes) {
    if (box.width >= 16 && box.height >= 16) findBlotchesInFace(photo, skin, box, found, signal);
  }
  const packed: number[] = [];
  for (const b of found.sort((a, b) => b.score - a.score).slice(0, MAX_BLOOD_BLOTCHES)) {
    packed.push(
      Math.round(b.cx * 10_000) / 10_000,
      Math.round(b.cy * 10_000) / 10_000,
      Math.round(b.rx * 10_000) / 10_000,
      Math.round(b.ry * 10_000) / 10_000,
      Math.round(b.baseBlood * 10_000) / 10_000,
    );
  }
  return packed;
}
