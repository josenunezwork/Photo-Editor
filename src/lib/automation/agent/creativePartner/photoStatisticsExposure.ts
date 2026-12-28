import { isStudioLightBackground } from './photoCorrection';
import { LINEAR, type ExposureEvidence, type FaultEvidence, type PhotoSampleDimensions, type PhotoStatistics } from './photoStatistics';

type Backdrop = Omit<ExposureEvidence, 'clear'>;
const NO_BACKDROP: Backdrop = Object.freeze({ maybeWhitePaper: false, lightEdge: false });

/**
 * Adds to statistics measured from the same pixels what a vague request ("fix this") has to know about the backdrop. Only
 * Ask's open photo calls this: catalogue batches and project sets run on the numbers without it, so never call it for
 * those. A marked area (`coverage`) has no backdrop to look at. Each limit here is the widest that left no generated
 * scene at or below its right exposure further from the right photo than the batch rule does.
 */
export function withExposureEvidence(
  stats: PhotoStatistics | null,
  rgba: Uint8Array | Uint8ClampedArray,
  coverage?: Uint8Array,
  dimensions?: PhotoSampleDimensions,
): PhotoStatistics | null {
  if (!stats) return null;
  const whole = !coverage && !!dimensions && dimensions.width > 0 && dimensions.width * dimensions.height === rgba.length / 4;
  const backdrop = whole ? measureBackdrop(rgba, dimensions) : NO_BACKDROP, { lowLuminance: low, medianLuminance: mid } = stats;
  const clear = whole && (isStudioLightBackground(stats) ? low < 0.04 && stats.highlightChannel < 1
    : backdrop.maybeWhitePaper && (low < 0.2 * mid || mid > 0.32 && stats.colourfulFraction > 0.02));
  return Object.freeze({ ...stats, exposureEvidence: Object.freeze({ ...backdrop, clear }), ...(whole ? { faultEvidence: measureFaults(rgba) } : {}), ...(coverage ? { thingsLight: thingsLight(rgba, coverage) } : {}) });
}

function thingsLight(rgba: Uint8Array | Uint8ClampedArray, coverage: Uint8Array): number {
  const tops = new Uint32Array(256);
  let seen = 0, top = 255;
  for (let i = 0; i < coverage.length; i++) if (coverage[i]! > 127 && rgba[i * 4 + 3] !== 0) { tops[Math.max(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!)]!++; seen++; }
  for (let sum = tops[top]!; top > 0 && sum < seen * 0.1; sum += tops[top]!) top--;
  return top / 255;
}

/** So little of a photo that in nearly every one it is black. */
const DARKEST = 0.002;
const PAPER_GREEN = 248;
/** All three channels at least this light are lost, and from here on a channel is nearly cut off. */
const LOST = 252, NEARLY = 238;
function measureFaults(rgba: Uint8Array | Uint8ClampedArray): FaultEvidence {
  const lights = new Uint32Array(4096), channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let seen = 0, cut = 0, lost = 0, nearly = 0, paper = 0, open = 0, gray = 0;
  for (let at = 0; at < rgba.length; at += 4) {
    if (rgba[at + 3] === 0) continue;
    const r = rgba[at]!, g = rgba[at + 1]!, b = rgba[at + 2]!, top = Math.max(r, g, b), least = Math.min(r, g, b);
    seen++; lights[Math.round((0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]!) * 4095)]!++;
    channels[0]![r]!++; channels[1]![g]!++; channels[2]![b]!++;
    if (top >= 254) { cut++; if (g >= PAPER_GREEN) paper++; } else if (top >= NEARLY) nearly++;
    if (least >= LOST) lost++;
    if (top >= 40 && least <= 250) { open++; if (top - least <= top * 0.03) gray++; }
  }
  const reached = (share: number) => { let light = 4095; for (let sum = lights[light]!; light > 0 && sum < seen * share; sum += lights[light]!) light--; return light; };
  const darkest = channels.map(counts => { let byte = 0; for (let sum = counts[0]!; byte < 255 && sum < seen * DARKEST; sum += counts[byte]!) byte++; return LINEAR[byte]!; }) as [number, number, number];
  return Object.freeze({ darkest: Object.freeze(darkest), grayShare: open ? gray / open : 1, upperLight: reached(0.2) / Math.max(1, reached(0.01)), cutOffShare: seen ? cut / seen : 0, lostShare: seen ? lost / seen : 0, nearlyCutOffShare: seen ? nearly / seen : 0, paperShare: seen ? paper / seen : 0 });
}

function measureBackdrop(rgba: Uint8Array | Uint8ClampedArray, { width, height }: PhotoSampleDimensions): Backdrop {
  const edge = Math.max(1, Math.round(Math.min(width, height) * 0.02));
  const lightOf = (i: number) => 0.2126 * LINEAR[rgba[i * 4]!]! + 0.7152 * LINEAR[rgba[i * 4 + 1]!]! + 0.0722 * LINEAR[rgba[i * 4 + 2]!]!;
  const channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)], tops = new Uint32Array(256), border: number[] = [];
  let seen = 0, borderSize = 0, edgeSize = 0, lightOnEdge = 0;
  for (let i = 0; i < width * height; i++) {
    const x = i % width, y = Math.floor(i / width);
    const inBorder = x < width * 0.1 || x >= width * 0.9 || y < height * 0.1 || y >= height * 0.9;
    const onEdge = x < edge || x >= width - edge || y < edge || y >= height - edge;
    if (inBorder) borderSize++;
    if (onEdge) edgeSize++;
    if (rgba[i * 4 + 3] === 0) continue;
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!, top = Math.max(r, g, b);
    seen++; tops[top]!++;
    if (onEdge && r + g + b >= 585 && top - Math.min(r, g, b) <= top * 0.16) lightOnEdge++;
    if (inBorder) { border.push(i); channels[0]![r]!++; channels[1]![g]!++; channels[2]![b]!++; }
  }
  const lightEdge = lightOnEdge >= edgeSize * 0.6;
  if (border.length < borderSize * 0.75) return { maybeWhitePaper: false, lightEdge };
  const [r, g, b] = channels.map(counts => { let byte = 0; for (let sum = counts[0]!; sum * 2 <= border.length; sum += counts[byte]!) byte++; return byte; }) as [number, number, number];
  const light = 0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]!, brightest = LINEAR[Math.max(r, g, b)]! * 1.35;
  const most = (test: (i: number) => boolean) => border.filter(test).length >= border.length * 0.75;
  // White paper is even, has no colour but its light's, and is the lightest thing in the photo. A photo that clips is not dark.
  const maybeWhitePaper = tops[254]! + tops[255]! < seen * 0.02
    && tops.reduce((sum, count, byte) => LINEAR[byte]! > brightest ? sum + count : sum, 0) <= seen * 0.05
    && most(i => { const own = lightOf(i); return own >= light * 0.7 && own <= light * 1.4; })
    && most(i => colouredByLight(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!));
  return { maybeWhitePaper, lightEdge };
}

/** White under a lamp or in the shade: its channels run in order from red to blue, or from blue to red. A green or a pink wall's do not. */
function colouredByLight(r: number, g: number, b: number): boolean {
  const top = Math.max(r, g, b), saturation = top === 0 ? 0 : (top - Math.min(r, g, b)) / top;
  return saturation <= 0.06 || saturation <= 0.35 && (r + 6 >= g && g + 6 >= b || b + 6 >= g && g + 6 >= r);
}
