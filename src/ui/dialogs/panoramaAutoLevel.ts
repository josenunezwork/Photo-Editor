import { downsampleRgbaBox } from '@/lib/text/changeWords/boxDownsample';
import { proposeStraighten } from '@/tools/autoStraighten';
import { proposeSureStraighten } from '@/tools/sureStraighten';

const MAX_AREA_PIXELS = 250_000;
const MAX_HOUGH_PIXELS = 120_000;
const MAX_ACCEPTED_DEG = 4.25;
const MAX_SURE_CLAMP_DEG = 3.5;
const MAX_PROP_CLAMP_DEG = 3.1;
const MIN_APPLY_DEG = 0.35;

/**
 * Checks that edges supporting `angleRad` on `axis` span a wide part of the panorama and are not balanced by an
 * equally strong mirror slope at `-angleRad` (which rejects centered tapered objects such as candles and vases).
 */
function hasBroadAsymmetricSupport(
  sample: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  angleRad: number,
  axis: 'vertical' | 'horizontal',
): boolean {
  const { width: w, height: h, data } = sample;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    gray[i] = (0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!) * (data[p + 3]! / 255);
  }
  // Because `proposeStraighten` returns correction `-lean`, the line's lean on screen is `lean = -angleRad`.
  const lean = -angleRad;
  const cPos = Math.cos(lean);
  const sPos = Math.sin(lean);
  const cNeg = Math.cos(-lean);
  const sNeg = Math.sin(-lean);
  const alignCos = 0.9992;
  let posWeight = 0;
  let negWeight = 0;
  let minX = w;
  let maxX = -1;
  const yStart = axis === 'horizontal' ? Math.max(2, Math.floor(h * 0.14)) : 2;
  const yEnd = axis === 'horizontal' ? Math.min(h - 2, Math.ceil(h * 0.84)) : h - 2;
  for (let y = yStart; y < yEnd; y += 1) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 1) {
      const i = row + x;
      const gx = -gray[i - w - 1]! + gray[i - w + 1]! - 2 * gray[i - 1]! + 2 * gray[i + 1]! - gray[i + w - 1]! + gray[i + w + 1]!;
      const gy = -gray[i - w - 1]! - 2 * gray[i - w]! - gray[i - w + 1]! + gray[i + w - 1]! + gray[i + w]! + gray[i + w + 1]!;
      const magSq = gx * gx + gy * gy;
      if (magSq < 4900) continue;
      const mag = Math.sqrt(magSq);
      const nx = gx / mag;
      const ny = gy / mag;
      const wgt = Math.min(100, mag);
      const dotPos = axis === 'vertical' ? Math.abs(nx * cPos + ny * sPos) : Math.abs(-nx * sPos + ny * cPos);
      const dotNeg = axis === 'vertical' ? Math.abs(nx * cNeg + ny * sNeg) : Math.abs(-nx * sNeg + ny * cNeg);
      if (dotPos >= alignCos) {
        posWeight += wgt;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      if (dotNeg >= alignCos) negWeight += wgt;
    }
  }
  if (posWeight <= 0 || maxX <= minX) return false;
  const spreadFrac = (maxX - minX) / w;
  if (spreadFrac < (axis === 'vertical' ? 0.34 : 0.30)) return false;
  if (Math.abs(angleRad) > 0.012 && posWeight < negWeight * (axis === 'vertical' ? 1.25 : 1.05)) return false;
  return true;
}

function buildSample(rgba: Uint8Array, width: number, height: number, maxArea: number): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const area = width * height;
  if (area <= maxArea) return { width, height, data: rgba };
  const s = Math.sqrt(maxArea / area);
  const ow = Math.max(32, Math.round(width * s));
  const oh = Math.max(32, Math.round(height * s));
  return { width: ow, height: oh, data: downsampleRgbaBox(rgba, width, height, ow, oh) };
}

function acceptSure(sample: { readonly width: number; readonly height: number; readonly data: Uint8Array }): number {
  const sure = proposeSureStraighten(sample);
  if (sure && Number.isFinite(sure.angle)) {
    const deg = (sure.angle * 180) / Math.PI;
    if (Math.abs(deg) <= MAX_ACCEPTED_DEG) {
      const clamped = Math.max(-MAX_SURE_CLAMP_DEG, Math.min(MAX_SURE_CLAMP_DEG, deg));
      return Math.abs(clamped) >= MIN_APPLY_DEG ? Math.round(clamped * 10) / 10 : 0;
    }
  }
  return 0;
}

function acceptProposal(rgba: Uint8Array, width: number, height: number): number {
  const houghSample = buildSample(rgba, width, height, MAX_HOUGH_PIXELS);
  const proposal = proposeStraighten(houghSample);
  if (proposal && Number.isFinite(proposal.angle) && proposal.confidence >= 0.31) {
    const deg = (proposal.angle * 180) / Math.PI;
    if (Math.abs(deg) <= 3.2 && Math.abs(deg) >= MIN_APPLY_DEG && hasBroadAsymmetricSupport(houghSample, proposal.angle, proposal.axis)) {
      const clamped = Math.max(-MAX_PROP_CLAMP_DEG, Math.min(MAX_PROP_CLAMP_DEG, deg));
      return Math.round(clamped * 10) / 10;
    }
  }
  return 0;
}

/**
 * Estimates a small automatic horizon correction in degrees for under-constrained panoramas (2-view, narrow 3-view,
 * and 2×2 grids) using line-segment consensus (`proposeSureStraighten` + asymmetry-verified `proposeStraighten`).
 * Returns `0` whenever straight-line evidence is absent, diagonal, or belongs to a centered object.
 */
export function computePanoramaAutoTiltDeg(
  rgba: Uint8Array,
  width: number,
  height: number,
  mode: 'sure' | 'full' = 'full',
): number {
  if (width < 32 || height < 32) return 0;
  const sureDeg = acceptSure(buildSample(rgba, width, height, MAX_AREA_PIXELS));
  if (sureDeg !== 0 || mode === 'sure') return sureDeg;
  return acceptProposal(rgba, width, height);
}

function yieldTick(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, 0);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Cooperative main-thread wrapper that yields between downsample, `proposeSureStraighten`, and `proposeStraighten`
 * so no single tick stalls the UI when opening under-constrained panoramas.
 */
export async function computePanoramaAutoTiltDegAsync(
  rgba: Uint8Array,
  width: number,
  height: number,
  mode: 'sure' | 'full',
  signal: AbortSignal,
): Promise<number> {
  if (width < 32 || height < 32) return 0;
  const sample = buildSample(rgba, width, height, MAX_AREA_PIXELS);
  await yieldTick(signal);
  const sureDeg = acceptSure(sample);
  if (sureDeg !== 0 || mode === 'sure') return sureDeg;
  await yieldTick(signal);
  return acceptProposal(rgba, width, height);
}
