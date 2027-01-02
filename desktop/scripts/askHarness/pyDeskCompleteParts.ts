/**
 * Consent, hold, cap, and dispatch gate for `cg.complete_parts`: uses Ask's existing road for made pictures
 * (`ChainPorts['paint']`, `PICTURE_USD`, `PICTURE_HOLD_USD`, `AGREED`), with no second provider road.
 * Nothing leaves the device without explicit consent and room inside the spending and picture caps.
 */
import { wholePart } from '@/lib/automation/askChain/part';
import { PICTURE_HOLD_USD, PICTURE_USD } from '@/lib/automation/askChain/picturePrice';
import { NoAnswer, NotSent, type ChainPorts, type PaintAsk, type Painted, type Pixels } from '@/lib/automation/askChain/types';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { AGREED } from '@/lib/automation/askRoad/passes';
import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';

import type { DeskPicture, NamedTool } from '../pydesk/deskToolsPort';

const MADE = 1;
const MAX_PIECES = 4;
const MAX_EDGE = 2048;
const MAX_WORDS = 8000;
const EPS = 1e-9;

/** Defense-in-depth mirror of cg/complete_parts.py's person-word check. */
const PERSON_WORD_RE = /\b(?:person|people|human|humans|man|men|woman|women|girl|girls|boy|boys|child|children|kid|kids|baby|babies|infant|toddler|lady|ladies|gentleman|model|models|portrait|selfie|bride|groom|worker|rider|player|dancer|singer|crowd|couple|family|face|faces|head|heads|hair|hand|hands|finger|fingers|thumb|thumbs|palm|palms|wrist|wrists|arm|arms|elbow|elbows|shoulder|shoulders|neck|throat|chest|torso|waist|hip|hips|body|bodies|leg|legs|thigh|thighs|knee|knees|calf|ankle|ankles|foot|feet|toe|toes|skin|eye|eyes|ear|ears|nose|mouth|lip|lips|cheek|cheeks|chin|forehead|eyebrow|eyebrows|beard|mustache)(?:['’]s)?\b/iu;

export const isPersonPieceName = (name: string): boolean => PERSON_WORD_RE.test(name);

/** What is shown to the person BEFORE anything is sent. `mostUsd` is the exact hold reserved before dispatch. */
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

/** Live spend and hold state of one gate (inspectable in tests to prove the price told is the price held). */
export interface CompletePartsGateState {
  pictures: number;
  spentUsd: number;
  heldUsd: number;
  isRefused: boolean;
}

export const newCompletePartsGateState = (): CompletePartsGateState => ({ pictures: 0, spentUsd: 0, heldUsd: 0, isRefused: false });

/** Ask's existing road for made pictures, plus consent and cap. Absent `paint` means nothing is set up. */
export interface PictureRoad {
  readonly paint?: ChainPorts['paint'];
  /** `'agy'` only when Ask's existing Antigravity picture road is active; undefined for Google Gemini API key. */
  readonly by?: 'agy';
  readonly recipient?: string;
  /** Cap on pictures and USD; defaults to Ask's `AGREED`. */
  readonly agreed?: { readonly pictures: number; readonly usd: number };
  /** Optional dynamic remaining budget from the enclosing wish (for example `--most` minus planner spend). */
  readonly remainingUsd?: () => number;
  /** Plain explanation when `paint` is absent (for example, why Antigravity is unavailable here). */
  readonly unavailableWhy?: string;
  /** Asked BEFORE anything leaves. Must return true to send; absent means never send. */
  readonly agree?: (plan: CompletePartsPlan) => Promise<boolean>;
  readonly onSpent?: (usd: number, pictures: number) => void;
  readonly close?: () => void | Promise<void>;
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
): CompletePartsPlan {
  const isPlan = by === 'agy';
  const pictures = (pieces.length > 0 ? 1 : 0) + (hasGround ? 1 : 0);
  const to = recipient ?? (isPlan ? 'your Antigravity plan' : 'Google (Gemini)');
  const whatParts: string[] = [];
  if (pieces.length > 0) whatParts.push(`crops of these pieces: ${pieces.join(', ')}`);
  if (hasGround) whatParts.push('the photo for the ground');
  const what = whatParts.join(', and ');
  const aboutUsd = isPlan ? 0 : Math.round(pictures * PICTURE_USD * 100) / 100;
  const mostUsd = isPlan ? 0 : Math.round(pictures * PICTURE_HOLD_USD * 100) / 100;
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
  // Consent and availability decisions must never be cached across runs by deskStore.
  isOpen: true as const,
});

function errorUsd(error: unknown, fallback: number): { readonly usd: number; readonly wasSent: boolean } {
  if (error instanceof NotSent) return { usd: 0, wasSent: false };
  const rec = isRecord(error) ? error : null;
  if (rec && typeof rec.usd === 'number') {
    const isLost = rec.isLost === true;
    const unsent = rec.usd === 0 && !isLost && error instanceof NoAnswer;
    return { usd: rec.usd, wasSent: !unsent };
  }
  return { usd: fallback, wasSent: true };
}

export function completePartsTool(road?: PictureRoad, state: CompletePartsGateState = newCompletePartsGateState()): NamedTool {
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
      make: async (given, signal) => {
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

        const cap = road.agreed ?? AGREED;
        const plan = buildCompletePartsPlan(pieces, hasGround, road);
        const holdPerPic = plan.isPlan ? 0 : PICTURE_HOLD_USD;
        const pricePerPic = plan.isPlan ? 0 : PICTURE_USD;
        const holdUsd = plan.mostUsd;

        const capProblem = (): string | null => {
          if (state.pictures + plan.pictures > cap.pictures) {
            return `Cap reached (${cap.pictures.toString()} pictures at most), so nothing more was sent.`;
          }
          if (!plan.isPlan) {
            const effectiveCap = road.remainingUsd ? Math.min(cap.usd, state.spentUsd + Math.max(0, road.remainingUsd())) : cap.usd;
            if (state.spentUsd + state.heldUsd + holdUsd > effectiveCap + EPS) {
              return `This would exceed the spending cap (${moneyText(effectiveCap)}), so nothing was sent.`;
            }
          }
          return null;
        };

        // 4. Cap check BEFORE asking for consent or sending.
        const overBefore = capProblem();
        if (overBefore !== null) return refused(true, false, overBefore);

        // Validate ground shape before asking for consent so nobody agrees to an unsendable picture.
        const groundPic = hasGround ? given[hasSheet ? 1 : 0]! : null;
        const groundFit = groundPic ? wholePart(groundPic, road.by) : null;
        if (groundPic && !groundFit) {
          return refused(true, false, 'The photo shape does not fit the image model for ground completion.');
        }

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

        // 6. Re-check cap after async consent, then reserve the exact hold told in `plan.mostUsd`.
        const overAfter = capProblem();
        if (overAfter !== null) return refused(true, false, overAfter);

        const asks: PaintAsk[] = [];
        if (hasSheet) {
          const part = asPixels(given[0]!);
          asks.push({
            part,
            hole: new Uint8Array(part.width * part.height).fill(1),
            words: sheetWords as string,
            shape: '1:1',
            attempt,
            whole: true,
            asDrawn: true,
            ...(road.by ? { by: road.by } : {}),
          });
        }
        if (groundPic && groundFit) {
          const part = asPixels(groundPic);
          asks.push({
            part,
            hole: new Uint8Array(part.width * part.height).fill(1),
            words: groundWords as string,
            shape: groundFit.shape,
            attempt,
            whole: true,
            asDrawn: true,
            ...(road.by ? { by: road.by } : {}),
          });
        }

        // Reserve the full told hold BEFORE the first outbound call.
        state.heldUsd = Math.round((state.heldUsd + holdUsd) * 10_000) / 10_000;
        state.pictures += asks.length;

        const returned: { readonly width: number; readonly height: number }[] = [];
        const blocks: Uint8Array[] = [];
        let batchUsd = 0;
        let remainingHeld = holdUsd;
        const release = (amount: number): void => {
          const drop = Math.min(remainingHeld, amount);
          remainingHeld = Math.max(0, Math.round((remainingHeld - drop) * 10_000) / 10_000);
          state.heldUsd = Math.max(0, Math.round((state.heldUsd - drop) * 10_000) / 10_000);
        };

        try {
          for (let i = 0; i < asks.length; i += 1) {
            const one = asks[i]!;
            let made: Painted;
            try {
              made = await road.paint(one, signal);
            } catch (error) {
              const { usd, wasSent } = errorUsd(error, pricePerPic);
              release(holdPerPic);
              if (wasSent) {
                state.spentUsd = Math.round((state.spentUsd + usd) * 10_000) / 10_000;
                batchUsd += usd;
              } else {
                state.pictures = Math.max(0, state.pictures - 1);
              }
              // Release holds and picture slots for any subsequent pictures in the batch that were never sent.
              const unsentTail = asks.length - 1 - i;
              if (unsentTail > 0) {
                release(unsentTail * holdPerPic);
                state.pictures = Math.max(0, state.pictures - unsentTail);
              }
              road.onSpent?.(state.spentUsd, state.pictures);
              if (signal.aborted) throw error;
              const why = error instanceof Error ? error.message : 'The image model gave no picture.';
              return refused(true, true, why);
            }
            release(holdPerPic);
            state.spentUsd = Math.round((state.spentUsd + made.usd) * 10_000) / 10_000;
            batchUsd += made.usd;
            returned.push({ width: made.patch.width, height: made.patch.height });
            blocks.push(new Uint8Array(made.patch.data.buffer, made.patch.data.byteOffset, made.patch.data.byteLength));
          }
          road.onSpent?.(state.spentUsd, state.pictures);
          return {
            value: { available: true, agreed: true, by: road.by ?? 'gemini', usd: batchUsd, pictures: returned },
            blocks,
            isOpen: true,
          };
        } finally {
          if (remainingHeld > 0) release(remainingHeld);
        }
      },
      sizes: ({ pictures: pics }) => {
        if (!Array.isArray(pics)) return [];
        return pics.flatMap((one) => (isRecord(one) && isWhole(one.width, 1, 16_384) && isWhole(one.height, 1, 16_384) ? [one.width * one.height * 4] : []));
      },
    };
  };
}
