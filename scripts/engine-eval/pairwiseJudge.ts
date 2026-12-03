import { PNG } from 'pngjs';
import { isRecord } from '@/lib/guards';
import { cropRgba, encodePngBytes, resizeRgbaBilinear, type RgbaImage } from './imageIo';
import type { EvalBox, RecordedModelUsage } from './types';

export type PairOrder = 'AB' | 'BA';
type Slot = 'A' | 'B' | 'TIE';
export type PairPreference = 'left' | 'right' | 'tie';
type Evidence = { prompt: string; images: { name: string; caption: string; bytes: Uint8Array }[] };
export type PairDispatch = (
  evidence: Evidence, signal: AbortSignal, observeUsage: (usage: RecordedModelUsage | null) => void,
) => Promise<string>;

const OVERVIEW = 400;
const PEAK_WINDOW = 110;
const GAP = 6;

function sameSize(a: RgbaImage, b: RgbaImage) {
  return a.width === b.width && a.height === b.height;
}

export function identicalPairPixels(a: RgbaImage, b: RgbaImage) {
  const bytes = (image: RgbaImage) => Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  return sameSize(a, b) && bytes(a).equals(bytes(b));
}

function nearest(src: RgbaImage, width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = 4 * (Math.floor(y * src.height / height) * src.width + Math.floor(x * src.width / width));
      data.set(src.data.subarray(from, from + 4), 4 * (y * width + x));
    }
  }
  return { width, height, data };
}

function difference(a: RgbaImage, b: RgbaImage, width: number, height: number) {
  const magnitudes = new Uint8Array(a.width * a.height);
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  // Pool native differences before shrinking the overview so changes smaller than one display pixel survive.
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const pixel = y * a.width + x;
      const from = pixel * 4;
      const to = 4 * (Math.floor(y * height / a.height) * width + Math.floor(x * width / a.width));
      const alpha = Math.abs(a.data[from + 3]! - b.data[from + 3]!);
      let magnitude = alpha;
      for (let c = 0; c < 3; c++) {
        const delta = Math.abs(a.data[from + c]! - b.data[from + c]!);
        magnitude = Math.max(magnitude, delta);
        data[to + c] = Math.max(data[to + c]!, Math.min(255, 6 * Math.max(delta, alpha)));
      }
      magnitudes[pixel] = magnitude;
    }
  }

  // A sliding sum selects the maximum-energy native window with O(width) working space.
  const windowWidth = Math.min(PEAK_WINDOW, a.width);
  const windowHeight = Math.min(PEAK_WINDOW, a.height);
  const columns = new Uint32Array(a.width);
  let best = -1;
  let peak: EvalBox = { x: 0, y: 0, width: windowWidth, height: windowHeight };
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      columns[x] = columns[x]! + magnitudes[y * a.width + x]!
        - (y < windowHeight ? 0 : magnitudes[(y - windowHeight) * a.width + x]!);
    }
    if (y + 1 < windowHeight) continue;
    let sum = 0;
    for (let x = 0; x < a.width; x++) {
      sum += columns[x]! - (x < windowWidth ? 0 : columns[x - windowWidth]!);
      if (x + 1 >= windowWidth && sum > best) {
        best = sum;
        peak = { x: x + 1 - windowWidth, y: y + 1 - windowHeight, width: windowWidth, height: windowHeight };
      }
    }
  }

  const x0 = Math.max(0, Math.floor(peak.x * width / a.width) - 1);
  const y0 = Math.max(0, Math.floor(peak.y * height / a.height) - 1);
  const x1 = Math.min(width - 1, Math.ceil((peak.x + peak.width) * width / a.width));
  const y1 = Math.min(height - 1, Math.ceil((peak.y + peak.height) * height / a.height));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (y === y0 || y === y1 || x === x0 || x === x1) data.set([0, 255, 255, 255], 4 * (y * width + x));
    }
  }
  return { heat: { width, height, data }, peak };
}

export function renderPairSheet(rows: readonly (readonly RgbaImage[])[], cellWidth: number, cellHeight: number) {
  const width = 3 * cellWidth + 4 * GAP;
  const height = rows.length * cellHeight + (rows.length + 1) * GAP;
  const sheet = new PNG({ width, height });
  const { data } = sheet;
  data.fill(32);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  rows.forEach((row, r) => row.forEach((image, c) => {
    const x0 = GAP + c * (cellWidth + GAP) + Math.floor((cellWidth - image.width) / 2);
    const y0 = GAP + r * (cellHeight + GAP) + Math.floor((cellHeight - image.height) / 2);
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const from = 4 * (y * image.width + x);
        const to = 4 * ((y0 + y) * width + x0 + x);
        const alpha = image.data[from + 3]! / 255;
        for (let k = 0; k < 3; k++) data[to + k] = Math.round(alpha * image.data[from + k]! + (1 - alpha) * 128);
      }
    }
  }));
  return PNG.sync.write(sheet);
}

export function preparePairwise(input: {
  request: string; source: RgbaImage; left: RgbaImage; right: RgbaImage; overviewOnly?: boolean; focus?: EvalBox;
  structure?: readonly { source: RgbaImage; left: RgbaImage; right: RgbaImage }[];
  original?: RgbaImage;
  allowUnaligned?: boolean;
}) {
  const { request, overviewOnly, focus } = input;
  if (identicalPairPixels(input.left, input.right)) return { kind: 'identical' } as const;
  // Without shared coordinates the difference map would mix real edits with resampling or crop shifts.
  const aligned = sameSize(input.left, input.right) && (!input.allowUnaligned || sameSize(input.source, input.left));
  if (!aligned && !input.allowUnaligned) return { kind: 'unaligned' } as const;

  const focused = (image: RgbaImage) => {
    if (!focus) return image;
    if (!sameSize(image, input.left) || focus.x + focus.width > image.width || focus.y + focus.height > image.height) {
      throw new Error('Pairwise focus must fit all three aligned images.');
    }
    return cropRgba(image, focus);
  };
  const source = focused(input.source);
  const left = focused(input.left);
  const right = focused(input.right);
  if (focus && identicalPairPixels(left, right)) return { kind: 'no-focus-difference' } as const;

  const fit = (image: RgbaImage, w: number, h: number) => {
    const scale = Math.min(w / image.width, h / image.height);
    return [Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))] as const;
  };
  const [width, height] = fit(left, OVERVIEW, OVERVIEW);
  const overview = (image: RgbaImage) => resizeRgbaBilinear(image, ...fit(image, width, height));
  const sourceView = overview(source);
  const leftView = overview(left);
  const rightView = overview(right);
  const diff = overviewOnly || !aligned ? null : difference(left, right, width, height);
  const zoom = (image: RgbaImage, peak: EvalBox) => {
    const crop = cropRgba(image, peak);
    return nearest(crop, ...fit(crop, width, height));
  };
  const leftZoom = diff && zoom(left, diff.peak);
  const rightZoom = diff && zoom(right, diff.peak);
  const structure = input.structure ?? [];
  const prompt = [
    'You are comparing two edited drafts of the same photograph. Use only the supplied images. Do not use tools.',
    `User request: ${JSON.stringify(request)}`,
    'Top row, left to right: SOURCE, DRAFT A, DRAFT B.',
    ...(diff ? [
      'Bottom row, left to right: 6× amplified absolute pixel difference, zoom of A, zoom of B.',
      'The cyan rectangle locates both zooms. Bright differences show where to inspect. Judge the actual drafts, including small visible residue and unintended edits.',
    ] : []),
    ...(!aligned ? ['The drafts use different pixel grids. Compare their framing and contents using the overview.'] : []),
    ...(input.original ? ['The separately attached original is the photograph before the first edit. Keep unchanged details through the correction.'] : []),
    ...(structure.length ? [
      'Each structural strip shows source gradients under a fitted translucent mark at left. Center and right show how far each draft’s gradients miss the source after reapplying the fitted overlay attenuation.',
      'Brighter residuals mean a larger mismatch, including structure lost to blur. The dark gray background is outside the measured mask interior. Inspect both the drafts and the strip before preferring a smoother patch. The fit is approximate and the strip does not measure leftover lettering directly.',
    ] : []),
    'Which draft best satisfies the request while preserving what should stay? Choose TIE when there is no meaningful quality difference.',
    'Return strict JSON only with a winner ("A", "B", or "TIE") and a short reason grounded in what you see.',
  ].join('\n');
  const evidence = (order: PairOrder): Evidence => ({
    prompt,
    images: [{
      name: 'comparison.png',
      caption: 'Draft comparison sheet',
      bytes: renderPairSheet([
        [sourceView, ...(order === 'AB' ? [leftView, rightView] : [rightView, leftView])],
        ...(diff && leftZoom && rightZoom
          ? [[diff.heat, ...(order === 'AB' ? [leftZoom, rightZoom] : [rightZoom, leftZoom])]] : []),
      ], width, height),
    }, ...structure.map((strip, i) => ({
      name: `structure-${i + 1}.png`,
      caption: 'Source gradient and overlay round-trip gradient residuals',
      bytes: renderPairSheet([[strip.source, ...(order === 'AB' ? [strip.left, strip.right] : [strip.right, strip.left])]],
        strip.source.width, strip.source.height),
    })), ...(input.original ? [{
      name: 'original.png', caption: 'Original before the first edit',
      bytes: encodePngBytes(overview(input.original)),
    }] : [])],
  });
  return { kind: 'compare', peak: diff?.peak ?? null, AB: evidence('AB'), BA: evidence('BA') } as const;
}

function parseVote(answer: string): { winner: Slot; reason: string } {
  const vote: unknown = JSON.parse(answer);
  if (!isRecord(vote) || (vote.winner !== 'A' && vote.winner !== 'B' && vote.winner !== 'TIE')
    || typeof vote.reason !== 'string' || !vote.reason.trim()) throw new Error('Invalid pairwise response.');
  return { winner: vote.winner, reason: vote.reason };
}

export function preferenceToNumeric(preference: PairPreference): -1 | 0 | 1 {
  return preference === 'left' ? -1 : preference === 'right' ? 1 : 0;
}

export function pairAttemptNumericScore(attempt: {
  readonly basis?: string;
  readonly votes: readonly { readonly preference: PairPreference | null }[];
}): number | null {
  if (attempt.basis === 'identical') return 0;
  if (attempt.basis === 'incomplete') return null;
  const [ab, ba] = attempt.votes;
  if (attempt.votes.length !== 2 || !ab?.preference || !ba?.preference) return null;
  return (preferenceToNumeric(ab.preference) + preferenceToNumeric(ba.preference)) / 2;
}

interface PairwiseVote {
  readonly order: PairOrder;
  readonly vote: ReturnType<typeof parseVote> | null;
  readonly preference: PairPreference | null;
  readonly error: string | null;
  readonly usage: RecordedModelUsage | null;
  readonly durationMs: number;
}

interface PairwiseAttempt {
  readonly preference: PairPreference | null;
  readonly basis: Exclude<ReturnType<typeof preparePairwise>['kind'], 'compare'> | 'incomplete' | 'split' | 'agreement';
  readonly numericScore: number | null;
  readonly votes: readonly PairwiseVote[];
}

export async function judgePairwise(
  prepared: ReturnType<typeof preparePairwise>, dispatch: PairDispatch, signal: AbortSignal,
): Promise<PairwiseAttempt> {
  if (prepared.kind === 'identical') return { preference: 'tie', basis: 'identical', numericScore: 0, votes: [] } as const;
  if (prepared.kind !== 'compare') return { preference: null, basis: prepared.kind, numericScore: null, votes: [] } as const;
  const votes: PairwiseVote[] = [];
  for (const order of ['AB', 'BA'] as const) {
    signal.throwIfAborted();
    const started = performance.now();
    let usage = null as RecordedModelUsage | null;
    let vote: ReturnType<typeof parseVote> | null = null;
    let error: string | null = null;
    try {
      vote = parseVote(await dispatch(prepared[order], signal, value => { usage = value; }));
    } catch (cause) {
      signal.throwIfAborted();
      error = cause instanceof SyntaxError ? 'Invalid pairwise JSON.'
        : cause instanceof Error ? cause.message : 'Pairwise call failed.';
    }
    const preference: PairPreference | null = vote === null ? null : vote.winner === 'TIE' ? 'tie'
      : (vote.winner === 'A') === (order === 'AB') ? 'left' : 'right';
    votes.push({ order, vote, preference, error, usage, durationMs: Math.round(performance.now() - started) });
  }
  const [ab, ba] = votes;
  const numericScore = pairAttemptNumericScore({ votes });
  if (numericScore === null) return { preference: null, basis: 'incomplete', numericScore, votes };
  if (ab?.preference !== ba?.preference) return { preference: null, basis: 'split', numericScore, votes };
  return { preference: ab!.preference, basis: 'agreement', numericScore, votes };
}
