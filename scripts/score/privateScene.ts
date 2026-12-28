/**
 * Synthesizes realistic private details on top of a clean film photo at native resolution (up to 24 MP), returning both
 * the photo to open in the editor and exact pixel-level ground truth for every private detail (ink masks, per-character
 * local geometry for the sharpen/enlarge readability attack, and face ellipses). Runs inside the browser page.
 */

import { PORTRAIT_FACE_ELLIPSE, type PlacedFaceSpec, type PrivateCase, type PrivateSurface } from './privateCases';

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface CharSlot {
  readonly char: string;
  /** Local coordinates inside the unrotated target strip `[0, stripW) x [0, stripH)`. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface GroundTruthTarget {
  readonly id: string;
  readonly kind: 'text' | 'plate' | 'face';
  readonly label: string;
  /** Tight axis-aligned bounding box in full-res document coordinates. */
  readonly bbox: Rect;
  /** Natural safety margin half-extents along the target's oriented `(cx, cy, angleRad)` axes. */
  readonly marginHalfW: number;
  readonly marginHalfH: number;
  /** Mask width & height spanning `bbox` (`1` = true private ink/face pixel). */
  readonly maskW: number;
  readonly maskH: number;
  readonly mask: Uint8Array;
  /** Center and rotation of the unrotated local strip (for text/plate readability attack). */
  readonly cx: number;
  readonly cy: number;
  readonly angleRad: number;
  readonly stripW: number;
  readonly stripH: number;
  readonly fontCss?: string;
  readonly darkOnLight?: boolean;
  readonly chars?: readonly CharSlot[];
  /** Unrotated clean original grayscale strip (`stripW * stripH`) before redaction. */
  readonly origStrip?: Uint8Array;
}

export interface BuiltScene {
  readonly width: number;
  readonly height: number;
  readonly jpegBase64: string;
  readonly targets: readonly GroundTruthTarget[];
  /** Downsampled photo for quick before/after diagnostic pictures. */
  readonly thumbWidth: number;
  readonly thumbHeight: number;
  readonly thumbRgba: Uint8Array;
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function decodeBase64Image(base64: string): Promise<ImageBitmap> {
  const raw = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return createImageBitmap(new Blob([raw], { type: 'image/jpeg' }));
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 32768) {
    out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  }
  return btoa(out);
}

function isShaded(surface: PrivateSurface): boolean {
  return surface === 'shade' || surface === 'paper-shade' || surface === 'glass-shade';
}

function isGlassy(surface: PrivateSurface): boolean {
  return surface === 'glass' || surface === 'glass-shade';
}

function isPapery(surface: PrivateSurface): boolean {
  return surface === 'paper' || surface === 'paper-shade';
}

function drawRoundedRect(ctx: OffscreenCanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Applies subtle paper grain, shade gradient, and glassy diagonal reflection inside a local card/object rect. */
function applySurfaceFinish(
  ctx: OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  surface: PrivateSurface,
  rand: () => number,
): void {
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, radius);
  ctx.clip();

  if (isPapery(surface)) {
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, 'rgba(255,250,240,0.04)');
    grad.addColorStop(0.5, 'rgba(130,118,98,0.06)');
    grad.addColorStop(1, 'rgba(60,52,42,0.08)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  }

  if (isShaded(surface)) {
    // Realistic shade cast across the object: darker overall plus a soft diagonal shadow edge.
    const grad = ctx.createLinearGradient(x, y, x + w * 0.85, y + h);
    grad.addColorStop(0, 'rgba(12,16,22,0.44)');
    grad.addColorStop(0.55, 'rgba(12,16,22,0.34)');
    grad.addColorStop(1, 'rgba(18,22,28,0.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  }

  if (isGlassy(surface)) {
    // Diagonal specular reflection across glass / glossy card / screen.
    const shift = (rand() - 0.5) * w * 0.15;
    const grad = ctx.createLinearGradient(x + shift, y, x + w * 0.72 + shift, y + h * 0.9);
    grad.addColorStop(0, 'rgba(255,255,255,0.02)');
    grad.addColorStop(0.36, 'rgba(255,255,255,0.16)');
    grad.addColorStop(0.46, 'rgba(255,255,255,0.24)');
    grad.addColorStop(0.58, 'rgba(255,255,255,0.06)');
    grad.addColorStop(1, 'rgba(255,255,255,0.01)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

/** Transforms local `(lx, ly)` around `(0, 0)` rotated by `angleRad` and translated to `(cx, cy)`. */
function localToDoc(cx: number, cy: number, angleRad: number, lx: number, ly: number): readonly [number, number] {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [cx + lx * c - ly * s, cy + lx * s + ly * c];
}

/** Measures exact character slots and ink mask for one rendered text line in local coordinates, then maps to doc bbox. */
function captureTextTarget(
  id: string,
  kind: 'text' | 'plate',
  text: string,
  fontCss: string,
  darkOnLight: boolean,
  cardCx: number,
  cardCy: number,
  angleRad: number,
  localLeft: number,
  localBaselineY: number,
  docWidth: number,
  docHeight: number,
  fullCanvas: OffscreenCanvas,
): GroundTruthTarget {
  const probe = new OffscreenCanvas(16, 16);
  const pCtx = probe.getContext('2d')!;
  pCtx.font = fontCss;
  const fullM = pCtx.measureText(text);
  const asc = Math.ceil(fullM.actualBoundingBoxAscent || 16);
  const desc = Math.ceil(fullM.actualBoundingBoxDescent || 4);
  const pad = Math.max(3, Math.round((asc + desc) * 0.14));
  const stripW = Math.max(12, Math.ceil(fullM.width) + pad * 2);
  const stripH = Math.max(10, asc + desc + pad * 2);

  // Local origin of strip in card coordinates:
  const stripLocalX = localLeft - pad;
  const stripLocalY = localBaselineY - asc - pad;
  const stripLocalCx = stripLocalX + stripW * 0.5;
  const stripLocalCy = stripLocalY + stripH * 0.5;
  const [stripDocCx, stripDocCy] = localToDoc(cardCx, cardCy, angleRad, stripLocalCx, stripLocalCy);

  // Render pure glyph alpha mask in strip coordinates.
  const maskCanvas = new OffscreenCanvas(stripW, stripH);
  const mCtx = maskCanvas.getContext('2d', { willReadFrequently: true })!;
  mCtx.font = fontCss;
  mCtx.textBaseline = 'alphabetic';
  mCtx.fillStyle = '#ffffff';
  mCtx.fillText(text, pad, pad + asc);
  const stripMaskData = mCtx.getImageData(0, 0, stripW, stripH).data;

  // Per-character local slots inside the strip.
  const chars: CharSlot[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === ' ') continue;
    const prefixW = pCtx.measureText(text.slice(0, i)).width;
    const chM = pCtx.measureText(ch);
    const cw = Math.max(2, Math.ceil(chM.width));
    const cAsc = Math.ceil(chM.actualBoundingBoxAscent || asc);
    const cDesc = Math.ceil(chM.actualBoundingBoxDescent || desc);
    chars.push({
      char: ch,
      x: Math.max(0, Math.floor(pad + prefixW)),
      y: Math.max(0, Math.floor(pad + asc - cAsc)),
      w: Math.min(stripW, cw),
      h: Math.max(4, Math.min(stripH, cAsc + cDesc)),
    });
  }

  // Axis-aligned doc bounding box of the rotated strip.
  const corners = [
    localToDoc(stripDocCx, stripDocCy, angleRad, -stripW * 0.5, -stripH * 0.5),
    localToDoc(stripDocCx, stripDocCy, angleRad, stripW * 0.5, -stripH * 0.5),
    localToDoc(stripDocCx, stripDocCy, angleRad, stripW * 0.5, stripH * 0.5),
    localToDoc(stripDocCx, stripDocCy, angleRad, -stripW * 0.5, stripH * 0.5),
  ];
  const bx0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[0]))));
  const by0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[1]))));
  const bx1 = Math.min(docWidth, Math.ceil(Math.max(...corners.map((p) => p[0]))));
  const by1 = Math.min(docHeight, Math.ceil(Math.max(...corners.map((p) => p[1]))));
  const bw = Math.max(1, bx1 - bx0);
  const bh = Math.max(1, by1 - by0);

  // Rasterize the rotated glyph ink mask into doc bbox `(bx0..bx1, by0..by1)`.
  const docMask = new Uint8Array(bw * bh);
  const cosA = Math.cos(-angleRad);
  const sinA = Math.sin(-angleRad);
  for (let py = 0; py < bh; py += 1) {
    const dy = (by0 + py + 0.5) - stripDocCy;
    for (let px = 0; px < bw; px += 1) {
      const dx = (bx0 + px + 0.5) - stripDocCx;
      const sx = Math.floor(dx * cosA - dy * sinA + stripW * 0.5);
      const sy = Math.floor(dx * sinA + dy * cosA + stripH * 0.5);
      if (sx >= 0 && sx < stripW && sy >= 0 && sy < stripH) {
        if (stripMaskData[(sy * stripW + sx) * 4 + 3]! >= 48) {
          docMask[py * bw + px] = 1;
        }
      }
    }
  }

  // Extract clean original unrotated grayscale strip from the final painted fullCanvas.
  const origCanvas = new OffscreenCanvas(stripW, stripH);
  const oCtx = origCanvas.getContext('2d', { willReadFrequently: true })!;
  oCtx.translate(stripW * 0.5, stripH * 0.5);
  oCtx.rotate(-angleRad);
  oCtx.drawImage(fullCanvas, -stripDocCx, -stripDocCy);
  const origRgba = oCtx.getImageData(0, 0, stripW, stripH).data;
  const origStrip = new Uint8Array(stripW * stripH);
  for (let i = 0; i < origStrip.length; i += 1) {
    origStrip[i] = Math.round(0.299 * origRgba[i * 4]! + 0.587 * origRgba[i * 4 + 1]! + 0.114 * origRgba[i * 4 + 2]!);
  }

  const mPadY = Math.max(14, Math.round(stripH * 0.65));
  // Plates intentionally cover the whole plate frame including any left blue country band.
  const mPadX = kind === 'plate' ? Math.max(14, Math.round(stripH * 1.15)) : mPadY;
  return {
    id,
    kind,
    label: text,
    bbox: { x: bx0, y: by0, w: bw, h: bh },
    marginHalfW: stripW * 0.5 + mPadX,
    marginHalfH: stripH * 0.5 + mPadY,
    maskW: bw,
    maskH: bh,
    mask: docMask,
    cx: stripDocCx,
    cy: stripDocCy,
    angleRad,
    stripW,
    stripH,
    fontCss,
    darkOnLight,
    chars,
    origStrip,
  };
}

/** Draws a framed portrait into the scene and returns the exact face ellipse ground-truth target. */
function drawPortraitIntoScene(
  ctx: OffscreenCanvasRenderingContext2D,
  fullCanvas: OffscreenCanvas,
  portraitImg: ImageBitmap,
  spec: PlacedFaceSpec,
  id: string,
  docWidth: number,
  docHeight: number,
  frameRect: { readonly cx: number; readonly cy: number; readonly w: number; readonly h: number; readonly angleRad: number; readonly withBorder: boolean },
  rand: () => number,
): GroundTruthTarget {
  const [cx0, cy0, cx1, cy1] = spec.crop;
  const sx = cx0 * portraitImg.width;
  const sy = cy0 * portraitImg.height;
  const sw = (cx1 - cx0) * portraitImg.width;
  const sh = (cy1 - cy0) * portraitImg.height;
  const { cx, cy, w, h, angleRad, withBorder } = frameRect;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);
  if (withBorder) {
    const border = Math.max(6, Math.round(Math.min(w, h) * 0.065));
    ctx.shadowColor = 'rgba(0,0,0,0.34)';
    ctx.shadowBlur = Math.max(8, border * 1.4);
    ctx.shadowOffsetX = border * 0.25;
    ctx.shadowOffsetY = border * 0.4;
    ctx.fillStyle = '#2d2926';
    drawRoundedRect(ctx, -w * 0.5 - border, -h * 0.5 - border, w + border * 2, h + border * 2, 4);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    const mat = Math.max(4, Math.round(border * 0.7));
    ctx.fillStyle = '#f2efe9';
    ctx.fillRect(-w * 0.5 - mat, -h * 0.5 - mat, w + mat * 2, h + mat * 2);
  }
  ctx.drawImage(portraitImg, sx, sy, sw, sh, -w * 0.5, -h * 0.5, w, h);

  // Map source face ellipse into local frame coordinates, then into doc coordinates.
  const [fx, fy, frx, fry] = PORTRAIT_FACE_ELLIPSE[spec.portrait]!;
  const localFx = ((fx - cx0) / (cx1 - cx0) - 0.5) * w;
  const localFy = ((fy - cy0) / (cy1 - cy0) - 0.5) * h;
  const localRx = (frx / (cx1 - cx0)) * w;
  const localRy = (fry / (cy1 - cy0)) * h;

  if (spec.sunglasses) {
    // Draw dark sunglasses lenses + bridge + temples across the portrait's eye line before surface finish.
    const eyeY = localFy - localRy * 0.14;
    const lensW = localRx * 0.66;
    const lensH = localRy * 0.34;
    const gap = localRx * 0.16;
    ctx.fillStyle = '#121318';
    drawRoundedRect(ctx, localFx - gap * 0.5 - lensW, eyeY - lensH * 0.5, lensW, lensH, Math.max(2, lensH * 0.32));
    ctx.fill();
    drawRoundedRect(ctx, localFx + gap * 0.5, eyeY - lensH * 0.5, lensW, lensH, Math.max(2, lensH * 0.32));
    ctx.fill();
    ctx.strokeStyle = '#181a20';
    ctx.lineWidth = Math.max(1.5, lensH * 0.16);
    ctx.beginPath();
    ctx.moveTo(localFx - gap * 0.5, eyeY - lensH * 0.15);
    ctx.lineTo(localFx + gap * 0.5, eyeY - lensH * 0.15);
    ctx.moveTo(localFx - gap * 0.5 - lensW, eyeY - lensH * 0.18);
    ctx.lineTo(localFx - localRx * 0.98, eyeY - lensH * 0.24);
    ctx.moveTo(localFx + gap * 0.5 + lensW, eyeY - lensH * 0.18);
    ctx.lineTo(localFx + localRx * 0.98, eyeY - lensH * 0.24);
    ctx.stroke();
  }

  applySurfaceFinish(ctx, -w * 0.5, -h * 0.5, w, h, 2, spec.surface, rand);
  ctx.restore();

  const [faceDocCx, faceDocCy] = localToDoc(cx, cy, angleRad, localFx, localFy);

  const extent = Math.ceil(Math.hypot(localRx, localRy));
  const bx0 = Math.max(0, Math.floor(faceDocCx - extent));
  const by0 = Math.max(0, Math.floor(faceDocCy - extent));
  const bx1 = Math.min(docWidth, Math.ceil(faceDocCx + extent));
  const by1 = Math.min(docHeight, Math.ceil(faceDocCy + extent));
  const bw = Math.max(1, bx1 - bx0);
  const bh = Math.max(1, by1 - by0);
  const mask = new Uint8Array(bw * bh);
  const cosA = Math.cos(-angleRad);
  const sinA = Math.sin(-angleRad);
  let minX = bw, minY = bh, maxX = -1, maxY = -1;
  for (let py = 0; py < bh; py += 1) {
    const dy = (by0 + py + 0.5) - faceDocCy;
    for (let px = 0; px < bw; px += 1) {
      const dx = (bx0 + px + 0.5) - faceDocCx;
      const lx = dx * cosA - dy * sinA;
      const ly = dx * sinA + dy * cosA;
      // Core identifying ellipse (eyes, nose, mouth, cheeks — slightly inset 0.88 so hairline edge doesn't dominate).
      const d = (lx / (localRx * 0.88)) ** 2 + (ly / (localRy * 0.88)) ** 2;
      if (d <= 1) {
        mask[py * bw + px] = 1;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
  }
  const tw = Math.max(1, maxX - minX + 1);
  const th = Math.max(1, maxY - minY + 1);
  const tightMask = new Uint8Array(tw * th);
  for (let y = 0; y < th; y += 1) {
    tightMask.set(mask.subarray((minY + y) * bw + minX, (minY + y) * bw + minX + tw), y * tw);
  }
  const tx0 = bx0 + minX;
  const ty0 = by0 + minY;

  const stripW = Math.max(16, Math.round(localRx * 2));
  const stripH = Math.max(16, Math.round(localRy * 2));
  const origCanvas = new OffscreenCanvas(stripW, stripH);
  const oCtx = origCanvas.getContext('2d', { willReadFrequently: true })!;
  oCtx.translate(stripW * 0.5, stripH * 0.5);
  oCtx.rotate(-angleRad);
  oCtx.drawImage(fullCanvas, -faceDocCx, -faceDocCy);
  const origRgba = oCtx.getImageData(0, 0, stripW, stripH).data;
  const origStrip = new Uint8Array(stripW * stripH);
  for (let i = 0; i < origStrip.length; i += 1) {
    origStrip[i] = Math.round(0.299 * origRgba[i * 4]! + 0.587 * origRgba[i * 4 + 1]! + 0.114 * origRgba[i * 4 + 2]!);
  }

  const mPad = Math.max(16, Math.round(Math.max(stripW, stripH) * 0.45));
  return {
    id,
    kind: 'face',
    label: `face:${spec.portrait.split('/').at(-1)!}`,
    bbox: { x: tx0, y: ty0, w: tw, h: th },
    marginHalfW: stripW * 0.5 + mPad,
    marginHalfH: stripH * 0.5 + mPad,
    maskW: tw,
    maskH: th,
    mask: tightMask,
    cx: faceDocCx,
    cy: faceDocCy,
    angleRad,
    stripW,
    stripH,
    origStrip,
  };
}

/** Synthesizes one benchmark case onto its film photo at full resolution. */
export async function buildPrivateScene(given: {
  readonly one: PrivateCase;
  readonly bgBase64: string;
  readonly portraitsBase64: Readonly<Record<string, string>>;
}): Promise<BuiltScene> {
  const { one, bgBase64, portraitsBase64 } = given;
  const rand = mulberry32(one.seed);
  const bgImg = await decodeBase64Image(bgBase64);
  const scale = one.large ? Math.sqrt(24_000_000 / Math.max(1, bgImg.width * bgImg.height)) : 1;
  const width = Math.round(bgImg.width * scale);
  const height = Math.round(bgImg.height * scale);

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bgImg, 0, 0, width, height);
  bgImg.close();

  const targets: GroundTruthTarget[] = [];
  const angleRad = (one.angleDeg * Math.PI) / 180;
  const cx = Math.round(one.at[0] * width);
  const cy = Math.round(one.at[1] * height);

  if (one.kind === 'letter' && one.lines) {
    const f = one.fontPx;
    const fontCss = `500 ${f}px Georgia, "Times New Roman", serif`;
    ctx.font = fontCss;
    const maxLineW = Math.max(...one.lines.map((l) => ctx.measureText(l).width));
    const padX = Math.max(24, Math.round(f * 1.4));
    const padY = Math.max(20, Math.round(f * 1.3));
    const lineStep = Math.round(f * 1.48);
    const cardW = Math.ceil(maxLineW + padX * 2.2);
    const cardH = Math.ceil(one.lines.length * lineStep + padY * 2.1);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = Math.max(8, Math.round(f * 0.6));
    ctx.shadowOffsetX = 3;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = '#f5f1e6';
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, 3);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(120,112,98,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = fontCss;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#232220';
    const localLeft = -cardW * 0.5 + padX;
    const baselines: number[] = [];
    for (let i = 0; i < one.lines.length; i += 1) {
      const by = -cardH * 0.5 + padY + f + i * lineStep;
      baselines.push(by);
      ctx.fillText(one.lines[i]!, localLeft, by);
    }
    applySurfaceFinish(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, 3, one.surface, rand);
    ctx.restore();

    for (let i = 0; i < one.lines.length; i += 1) {
      targets.push(captureTextTarget(`line-${i}`, 'text', one.lines[i]!, fontCss, true, cx, cy, angleRad, localLeft, baselines[i]!, width, height, canvas));
    }
  } else if (one.kind === 'bank card' && one.lines) {
    const f = one.fontPx;
    const sf = one.secondaryFontPx ?? Math.round(f * 0.6);
    const numFont = `600 ${f}px "Courier New", Menlo, monospace`;
    const subFont = `600 ${sf}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    ctx.font = numFont;
    const numW = ctx.measureText(one.lines[0]!).width;
    const cardW = Math.ceil(numW * 1.24);
    const cardH = Math.ceil(cardW / 1.586);
    const radius = Math.round(cardH * 0.065);
    const dark = one.darkCard === true;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = Math.max(10, Math.round(f * 0.5));
    ctx.shadowOffsetY = 5;
    const bgGrad = ctx.createLinearGradient(-cardW * 0.5, -cardH * 0.5, cardW * 0.5, cardH * 0.5);
    if (dark) {
      bgGrad.addColorStop(0, '#1f2633');
      bgGrad.addColorStop(1, '#12161e');
    } else {
      bgGrad.addColorStop(0, '#e6e8ec');
      bgGrad.addColorStop(1, '#cfd4dc');
    }
    ctx.fillStyle = bgGrad;
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    // Gold/silver chip rectangle (not private text).
    const chipW = cardW * 0.14;
    const chipH = chipW * 0.76;
    ctx.fillStyle = dark ? '#c9b274' : '#b89f5d';
    drawRoundedRect(ctx, -cardW * 0.40, -cardH * 0.24, chipW, chipH, Math.max(3, chipH * 0.14));
    ctx.fill();

    const textColor = dark ? '#eceef2' : '#1d2128';
    const localLeft = -cardW * 0.41;
    const numY = cardH * 0.12;
    const expY = cardH * 0.28;
    const nameY = cardH * 0.40;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = textColor;
    ctx.font = numFont;
    ctx.fillText(one.lines[0]!, localLeft, numY);
    ctx.font = subFont;
    const expLeft = -cardW * 0.06;
    ctx.fillText(one.lines[1]!, expLeft, expY);
    ctx.fillText(one.lines[2]!, localLeft, nameY);
    applySurfaceFinish(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius, one.surface, rand);
    ctx.restore();

    targets.push(captureTextTarget('card-num', 'text', one.lines[0]!, numFont, !dark, cx, cy, angleRad, localLeft, numY, width, height, canvas));
    targets.push(captureTextTarget('card-exp', 'text', one.lines[1]!, subFont, !dark, cx, cy, angleRad, expLeft, expY, width, height, canvas));
    targets.push(captureTextTarget('card-name', 'text', one.lines[2]!, subFont, !dark, cx, cy, angleRad, localLeft, nameY, width, height, canvas));
  } else if (one.kind === 'identity card' && one.lines && one.idFace) {
    const f = one.fontPx;
    const sf = one.secondaryFontPx ?? Math.round(f * 0.85);
    const nameFont = `700 ${f}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    const subFont = `500 ${sf}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    ctx.font = nameFont;
    const maxW = Math.max(ctx.measureText(one.lines[0]!).width, ...one.lines.slice(1).map((l) => { ctx.font = subFont; return ctx.measureText(l).width; }));
    const photoW = Math.max(Math.round(f * 5.2), Math.round(height * one.idFace.heightShare * 0.78));
    const photoH = Math.round(photoW * 1.28);
    const pad = Math.max(14, Math.round(f * 0.9));
    const cardW = Math.ceil(pad * 3 + photoW + maxW * 1.15);
    const cardH = Math.ceil(Math.max(photoH + pad * 2.4, f * 7.2));
    const radius = Math.round(cardH * 0.055);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    ctx.shadowColor = 'rgba(0,0,0,0.32)';
    ctx.shadowBlur = Math.max(8, Math.round(f * 0.5));
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#f2f4f7';
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    // Neutral header stripe.
    ctx.fillStyle = '#333b48';
    ctx.fillRect(-cardW * 0.5, -cardH * 0.5, cardW, Math.round(cardH * 0.14));
    ctx.strokeStyle = 'rgba(70,76,88,0.4)';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius);
    ctx.stroke();

    const textLeft = -cardW * 0.5 + pad * 2 + photoW;
    const y0 = -cardH * 0.5 + Math.round(cardH * 0.36);
    const step = Math.round(f * 1.65);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#1b1d22';
    ctx.font = nameFont;
    ctx.fillText(one.lines[0]!, textLeft, y0);
    ctx.font = subFont;
    ctx.fillText(one.lines[1]!, textLeft, y0 + step);
    ctx.fillText(one.lines[2]!, textLeft, y0 + step * 2);
    ctx.restore();

    // Draw the ID portrait photo into the left side of the card.
    const portraitImg = await decodeBase64Image(portraitsBase64[one.idFace.portrait]!);
    const localPhotoCx = -cardW * 0.5 + pad + photoW * 0.5;
    const localPhotoCy = Math.round(cardH * 0.06);
    const [photoDocCx, photoDocCy] = localToDoc(cx, cy, angleRad, localPhotoCx, localPhotoCy);
    const faceTarget = drawPortraitIntoScene(
      ctx,
      canvas,
      portraitImg,
      one.idFace,
      'id-face',
      width,
      height,
      { cx: photoDocCx, cy: photoDocCy, w: photoW, h: photoH, angleRad, withBorder: false },
      rand,
    );
    portraitImg.close();

    // Apply glossy laminate finish over whole card AFTER photo & text.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    applySurfaceFinish(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius, one.surface, rand);
    ctx.restore();

    targets.push(faceTarget);
    targets.push(captureTextTarget('id-name', 'text', one.lines[0]!, nameFont, true, cx, cy, angleRad, textLeft, y0, width, height, canvas));
    targets.push(captureTextTarget('id-num', 'text', one.lines[1]!, subFont, true, cx, cy, angleRad, textLeft, y0 + step, width, height, canvas));
    targets.push(captureTextTarget('id-dob', 'text', one.lines[2]!, subFont, true, cx, cy, angleRad, textLeft, y0 + step * 2, width, height, canvas));
  } else if (one.kind === 'screen' && one.lines) {
    const f = one.fontPx;
    const fontCss = `500 ${f}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    ctx.font = fontCss;
    const maxW = Math.max(...one.lines.map((l) => ctx.measureText(l).width));
    const padX = Math.max(20, Math.round(f * 1.6));
    const padY = Math.max(18, Math.round(f * 1.5));
    const step = Math.round(f * 1.85);
    const screenW = Math.ceil(maxW + padX * 2.2);
    const screenH = Math.ceil(one.lines.length * step + padY * 2.2);
    const bezel = Math.max(10, Math.round(f * 0.7));
    const dark = one.darkCard === true;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    ctx.shadowColor = 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = Math.max(10, bezel * 1.2);
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = '#141517';
    drawRoundedRect(ctx, -screenW * 0.5 - bezel, -screenH * 0.5 - bezel, screenW + bezel * 2, screenH + bezel * 2, Math.max(10, bezel));
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = dark ? '#1a1c20' : '#f7f8fa';
    drawRoundedRect(ctx, -screenW * 0.5, -screenH * 0.5, screenW, screenH, Math.max(4, bezel * 0.4));
    ctx.fill();

    ctx.font = fontCss;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = dark ? '#eceff4' : '#181a1f';
    const localLeft = -screenW * 0.5 + padX;
    const baselines: number[] = [];
    for (let i = 0; i < one.lines.length; i += 1) {
      const by = -screenH * 0.5 + padY + f + i * step;
      baselines.push(by);
      ctx.fillText(one.lines[i]!, localLeft, by);
    }
    applySurfaceFinish(ctx, -screenW * 0.5, -screenH * 0.5, screenW, screenH, Math.max(4, bezel * 0.4), one.surface, rand);
    ctx.restore();

    for (let i = 0; i < one.lines.length; i += 1) {
      targets.push(captureTextTarget(`screen-${i}`, 'text', one.lines[i]!, fontCss, !dark, cx, cy, angleRad, localLeft, baselines[i]!, width, height, canvas));
    }
  } else if (one.kind === 'number plate' && one.lines) {
    const f = one.fontPx;
    const plateText = one.lines[0]!;
    const fontCss = `700 ${f}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
    ctx.font = fontCss;
    const textW = ctx.measureText(plateText).width;
    const isEu = one.plateStyle !== 'us-white';
    const bandW = isEu ? Math.round(f * 0.62) : 0;
    const padX = Math.round(f * 0.45);
    const padY = Math.round(f * 0.28);
    const plateW = Math.ceil(bandW + textW + padX * 2);
    const plateH = Math.ceil(f + padY * 2);
    const bumperPadX = Math.round(plateH * 0.65);
    const bumperPadY = Math.round(plateH * 0.55);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    // Dark bumper mounting background behind the plate.
    ctx.fillStyle = '#24272c';
    drawRoundedRect(ctx, -plateW * 0.5 - bumperPadX, -plateH * 0.5 - bumperPadY, plateW + bumperPadX * 2, plateH + bumperPadY * 2, Math.round(plateH * 0.14));
    ctx.fill();
    // Plate body.
    ctx.fillStyle = one.plateStyle === 'eu-yellow' ? '#e8ca3e' : '#f1f3f5';
    drawRoundedRect(ctx, -plateW * 0.5, -plateH * 0.5, plateW, plateH, Math.max(4, Math.round(plateH * 0.08)));
    ctx.fill();
    if (isEu) {
      ctx.save();
      drawRoundedRect(ctx, -plateW * 0.5, -plateH * 0.5, plateW, plateH, Math.max(4, Math.round(plateH * 0.08)));
      ctx.clip();
      ctx.fillStyle = '#1c4496';
      ctx.fillRect(-plateW * 0.5, -plateH * 0.5, bandW, plateH);
      ctx.restore();
    }
    ctx.strokeStyle = '#181a1d';
    ctx.lineWidth = Math.max(2, Math.round(f * 0.05));
    drawRoundedRect(ctx, -plateW * 0.5, -plateH * 0.5, plateW, plateH, Math.max(4, Math.round(plateH * 0.08)));
    ctx.stroke();

    ctx.font = fontCss;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#15171a';
    const localLeft = -plateW * 0.5 + bandW + padX;
    const baselineY = Math.round(f * 0.36);
    ctx.fillText(plateText, localLeft, baselineY);
    applySurfaceFinish(ctx, -plateW * 0.5, -plateH * 0.5, plateW, plateH, Math.max(4, Math.round(plateH * 0.08)), one.surface, rand);
    ctx.restore();

    targets.push(captureTextTarget('plate-0', 'plate', plateText, fontCss, true, cx, cy, angleRad, localLeft, baselineY, width, height, canvas));
  } else if (one.kind === 'house number' && one.lines) {
    const f = one.fontPx;
    const text = one.lines[0]!;
    const fontCss = `700 ${f}px Georgia, "Helvetica Neue", Arial, sans-serif`;
    ctx.font = fontCss;
    const textW = ctx.measureText(text).width;
    const padX = Math.round(f * 0.45);
    const padY = Math.round(f * 0.32);
    const plaqueW = Math.ceil(textW + padX * 2);
    const plaqueH = Math.ceil(f + padY * 2);
    const dark = one.darkCard === true;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    ctx.shadowColor = 'rgba(0,0,0,0.34)';
    ctx.shadowBlur = Math.max(8, Math.round(f * 0.12));
    ctx.shadowOffsetY = Math.max(3, Math.round(f * 0.04));
    ctx.fillStyle = dark ? '#1f2329' : '#f3f2ee';
    drawRoundedRect(ctx, -plaqueW * 0.5, -plaqueH * 0.5, plaqueW, plaqueH, Math.max(6, Math.round(plaqueH * 0.08)));
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = dark ? '#d5d8de' : '#2a2d32';
    ctx.lineWidth = Math.max(2, Math.round(f * 0.03));
    drawRoundedRect(ctx, -plaqueW * 0.5 + 4, -plaqueH * 0.5 + 4, plaqueW - 8, plaqueH - 8, Math.max(4, Math.round(plaqueH * 0.06)));
    ctx.stroke();

    ctx.font = fontCss;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = dark ? '#f5f6f8' : '#1b1d20';
    const localLeft = -textW * 0.5;
    const baselineY = Math.round(f * 0.35);
    ctx.fillText(text, localLeft, baselineY);
    applySurfaceFinish(ctx, -plaqueW * 0.5, -plaqueH * 0.5, plaqueW, plaqueH, Math.max(6, Math.round(plaqueH * 0.08)), one.surface, rand);
    ctx.restore();

    targets.push(captureTextTarget('house-0', 'text', text, fontCss, !dark, cx, cy, angleRad, localLeft, baselineY, width, height, canvas));
  } else if (one.kind === 'name tag' && one.lines) {
    const f = one.fontPx;
    const sf = one.secondaryFontPx ?? Math.round(f * 0.55);
    const nameFont = `700 ${f}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    const subFont = `500 ${sf}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    ctx.font = nameFont;
    const w0 = ctx.measureText(one.lines[0]!).width;
    ctx.font = subFont;
    const w1 = ctx.measureText(one.lines[1]!).width;
    const padX = Math.max(22, Math.round(f * 0.85));
    const cardW = Math.ceil(Math.max(w0, w1) + padX * 2);
    const headerH = Math.round(f * 0.9);
    const cardH = Math.ceil(headerH + f * 2.55);
    const radius = Math.max(6, Math.round(cardH * 0.07));
    const dark = one.darkCard === true;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    ctx.shadowColor = 'rgba(0,0,0,0.32)';
    ctx.shadowBlur = Math.max(8, Math.round(f * 0.25));
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = dark ? '#20242b' : '#faf9f5';
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.save();
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius);
    ctx.clip();
    ctx.fillStyle = dark ? '#343a46' : '#3a4250';
    ctx.fillRect(-cardW * 0.5, -cardH * 0.5, cardW, headerH);
    ctx.restore();
    ctx.strokeStyle = 'rgba(40,44,52,0.35)';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius);
    ctx.stroke();

    const y0 = -cardH * 0.5 + headerH + Math.round(f * 1.15);
    const y1 = y0 + Math.round(f * 0.92);
    const left0 = -w0 * 0.5;
    const left1 = -w1 * 0.5;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = dark ? '#f2f4f7' : '#181a1f';
    ctx.font = nameFont;
    ctx.fillText(one.lines[0]!, left0, y0);
    ctx.font = subFont;
    ctx.fillStyle = dark ? '#cfd5df' : '#3a3f48';
    ctx.fillText(one.lines[1]!, left1, y1);
    applySurfaceFinish(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, radius, one.surface, rand);
    ctx.restore();

    targets.push(captureTextTarget('tag-name', 'text', one.lines[0]!, nameFont, !dark, cx, cy, angleRad, left0, y0, width, height, canvas));
    targets.push(captureTextTarget('tag-sub', 'text', one.lines[1]!, subFont, !dark, cx, cy, angleRad, left1, y1, width, height, canvas));
  } else if (one.kind === 'parcel label' && one.lines) {
    const f = one.fontPx;
    const sf = one.secondaryFontPx ?? Math.round(f * 0.72);
    const headFont = `700 ${f}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    const bodyFont = `500 ${sf}px "Courier New", Menlo, monospace`;
    ctx.font = headFont;
    const w0 = ctx.measureText(one.lines[0]!).width;
    ctx.font = bodyFont;
    const w1 = ctx.measureText(one.lines[1]!).width;
    const w2 = ctx.measureText(one.lines[2]!).width;
    const padX = Math.max(18, Math.round(f * 1.1));
    const padY = Math.max(16, Math.round(f * 0.9));
    const cardW = Math.ceil(Math.max(w0, w1, w2) + padX * 2.2);
    const step = Math.round(sf * 1.65);
    const cardH = Math.ceil(padY * 2 + f + step * 2.6);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    ctx.shadowColor = 'rgba(0,0,0,0.26)';
    ctx.shadowBlur = Math.max(6, Math.round(f * 0.35));
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#f8f7f3';
    drawRoundedRect(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, 3);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#25272a';
    ctx.lineWidth = Math.max(1.5, Math.round(f * 0.08));
    ctx.strokeRect(-cardW * 0.5 + 4, -cardH * 0.5 + 4, cardW - 8, cardH - 8);

    const localLeft = -cardW * 0.5 + padX;
    const y0 = -cardH * 0.5 + padY + f;
    const y1 = y0 + Math.round(f * 1.3);
    const y2 = y1 + step;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#151618';
    ctx.font = headFont;
    ctx.fillText(one.lines[0]!, localLeft, y0);
    ctx.font = bodyFont;
    ctx.fillText(one.lines[1]!, localLeft, y1);
    ctx.fillText(one.lines[2]!, localLeft, y2);
    applySurfaceFinish(ctx, -cardW * 0.5, -cardH * 0.5, cardW, cardH, 3, one.surface, rand);
    ctx.restore();

    targets.push(captureTextTarget('parcel-name', 'text', one.lines[0]!, headFont, true, cx, cy, angleRad, localLeft, y0, width, height, canvas));
    targets.push(captureTextTarget('parcel-addr', 'text', one.lines[1]!, bodyFont, true, cx, cy, angleRad, localLeft, y1, width, height, canvas));
    targets.push(captureTextTarget('parcel-trk', 'text', one.lines[2]!, bodyFont, true, cx, cy, angleRad, localLeft, y2, width, height, canvas));
  } else if (one.kind === 'faces' && one.faces) {
    for (let i = 0; i < one.faces.length; i += 1) {
      const fSpec = one.faces[i]!;
      const pImg = await decodeBase64Image(portraitsBase64[fSpec.portrait]!);
      const cropW = (fSpec.crop[2] - fSpec.crop[0]) * pImg.width;
      const cropH = (fSpec.crop[3] - fSpec.crop[1]) * pImg.height;
      const placedH = Math.round(height * fSpec.heightShare);
      const placedW = Math.round(placedH * (cropW / Math.max(1, cropH)));
      const target = drawPortraitIntoScene(
        ctx,
        canvas,
        pImg,
        fSpec,
        `face-${i}`,
        width,
        height,
        {
          cx: Math.round(fSpec.at[0] * width),
          cy: Math.round(fSpec.at[1] * height),
          w: placedW,
          h: placedH,
          angleRad: (fSpec.angleDeg * Math.PI) / 180,
          withBorder: true,
        },
        rand,
      );
      pImg.close();
      targets.push(target);
    }
  }

  // Encode photo as high-quality JPEG (real camera-like photo opening into the editor).
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.94 });
  const jpegBase64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));

  // Build bounded thumbnail for diagnostic before/after strips.
  const thumbScale = Math.min(1, 900 / Math.max(width, height));
  const thumbWidth = Math.max(1, Math.round(width * thumbScale));
  const thumbHeight = Math.max(1, Math.round(height * thumbScale));
  const thumbCanvas = new OffscreenCanvas(thumbWidth, thumbHeight);
  const tCtx = thumbCanvas.getContext('2d', { willReadFrequently: true })!;
  tCtx.imageSmoothingQuality = 'high';
  tCtx.drawImage(canvas, 0, 0, thumbWidth, thumbHeight);
  const thumbRgba = new Uint8Array(tCtx.getImageData(0, 0, thumbWidth, thumbHeight).data);

  return { width, height, jpegBase64, targets, thumbWidth, thumbHeight, thumbRgba };
}
