/**
 * The paid print behind "put this graphic on the product", run after the on-device placement has rendered.
 *
 * The on-device placement is both the reference and the fallback. In order: the surface check (no call when the
 * graphic's ink is too close to the surface colour), one paid call whose mask is the placement's own ink outline, the
 * fidelity judgement against the placement, and at most one more call after a rejection. That second call is not a
 * repeat: its request adds one sentence naming what the first reply got wrong (`graphicPrintRetryPrompt`). The paid
 * print is returned only when it is accepted; in every other case the on-device placement is returned unchanged and a
 * plain note says why.
 *
 * Money and consent are not decided here. `ctx.runGenerative` is the existing paid port: it refuses without a call when
 * the graphic is not approved for sending or the regional hold cannot cover the call, and it settles every reply that
 * did come back, including one this file then discards.
 *
 * Pixel lock: an accepted result differs from the pre-paid crop only inside the outline (ink plus margin). That is
 * built in by `composeGraphicPrint` and counted again before returning; one differing byte outside keeps the placement.
 */
import type { RgbaImage } from '@/lib/marketplace/types';
import { assetInkColours } from '@/lib/automation/generalImage/graphicSubstrate';
import { alphaBounds } from '@/lib/automation/generalImage/graphicFidelity';
import { GRAPHIC_PRINT_NOT_SENT } from '@/lib/automation/generalImage/graphicPrintServiceShape';
import { graphicPrintRetryKind, graphicPrintRetryPrompt, judgeGraphicPrint, planGraphicPrint, type GraphicPrintRetryKind, type GraphicPrintVerdict } from '@/lib/automation/generalImage/graphicPrintRoute';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError, type SourceExecutionContext } from './types';

/** The service's reason for a reply it charged and refused because the print's ink left its outline. */
export const GRAPHIC_PRINT_OUTGREW_OUTLINE = 'boundary-spill-rejected';
/** One first call and one retry after a rejection. A third reply is never bought. */
export const GRAPHIC_PRINT_MAX_CALLS = 2;
/** The surface the checks read: the ink's box grown by this share of its shorter side (never under 8 px). */
const REGION_GROW = 0.15;
/** Recent outcomes by content, so re-running the same layer (a re-render, a comparison pass) never pays twice. */
const MEMO_LIMIT = 8;

export type GraphicPrintOutcomeKind =
  /** Nothing was attempted: no paid port, no ink, or a placement kind the route does not cover. */
  | 'not-offered'
  /** Refused before any call: the graphic's ink would vanish on this surface. */
  | 'surface-too-close'
  /** The paid port made no usable reply (not approved, hold too small, service failure, a reply refused for a reason no retry addresses). */
  | 'unavailable'
  /** Every reply was judged and rejected, or refused by the service for leaving its outline. */
  | 'rejected'
  | 'accepted';

export interface GraphicPrintOutcome {
  readonly kind: GraphicPrintOutcomeKind;
  /** Calls handed to the paid port. */
  readonly calls: number;
  /** Replies that came back and were judged; each of these was charged. */
  readonly judged: number;
  /** Replies that came back and were charged: the judged ones plus any the service refused after the call. */
  readonly charged: number;
  /** The judgement of each reply, in order. */
  readonly rejections: readonly string[];
  /** What each charged and discarded reply got wrong, in order (`graphicPrintRetryKind`). */
  readonly faults: readonly GraphicPrintRetryKind[];
  /** Bytes outside the outline that differ from the pre-paid crop in what is returned. Always 0. */
  readonly outsideChanged: number;
}

export interface GraphicPrintInput {
  readonly assetId: string;
  readonly asset: RgbaImage;
  /** The crop before any placement: the clean plate the print is judged against. */
  readonly rgbCrop: RgbCrop;
  /** The layer's write zone on the crop grid. */
  readonly alpha: Uint8Array;
  readonly ring: Uint8Array;
  /** The on-device placement on the same crop. */
  readonly local: RgbCrop;
  /** The placement's ink alone (alpha = coverage), rendered with the same geometry as `local`. */
  readonly renderInk: () => RgbaImage | null;
  readonly ctx: SourceExecutionContext;
  readonly onOutcome?: (outcome: GraphicPrintOutcome) => void;
}

interface Memo { readonly key: string; readonly outcome: GraphicPrintOutcome; readonly data: Uint8Array | null }
const memo: Memo[] = [];

/** Forgets remembered outcomes (tests). */
export function clearGraphicPrintMemo(): void {
  memo.length = 0;
}

function fnv(seed: number, bytes: Uint8Array): number {
  let h = seed >>> 0;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]!; h = Math.imul(h, 16777619) >>> 0; }
  return h;
}

function contentKey(parts: readonly Uint8Array[], dims: readonly number[]): string {
  let a = 2166136261, b = 0x9747b28c;
  for (const part of parts) { a = fnv(a, part); b = fnv(b ^ part.length, part); }
  return `${dims.join('x')}:${a.toString(16)}:${b.toString(16)}`;
}

const FAULT_WORDS: Readonly<Record<GraphicPrintRetryKind, string>> = Object.freeze({
  size: 'its size or outline differed',
  colour: 'its colors differed',
  shape: 'shapes or letters were missing or changed',
});

/** What the discarded prints got wrong, in plain words, each fault once. */
function faultWords(faults: readonly GraphicPrintRetryKind[]): string {
  const words = [...new Set(faults)].map(fault => FAULT_WORDS[fault]);
  return words.length ? ` (${words.join('; ')})` : '';
}

/** What a person reads in the activity trail. No amounts: the receipt carries those. */
export function graphicPrintNote(outcome: GraphicPrintOutcome): string | null {
  switch (outcome.kind) {
    case 'not-offered': return null;
    case 'surface-too-close':
      return 'The graphic’s color is too close to this surface for the image model to print it faithfully, so nothing was sent and the on-device placement is shown.';
    case 'unavailable':
      if (outcome.charged > 0) return 'The image model’s print could not be used here, so the on-device placement is shown. One paid reply was charged and discarded.';
      return outcome.calls === 0 || outcome.rejections.some(reason => reason.includes(GRAPHIC_PRINT_NOT_SENT)) ? null
        : 'The image model’s print could not be used here, so the on-device placement is shown. If a reply was received, it was charged and discarded.';
    case 'rejected':
      return `The image model’s print did not match your graphic closely enough${faultWords(outcome.faults)}, so the on-device placement is shown. ${outcome.charged === 1 ? 'One paid print was' : `${String(outcome.charged)} paid prints were`} charged and discarded.`;
    case 'accepted':
      return outcome.charged > 1
        ? 'The graphic was printed by the image model and matches your graphic. A first print was charged and discarded.'
        : 'The graphic was printed by the image model and matches your graphic.';
  }
}

function rejectionWords(verdict: GraphicPrintVerdict): string {
  if (verdict.reason !== 'fidelity') return verdict.reason;
  return `fidelity: ${(verdict.fidelity?.failures ?? []).join(', ') || 'unspecified'}`;
}

/** Bytes outside `mask` where `data` differs from `before`. */
export function countOutsideMaskChanges(before: Uint8Array, data: Uint8Array, mask: Uint8Array): number {
  let changed = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const o = i * 4;
    if (before[o] !== data[o] || before[o + 1] !== data[o + 1] || before[o + 2] !== data[o + 2] || before[o + 3] !== data[o + 3]) changed++;
  }
  return changed;
}

/**
 * Returns the accepted paid print, or `input.local` itself (same object) in every other case.
 */
export async function printGraphicOverLocal(input: GraphicPrintInput): Promise<RgbCrop> {
  const { asset, rgbCrop, alpha, local, ctx } = input;
  const { width, height } = rgbCrop;
  const done = (outcome: GraphicPrintOutcome, crop: RgbCrop): RgbCrop => {
    input.onOutcome?.(outcome);
    const note = graphicPrintNote(outcome);
    if (note) ctx.noteGraphicPrint?.(note, outcome.kind === 'accepted');
    return crop;
  };
  const idle = (kind: GraphicPrintOutcomeKind): GraphicPrintOutcome => ({ kind, calls: 0, judged: 0, charged: 0, rejections: [], faults: [], outsideChanged: 0 });
  if (ctx.allowGraphicPrint !== true || !ctx.runGenerative || ctx.markReplace || local.width !== width || local.height !== height || alpha.length !== width * height) {
    return done(idle('not-offered'), local);
  }
  const layer = input.renderInk();
  if (!layer || layer.width !== width || layer.height !== height) return done(idle('not-offered'), local);
  const inkAlpha = new Uint8Array(width * height);
  for (let i = 0; i < inkAlpha.length; i++) inkAlpha[i] = Math.round(layer.data[i * 4 + 3]! * alpha[i]! / 255);
  const box = alphaBounds(inkAlpha, width, height);
  if (!box) return done(idle('not-offered'), local);

  const grow = Math.max(8, Math.round(REGION_GROW * Math.min(box.width, box.height)));
  const rx = Math.max(0, box.x - grow), ry = Math.max(0, box.y - grow);
  const region = {
    x: rx, y: ry,
    width: Math.min(width, box.x + box.width + grow) - rx,
    height: Math.min(height, box.y + box.height + grow) - ry,
    mask: alpha,
  };
  const inkColours = assetInkColours(asset);
  const plan = planGraphicPrint({ source: rgbCrop, region, inkAlpha, inkColours });
  if (plan.refused) return done(idle(plan.reason === 'same-colour-surface' ? 'surface-too-close' : 'not-offered'), local);

  // The outline never leaves the layer's write zone.
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) if (plan.mask[i] && alpha[i]) mask[i] = 255;
  const core = new Uint8Array(width * height);
  for (let i = 0; i < core.length; i++) if (inkAlpha[i]! >= 128) core[i] = 255;

  const key = contentKey([rgbCrop.data, mask, inkAlpha, asset.data], [width, height, rgbCrop.roi.x, rgbCrop.roi.y, asset.width, asset.height]);
  const remembered = memo.find(entry => entry.key === key);
  if (remembered) {
    return done(remembered.outcome, remembered.data
      ? printedCrop(rgbCrop, remembered.data.slice(), local)
      : local);
  }
  const remember = (outcome: GraphicPrintOutcome, data: Uint8Array | null): void => {
    memo.unshift({ key, outcome, data: data ? data.slice() : null });
    memo.length = Math.min(memo.length, MEMO_LIMIT);
  };

  const rejections: string[] = [];
  const faults: GraphicPrintRetryKind[] = [];
  let calls = 0, judged = 0, charged = 0;
  // The first request, then the same request with one sentence about what the reply before it got wrong.
  let prompt = plan.prompt;
  while (calls < GRAPHIC_PRINT_MAX_CALLS) {
    ctx.signal?.throwIfAborted();
    calls++;
    let paid: RgbCrop;
    try {
      paid = await ctx.runGenerative({
        cropOnly: true, patchKind: 'add-integrate', graphicPrint: true, prompt, refs: [input.assetId],
        rgbCrop, alpha: mask, ring: input.ring, softZone: { core, protect: new Uint8Array(width * height) },
      });
    } catch (error) {
      if (!(error instanceof SourceUnavailableError)) throw error;
      rejections.push(`unavailable: ${error.message}`);
      if (error.replyCharged === true) {
        // A reply came back, was charged, and the service refused it. Only a print that outgrew its outline is a
        // fault a second request can address; any other refusal (declined, blocked, unreadable) would meet itself again.
        charged++;
        if (error.replyRefusal !== GRAPHIC_PRINT_OUTGREW_OUTLINE) break;
        faults.push('size');
        prompt = graphicPrintRetryPrompt(plan.prompt, 'size');
        continue;
      }
      // Nothing came back. Before any reply, a second ask would meet the same refusal; after one, it is the retry.
      if (charged === 0) break;
      continue;
    }
    judged++;
    charged++;
    const verdict = paid.width === width && paid.height === height
      ? judgeGraphicPrint({ before: rgbCrop, paid, localProjection: local, inkAlpha, mask, region, inkColours })
      : null;
    if (verdict?.accepted && verdict.composite) {
      const data = verdict.composite.data instanceof Uint8Array ? verdict.composite.data : Uint8Array.from(verdict.composite.data);
      const outsideChanged = countOutsideMaskChanges(rgbCrop.data, data, mask);
      if (outsideChanged === 0) {
        const outcome: GraphicPrintOutcome = { kind: 'accepted', calls, judged, charged, rejections, faults, outsideChanged };
        remember(outcome, data);
        return done(outcome, printedCrop(rgbCrop, data, local));
      }
      rejections.push('pixel-lock');
      continue;
    }
    rejections.push(verdict ? rejectionWords(verdict) : 'size-mismatch');
    faults.push(graphicPrintRetryKind(verdict));
    prompt = graphicPrintRetryPrompt(plan.prompt, faults[faults.length - 1]!);
  }
  // 'rejected' says a print was looked at and did not match; a charged reply refused for another reason is 'unavailable'.
  const outcome: GraphicPrintOutcome = { kind: judged > 0 || faults.length > 0 ? 'rejected' : 'unavailable', calls, judged, charged, rejections, faults, outsideChanged: 0 };
  // A refusal before any reply is not remembered: consent or allowance may change before the next run.
  if (charged > 0) remember(outcome, null);
  return done(outcome, local);
}

/**
 * The accepted print as a Source result. It carries no on-device replay descriptor: Keep must apply these pixels, not
 * re-run the placement that the print replaced.
 */
function printedCrop(rgbCrop: RgbCrop, data: Uint8Array, local: RgbCrop): RgbCrop {
  const placedAssetBox = local.surfaceAsset?.placedBox ?? local.flatAsset?.placedBox ?? local.placedAssetBox;
  return { width: rgbCrop.width, height: rgbCrop.height, roi: { ...rgbCrop.roi }, data, ...(placedAssetBox ? { placedAssetBox } : {}) };
}
