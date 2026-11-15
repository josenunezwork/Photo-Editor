export interface PixelImage { width: number; height: number; data: Uint8Array }
export interface LookMetrics {
  meanAbsoluteDifference: number;
  newlyClippedFraction: number;
  neutralBackgroundFraction: number;
  neutralHueShiftDegrees: number | null;
  neutralChromaShift: number | null;
  flags: string[];
}
export type CastDirection = 'warm' | 'cool' | null;
export type ClippingDirection = 'both' | 'high' | 'low' | null;
export interface MeasureLookOptions { expectedCast?: CastDirection; expectedClipping?: ClippingDirection }
/** Classifies requests that explicitly ask for warm or cool colour shifts so intended toning is not counted as an accidental cast. */
export function expectedCastDirection(request: string): CastDirection {
  const s = request.trim().toLowerCase();
  const warm = /\b(?:warmer|warm|golden[\s-]*hour|sunset[\s-]*glow|autumn|sepia|vintage|retro)\b/u.test(s);
  const cool = /\b(?:cooler|cool|colder|cold|winter|night|cinematic|filmic)\b/u.test(s);
  if (warm && !cool) return 'warm';
  if (cool && !warm) return 'cool';
  return null;
}
/** Classifies requests that explicitly ask for stark contrast, darkened shadows or blown highlights so intended extremes are not counted as clipping damage. */
export function expectedClippingDirection(request: string): ClippingDirection {
  const s = request.trim().toLowerCase();
  if (/\btoo\s+(?:dark|bright|contrasty)\b/u.test(s)) return null;
  if (/\b(?:noir|high[\s-]*contrast|contrasty)\b/u.test(s)) return 'both';
  const low = /\b(?:low[\s-]*key|night(?:\s+look)?|darker|darken|underexpos(?:e|ed)|dim|(?:deepen|darken|crush)\s+(?:the\s+)?shadows)\b/u.test(s);
  const high = /\b(?:high[\s-]*key|overexpos(?:e|ed)|brighter\s+highlights|brighten\s+(?:the\s+)?whites|whiter\s+whites)\b/u.test(s);
  if (low && high) return 'both';
  if (low) return 'low';
  if (high) return 'high';
  return null;
}
function circularAngleDiff(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return Math.min(diff, 360 - diff);
}
/** Hue has no direction on grey; measure the mean cast vector on source-neutral border pixels. */
export function measureLook(before: PixelImage, after: PixelImage, options?: MeasureLookOptions): LookMetrics {
  if (before.width !== after.width || before.height !== after.height || before.data.length !== after.data.length
    || before.data.length !== before.width * before.height * 4 || !before.width || !before.height) throw Error('Images must have matching nonempty RGBA dimensions');
  let difference = 0, clipped = 0, neutral = 0, border = 0, bx = 0, by = 0, ax = 0, ay = 0;
  const pixels = before.width * before.height;
  const expectedClip = options?.expectedClipping ?? null;
  for (let p = 0; p < pixels; p++) {
    const i = p * 4; let hi = 0, lo = 0;
    for (let c = 0; c < 3; c++) {
      const b = before.data[i + c]!, a = after.data[i + c]!;
      difference += Math.abs(a - b);
      if (b >= 8 && b <= 246 && a === 255) hi++;
      if (b >= 8 && b <= 246 && a === 0) lo++;
    }
    const afterLuma = .2126 * after.data[i]! + .7152 * after.data[i + 1]! + .0722 * after.data[i + 2]!;
    const realHi = hi >= 2 || (hi === 1 && afterLuma > 238);
    const realLo = lo >= 2 || (lo === 1 && afterLuma < 18);
    if ((realHi && expectedClip !== 'high' && expectedClip !== 'both')
      || (realLo && expectedClip !== 'low' && expectedClip !== 'both')) clipped++;
    const x = p % before.width, y = Math.floor(p / before.width);
    if (x >= before.width * .1 && x < before.width * .9 && y >= before.height * .1 && y < before.height * .9) continue;
    border++;
    const r = before.data[i]!, g = before.data[i + 1]!, b = before.data[i + 2]!;
    if (before.data[i + 3]! < 250 || Math.max(r, g, b) - Math.min(r, g, b) > 15 || (r + g + b) / 3 < 100) continue;
    neutral++; bx += r - (g + b) / 2; by += Math.sqrt(3) * (g - b) / 2;
    ax += after.data[i]! - (after.data[i + 1]! + after.data[i + 2]!) / 2;
    ay += Math.sqrt(3) * (after.data[i + 1]! - after.data[i + 2]!) / 2;
  }
  const eligible = neutral >= border * .6 && neutral > 0;
  const chromaShift = eligible ? Math.hypot(ax - bx, ay - by) / neutral / 255 : null;
  const sourceChroma = Math.hypot(bx, by) / Math.max(1, neutral) / 255;
  const outputChroma = Math.hypot(ax, ay) / Math.max(1, neutral) / 255;
  const angle = Math.abs(Math.atan2(ay, ax) - Math.atan2(by, bx)) * 180 / Math.PI;
  const hueShift = eligible && sourceChroma > .01 && outputChroma > .01 ? Math.min(angle, 360 - angle) : null;
  const shiftAngle = Math.atan2(ay - by, ax - bx) * 180 / Math.PI;
  const intendedCast = eligible && chromaShift !== null && chromaShift > 0 && (
    (options?.expectedCast === 'warm' && circularAngleDiff(shiftAngle, 30) <= 50)
    || (options?.expectedCast === 'cool' && circularAngleDiff(shiftAngle, -150) <= 45)
  );
  const mad = difference / (pixels * 3 * 255), fraction = clipped / pixels;
  return { meanAbsoluteDifference: mad, newlyClippedFraction: fraction, neutralBackgroundFraction: neutral / Math.max(1, border),
    neutralHueShiftDegrees: hueShift, neutralChromaShift: chromaShift,
    flags: [...(mad < 1 / 255 ? ['nearly-identical'] : []), ...(fraction > .02 ? ['clipping'] : []),
      ...(eligible && !intendedCast && outputChroma > .01
        && ((hueShift !== null && hueShift > 8 && chromaShift! > .01 && outputChroma >= sourceChroma * .9)
          || (outputChroma > sourceChroma && chromaShift! > .025)) ? ['colour-cast'] : [])] };
}
export function megapixelBand(width: number, height: number): string {
  const mp = width * height / 1e6; return mp < 3 ? '<3 MP' : mp < 12 ? '3–12 MP' : mp < 24 ? '12–24 MP' : '24+ MP';
}
export function timingSummary(rows: readonly { width: number; height: number; draft: boolean; timeToDraftMs: number | null }[]) {
  return ['<3 MP', '3–12 MP', '12–24 MP', '24+ MP'].map(band => {
    const times = rows.filter(r => r.draft && r.timeToDraftMs !== null && megapixelBand(r.width, r.height) === band).map(r => r.timeToDraftMs!).sort((a, b) => a - b);
    const n = times.length;
    return { band, drafts: n, medianMs: n ? (times[Math.floor((n - 1) / 2)]! + times[Math.floor(n / 2)]!) / 2 : null, worstMs: n ? times[n - 1]! : null };
  });
}
