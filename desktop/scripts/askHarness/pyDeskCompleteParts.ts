/**
 * Consent, hold, cap, and dispatch gate for `cg.complete_parts`: uses Ask's existing road for made pictures
 * (`ChainPorts['paint']`, `PICTURE_USD`, `geminiDirectPictureCostBound`, `AGREED`, `WishPurse`), with no second
 * provider road. Nothing leaves the device without explicit consent and room inside the shared wish purse and caps.
 */
import { wholePart } from '@/lib/automation/askChain/part';
import { PICTURE_USD } from '@/lib/automation/askChain/picturePrice';
import { NoAnswer, NotSent, type ChainPorts, type PaintAsk, type Painted, type Pixels } from '@/lib/automation/askChain/types';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { AGREED } from '@/lib/automation/askRoad/passes';
import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';

import type { WishPurse } from '../../../scripts/claudeKey/claudeByKey';
import { geminiDirectPictureCostBound } from '../../../scripts/generalImageWorker/imagePrices';
import type { DeskPicture, NamedTool } from '../pydesk/deskToolsPort';

const MADE = 1;
const MAX_PIECES = 4;
const MAX_EDGE = 2048;
const MAX_WORDS = 8000;
const EPS = 1e-9;

export const PICTURE_PAINTER = 'gemini-nano-banana-3';
export const MAX_PICTURE_BOUND_MICROS = geminiDirectPictureCostBound(PICTURE_PAINTER, MAX_EDGE, MAX_EDGE, MAX_WORDS)!;
export const MAX_PICTURE_BOUND_USD = Math.ceil(MAX_PICTURE_BOUND_MICROS / 10_000) / 100;
export const MIN_PICTURE_BOUND_USD = Math.ceil(geminiDirectPictureCostBound(PICTURE_PAINTER, 1, 1, 0)! / 10_000) / 100;

/** Exact upper bound of one call to `chainService.ts` (`geminiDirectPictureCostBound`), in micro-dollars. */
export const pictureCallBoundMicros = (width: number, height: number, words: string): number | null =>
  geminiDirectPictureCostBound(PICTURE_PAINTER, width, height, Buffer.byteLength(words));

const roundMicros = (usd: number): number => Math.round(usd * 1e6) / 1e6;

/** Defense-in-depth mirror of cg/complete_parts.py's person-word check (letter boundaries catch underscore/digit names). */
const PERSON_WORD_RE = /(?<![A-Za-z])(?:person|people|human|humans|man|men|woman|women|girl|girls|boy|boys|child|children|kid|kids|baby|babies|infant|toddler|lady|ladies|gentleman|model|models|portrait|selfie|bride|groom|worker|rider|player|dancer|singer|crowd|couple|family|shopper|shoppers|customer|customers|runner|runners|face|faces|head|heads|hair|hand|hands|finger|fingers|thumb|thumbs|palm|palms|wrist|wrists|arm|arms|forearm|forearms|elbow|elbows|shoulder|shoulders|neck|throat|chest|torso|waist|hip|hips|body|bodies|leg|legs|thigh|thighs|knee|knees|calf|shin|shins|ankle|ankles|foot|feet|toe|toes|skin|eye|eyes|ear|ears|nose|mouth|lip|lips|cheek|cheeks|chin|jaw|jaws|forehead|eyebrow|eyebrows|beard|mustache)(?:['’]s)?(?![A-Za-z])/iu;

export const isPersonPieceName = (name: string): boolean => PERSON_WORD_RE.test(name);

/** What is shown to the person BEFORE anything is sent. `mostUsd` is the exact upper bound held before dispatch. */
export interface CompletePartsPlan {
  readonly pictures: number;
  readonly pieces: readonly string[];
  readonly hasGround: boolean;
  readonly what: string;
  readonly to: string;
  readonly isPlan: boolean;
  readonly aboutUsd: number;
  readonly mostUsd: number;
  readonly summary: string;
}

/** Live spend and hold state of one wish (shared across redos/tries so caps and refusals never reset). */
export interface CompletePartsGateState {
  pictures: number;
  spentUsd: number;
  heldUsd: number;
  isRefused: boolean;
}

export const newCompletePartsGateState = (): CompletePartsGateState => ({ pictures: 0, spentUsd: 0, heldUsd: 0, isRefused: false });

/** Shared purse interface matching `WishPurse` so writer and pictures share one cap in both directions. */
export type PicturePurse = Pick<WishPurse, 'mostUsd' | 'leftUsd' | 'spentUsd' | 'hold'>;

/** Ask's existing road for made pictures, plus consent, shared purse, state, and cap. Absent `paint` means nothing is set up. */
export interface PictureRoad {
  readonly paint?: ChainPorts['paint'];
  /** `'agy'` only when Ask's existing Antigravity picture road is active; undefined for Google Gemini API key. */
  readonly by?: 'agy';
  readonly recipient?: string;
  /** Cap on pictures and USD; defaults to `AGREED.pictures` and the shared purse or per-call upper-bound budget. */
  readonly agreed?: { readonly pictures: number; readonly usd: number };
  /** Shared wish purse (holds and settles in both directions with Claude/Helium askers). */
  readonly purse?: PicturePurse;
  /** Optional dynamic remaining budget from the enclosing wish (for example mock askers that do not share `purse`). */
  readonly remainingUsd?: () => number;
  /** Single wish-scoped state so redos, second tries, and reopened tools never reset counts or refusals. */
  readonly state?: CompletePartsGateState;
  /** Plain explanation when `paint` is absent (for example, why Antigravity is unavailable here). */
  readonly unavailableWhy?: string;
  /** Asked BEFORE anything leaves. Must return true to send; absent means never send. */
  readonly agree?: (plan: CompletePartsPlan) => Promise<boolean>;
  readonly onSpent?: (usd: number, pictures: number) => void;
  /** The spending cap, not the count of pictures, kept a picture from being sent. */
  readonly onCapStop?: () => void;
  readonly close?: () => void | Promise<void>;
}

const stateQueues = new WeakMap<CompletePartsGateState, Promise<void>>();

/** Serialize consent and holds sharing one wish state so concurrent tries (`--twice`) never contend for stdin or double-spend. */
async function withStateLock<T>(state: CompletePartsGateState, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  const prev = stateQueues.get(state) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  const tail = prev.then(() => gate);
  stateQueues.set(state, tail);
  try {
    await new Promise<void>((done, fail) => {
      const stop = (): void => { fail(signal.reason as Error); };
      if (signal.aborted) { stop(); return; }
      signal.addEventListener('abort', stop, { once: true });
      void prev.then(() => { signal.removeEventListener('abort', stop); done(); });
    });
    signal.throwIfAborted();
    return await work();
  } finally {
    release();
    if (stateQueues.get(state) === tail) stateQueues.delete(state);
  }
}

const isWhole = (value: unknown, least: number, most: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= least && value <= most;

const isText = (value: unknown, most: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= most;

const asPixels = ({ data, height, width }: DeskPicture): Pixels => ({ width, height, data: new Uint8ClampedArray(data) });

export function buildCompletePartsPlan(
  pieces: readonly string[],
  hasGround: boolean,
  { by, recipient }: Pick<PictureRoad, 'by' | 'recipient'>,
  callBoundsMicros?: readonly number[],
): CompletePartsPlan {
  const isPlan = by === 'agy';
  const pictures = (pieces.length > 0 ? 1 : 0) + (hasGround ? 1 : 0);
  const to = recipient ?? (isPlan ? 'your Antigravity plan' : 'Google (Gemini)');
  const whatParts: string[] = [];
  if (pieces.length > 0) whatParts.push(`crops of these pieces: ${pieces.join(', ')}`);
  if (hasGround) whatParts.push('the photo for the ground');
  const what = whatParts.join(', and ');
  const aboutUsd = isPlan ? 0 : Math.round(pictures * PICTURE_USD * 100) / 100;
  const mostUsd = isPlan
    ? 0
    : callBoundsMicros
      ? roundMicros(callBoundsMicros.reduce((sum, m) => sum + m, 0) / 1e6)
      : Math.round(pictures * MAX_PICTURE_BOUND_USD * 100) / 100;
  const verb = pictures === 1 ? 'goes' : 'go';
  const priceLine = isPlan
    ? 'Uses your Antigravity plan (1K reply — completed areas will be softer; $0 billed).'
    : `About ${moneyText(aboutUsd)}, at most ${moneyText(mostUsd)} held.`;
  const summary = `${countNoun(pictures, 'picture')} ${verb} to ${to}: ${what}. ${priceLine}`;
  return { pictures, pieces, hasGround, what, to, isPlan, aboutUsd, mostUsd, summary };
}

const refused = (available: boolean, agreed: boolean, why: string) => ({
  value: { available, agreed, why, pictures: [] as readonly { readonly width: number; readonly height: number }[] },
  blocks: [] as Uint8Array[],
  // Consent, cap, availability, and error outcomes must never be cached by deskStore.
  isOpen: true as const,
});

function errorUsd(error: unknown, boundUsd: number): { readonly usd: number; readonly wasSent: boolean } {
  if (error instanceof NotSent) return { usd: 0, wasSent: false };
  const rec = isRecord(error) ? error : null;
  if (rec?.isLost === true) {
    const settled = typeof rec.usd === 'number' ? Math.max(rec.usd, boundUsd) : boundUsd;
    return { usd: settled, wasSent: true };
  }
  if (rec && typeof rec.usd === 'number') {
    const unsent = rec.usd === 0 && error instanceof NoAnswer;
    return { usd: rec.usd, wasSent: !unsent };
  }
  return { usd: boundUsd, wasSent: true };
}

export function completePartsTool(road?: PictureRoad, state: CompletePartsGateState = road?.state ?? newCompletePartsGateState()): NamedTool {
  return (args, pictures) => {
    const { attempt, groundWords = '', hasGround, pieces, sheetWords = '' } = args;
    if (typeof hasGround !== 'boolean' || !Array.isArray(pieces) || pieces.length > MAX_PIECES) return null;
    if (!pieces.every((one): one is string => isText(one, 200))) return null;
    if (!isWhole(attempt, 1, 100)) return null;
    const hasSheet = pieces.length > 0;
    const expectedPics = (hasSheet ? 1 : 0) + (hasGround ? 1 : 0);
    if (expectedPics === 0 || pictures.length !== expectedPics) return null;
    if (hasSheet && !isText(sheetWords, MAX_WORDS)) return null;
    if (hasGround && !isText(groundWords, MAX_WORDS)) return null;
    if (pictures.some(({ height, width }) => width < 1 || height < 1 || Math.max(width, height) > MAX_EDGE)) return null;

    return {
      args: { made: MADE, pieces, hasGround, attempt },
      make: (given, signal) => withStateLock(state, signal, async () => {
        // 1. Nothing set up -> stay on-device with clear holes, told honestly.
        if (!road?.paint) {
          return refused(false, false, road?.unavailableWhy ?? 'No road for made pictures is set up here; hidden areas were left clear.');
        }
        // 2. Defense-in-depth person guard before consent or dispatch.
        const personPiece = pieces.find(isPersonPieceName);
        if (personPiece !== undefined) {
          return refused(true, false, `“${personPiece}” shows a part of a person and is never sent for completion.`);
        }
        // 3. Never a silent send: without a consent callback, refuse.
        if (!road.agree) {
          return refused(true, false, 'Nobody was there to agree before sending, so nothing was sent.');
        }
        if (state.isRefused) {
          return refused(true, false, 'Hidden areas were left clear because sending was declined.');
        }

        // Validate ground shape and compute the exact per-call upper bound BEFORE consent.
        const groundPic = hasGround ? given[hasSheet ? 1 : 0]! : null;
        const groundFit = groundPic ? wholePart(groundPic, road.by) : null;
        if (groundPic && !groundFit) {
          return refused(true, false, 'The photo shape does not fit the image model for ground completion.');
        }

        const isPlan = road.by === 'agy';
        const callEntries: { readonly ask: PaintAsk; readonly boundUsd: number }[] = [];
        const callBoundsMicros: number[] = [];

        if (hasSheet) {
          const part = asPixels(given[0]!);
          const boundMicros = isPlan ? 0 : pictureCallBoundMicros(part.width, part.height, sheetWords as string);
          if (boundMicros === null) {
            return refused(true, false, 'The cost bound for this sheet could not be calculated, so nothing was sent.');
          }
          callBoundsMicros.push(boundMicros);
          callEntries.push({
            ask: {
              part,
              hole: new Uint8Array(part.width * part.height).fill(1),
              words: sheetWords as string,
              shape: '1:1',
              attempt,
              whole: true,
              asDrawn: true,
              ...(road.by ? { by: road.by } : {}),
            },
            boundUsd: roundMicros(boundMicros / 1e6),
          });
        }
        if (groundPic && groundFit) {
          const part = asPixels(groundPic);
          const boundMicros = isPlan ? 0 : pictureCallBoundMicros(part.width, part.height, groundWords as string);
          if (boundMicros === null) {
            return refused(true, false, 'The cost bound for the ground photo could not be calculated, so nothing was sent.');
          }
          callBoundsMicros.push(boundMicros);
          callEntries.push({
            ask: {
              part,
              hole: new Uint8Array(part.width * part.height).fill(1),
              words: groundWords as string,
              shape: groundFit.shape,
              attempt,
              whole: true,
              asDrawn: true,
              ...(road.by ? { by: road.by } : {}),
            },
            boundUsd: roundMicros(boundMicros / 1e6),
          });
        }

        const defaultCapUsd = road.purse ? road.purse.mostUsd : Math.round(AGREED.pictures * MAX_PICTURE_BOUND_USD * 100) / 100;
        const cap = road.agreed ?? { pictures: AGREED.pictures, usd: defaultCapUsd };
        const plan = buildCompletePartsPlan(pieces, hasGround, road, callBoundsMicros);
        const holdUsd = plan.mostUsd;

        const capProblem = (): string | null => {
          if (state.pictures + plan.pictures > cap.pictures) {
            return `Cap reached (${countNoun(cap.pictures, 'picture')} at most), so nothing more was sent.`;
          }
          if (!plan.isPlan) {
            const roomByCap = cap.usd - state.spentUsd - state.heldUsd;
            const roomByPurse = road.purse ? road.purse.leftUsd : Infinity;
            const roomByDynamic = road.remainingUsd ? Math.max(0, road.remainingUsd()) : Infinity;
            const room = Math.min(roomByCap, roomByPurse, roomByDynamic);
            if (holdUsd > room + EPS) {
              road.onCapStop?.();
              const shownCap = Math.min(cap.usd, road.purse ? road.purse.mostUsd : cap.usd);
              return `This would exceed the spending cap (${moneyText(shownCap)}), so nothing was sent.`;
            }
          }
          return null;
        };

        // 4. Cap check BEFORE asking for consent or sending.
        const overBefore = capProblem();
        if (overBefore !== null) return refused(true, false, overBefore);

        // 5. Explicit consent BEFORE holding or sending anything.
        let saidYes = false;
        try {
          saidYes = await road.agree(plan);
        } catch {
          saidYes = false;
        }
        signal.throwIfAborted();
        if (!saidYes) {
          state.isRefused = true;
          return refused(true, false, 'Nothing was sent because you did not agree.');
        }

        // 6. Re-check cap after async consent, then reserve the exact told bound in BOTH state and shared purse BEFORE dispatch.
        const overAfter = capProblem();
        if (overAfter !== null) return refused(true, false, overAfter);

        const purseSettles: (((real: number) => void) | null)[] = callEntries.map(({ boundUsd }) => (
          !plan.isPlan && road.purse && boundUsd > 0 ? road.purse.hold(boundUsd) : null
        ));
        state.heldUsd = roundMicros(state.heldUsd + holdUsd);
        state.pictures += callEntries.length;

        const returned: { readonly width: number; readonly height: number }[] = [];
        const blocks: Uint8Array[] = [];
        let batchUsd = 0;
        let remainingHeld = holdUsd;
        const releaseLocal = (amount: number): void => {
          const drop = Math.min(remainingHeld, amount);
          remainingHeld = Math.max(0, roundMicros(remainingHeld - drop));
          state.heldUsd = Math.max(0, roundMicros(state.heldUsd - drop));
        };
        const settleEntry = (idx: number, actualUsd: number): void => {
          const settle = purseSettles[idx];
          if (settle) {
            purseSettles[idx] = null;
            settle(actualUsd);
          }
        };

        let partialWhy: string | null = null;
        try {
          for (let i = 0; i < callEntries.length; i += 1) {
            const { ask: one, boundUsd } = callEntries[i]!;
            if (i > 0 && !plan.isPlan) {
              // Release entry i's pre-hold synchronously so true remaining room reflects any prior picture overage or writer spend.
              releaseLocal(boundUsd);
              settleEntry(i, 0);
              const roomByCap = cap.usd - state.spentUsd - state.heldUsd;
              const roomByPurse = road.purse ? road.purse.leftUsd : Infinity;
              const roomByDynamic = road.remainingUsd ? Math.max(0, road.remainingUsd()) : Infinity;
              const room = Math.min(roomByCap, roomByPurse, roomByDynamic);
              if (boundUsd > room + EPS) {
                state.pictures = Math.max(0, state.pictures - 1);
                for (let j = i + 1; j < callEntries.length; j += 1) {
                  releaseLocal(callEntries[j]!.boundUsd);
                  settleEntry(j, 0);
                  state.pictures = Math.max(0, state.pictures - 1);
                }
                const shownCap = Math.min(cap.usd, road.purse ? road.purse.mostUsd : cap.usd);
                road.onCapStop?.();
                partialWhy = `The remaining picture would exceed the spending cap (${moneyText(shownCap)}), so it was not sent.`;
                break;
              }
              if (road.purse && boundUsd > 0) purseSettles[i] = road.purse.hold(boundUsd);
              remainingHeld = roundMicros(remainingHeld + boundUsd);
              state.heldUsd = roundMicros(state.heldUsd + boundUsd);
            }
            let made: Painted;
            try {
              made = await road.paint(one, signal);
            } catch (error) {
              const { usd, wasSent } = errorUsd(error, boundUsd);
              releaseLocal(boundUsd);
              settleEntry(i, wasSent ? usd : 0);
              if (wasSent) {
                state.spentUsd = roundMicros(state.spentUsd + usd);
                batchUsd = roundMicros(batchUsd + usd);
              } else {
                state.pictures = Math.max(0, state.pictures - 1);
              }
              // Release holds and picture slots for any subsequent pictures in the batch that were never sent.
              for (let j = i + 1; j < callEntries.length; j += 1) {
                releaseLocal(callEntries[j]!.boundUsd);
                settleEntry(j, 0);
                state.pictures = Math.max(0, state.pictures - 1);
              }
              road.onSpent?.(state.spentUsd, state.pictures);
              if (signal.aborted) throw error;
              const why = error instanceof Error ? error.message : 'The image model gave no picture.';
              if (returned.length > 0) {
                partialWhy = why;
                break;
              }
              return refused(true, true, why);
            }
            releaseLocal(boundUsd);
            settleEntry(i, made.usd);
            state.spentUsd = roundMicros(state.spentUsd + made.usd);
            batchUsd = roundMicros(batchUsd + made.usd);
            road.onSpent?.(state.spentUsd, state.pictures);
            returned.push({ width: made.patch.width, height: made.patch.height });
            blocks.push(new Uint8Array(made.patch.data.buffer, made.patch.data.byteOffset, made.patch.data.byteLength));
          }
          road.onSpent?.(state.spentUsd, state.pictures);
          // Successful completion is cached in deskStore so kernel replay (`bringBack`) and `handedBy` never re-prompt or lose completions.
          return {
            value: {
              available: true,
              agreed: true,
              by: road.by ?? 'gemini',
              usd: batchUsd,
              pictures: returned,
              ...(partialWhy ? { partialWhy } : {}),
            },
            blocks,
          };
        } finally {
          if (remainingHeld > 0) releaseLocal(remainingHeld);
          for (let j = 0; j < purseSettles.length; j += 1) settleEntry(j, 0);
        }
      }),
      sizes: ({ pictures: pics }) => {
        if (!Array.isArray(pics)) return [];
        return pics.flatMap((one) => (isRecord(one) && isWhole(one.width, 1, 16_384) && isWhole(one.height, 1, 16_384) ? [one.width * one.height * 4] : []));
      },
    };
  };
}
