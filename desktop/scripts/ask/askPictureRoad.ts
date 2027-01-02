/**
 * Connects CLI `askPython` to Ask's existing made-picture road (`createChainRoutes` + `chainPaint.ts` +
 * `paidImageCall.ts` + `imageReservationLedger.ts`). Zero new provider code: uses the exact Gemini 2K
 * pricing, holds, ledger, escalation receipt, and disk journal that Ask already ships.
 */
import { join } from 'node:path';

import { NoAnswer, NotSent, type ChainPorts, type PaintAsk, type Painted } from '@/lib/automation/askChain/types';
import { packedHole, paintKey } from '@/lib/automation/generalImage/chainClient';
import { AGREED } from '@/lib/automation/askRoad/passes';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodePngPixels } from '@/lib/image/pngDecoder';

import type { WishPurse } from '../../../scripts/claudeKey/claudeByKey';
import { createChainRoutes, type ChainExchange } from '../../../scripts/generalImageWorker/chainService';
import { createGeminiInteractions } from '../../../scripts/generalImageWorker/geminiImageService';
import { openImageReservationLedger } from '../../../scripts/generalImageWorker/imageReservationLedger';
import { createPaidImageCallRunner } from '../../../scripts/generalImageWorker/paidImageCall';
import {
  MAX_PICTURE_BOUND_MICROS,
  newCompletePartsGateState,
  type CompletePartsGateState,
  type CompletePartsPlan,
  type PictureRoad,
} from '../askHarness/pyDeskCompleteParts';
import type { Terminal, Told } from './askHands';
import { GOOGLE_KEY_PLACES } from './askKey';

const POLL_MS = 250;

interface LocalReply { readonly status: number; readonly body: unknown }

function serveLocal(routes: ReturnType<typeof createChainRoutes>, method: 'GET' | 'POST', path: string, body: unknown, signal: AbortSignal): Promise<LocalReply> {
  return new Promise((done, fail) => {
    let settled = false;
    const exchange: ChainExchange = {
      signal,
      read: () => Promise.resolve(body),
      setDeadline: () => undefined,
      live: () => !settled && !signal.aborted,
      send: (status, replyBody) => { settled = true; done({ status, body: replyBody }); },
    };
    void routes.serve(method, path, exchange).then(() => {
      if (!settled) fail(signal.aborted ? (signal.reason as Error) : new NoAnswer('The image road gave no reply.'));
    }, fail);
  });
}

function paintError(reply: LocalReply): Error {
  const rec = isRecord(reply.body) ? reply.body : {};
  const say = typeof rec.say === 'string' && rec.say ? rec.say : 'The image model gave no picture.';
  const err = reply.status === 429 ? new NotSent(say) : new NoAnswer(say);
  return Object.assign(err, {
    ...(typeof rec.usd === 'number' ? { usd: rec.usd } : {}),
    ...(rec.lost === true ? { isLost: true } : {}),
    ...(rec.refusal === true ? { isRefusal: true } : {}),
    ...(rec.guess === true ? { isGuess: true } : {}),
  });
}

function waitPoll(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    const stop = (): void => { clearTimeout(timer); fail(signal.reason as Error); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms);
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  });
}

/** In-process client over Ask's existing `createChainRoutes` (chainService.ts + chainPaint.ts), capped to `maxCallMicros`. */
export async function openChainPicturePainter(
  googleKey: string,
  folder: string,
  maxCallMicros = MAX_PICTURE_BOUND_MICROS,
): Promise<{ readonly paint: NonNullable<ChainPorts['paint']>; readonly close: () => Promise<void> }> {
  const limitMicros = Math.max(0, Math.min(Math.floor(maxCallMicros), MAX_PICTURE_BOUND_MICROS));
  const ledgerPath = join(folder, 'image-reservations.json');
  const ledger = await openImageReservationLedger(ledgerPath);
  const calls = createPaidImageCallRunner(() => ledger);
  const routes = createChainRoutes({
    means: { claude: null, google: createGeminiInteractions(googleKey), maxCostMicros: limitMicros },
    ledgerPath,
    ledger: () => ledger,
    calls,
    slot: () => Promise.resolve(() => undefined),
  });

  const paint: NonNullable<ChainPorts['paint']> = async (ask: PaintAsk, signal: AbortSignal): Promise<Painted> => {
    signal.throwIfAborted();
    const key = await paintKey(ask);
    const png = (one: PaintAsk['part']): string =>
      Buffer.from(encodeRgba8PngFastBytes({ width: one.width, height: one.height, data: new Uint8Array(one.data.buffer, one.data.byteOffset, one.data.byteLength) })).toString('base64');
    const body = {
      part: png(ask.part),
      ...(ask.whole ? { whole: true, others: (ask.others ?? []).map(png) } : {}),
      hole: Buffer.from(packedHole(ask.hole)).toString('base64'),
      ...(ask.keep ? { keep: Buffer.from(packedHole(ask.keep)).toString('base64') } : {}),
      ...(ask.asDrawn ? { asDrawn: true } : {}),
      ...(ask.by ? { by: ask.by } : {}),
      words: ask.words,
      shape: ask.shape,
      attempt: ask.attempt,
    };
    const posted = await serveLocal(routes, 'POST', '/v1/chain/paint', body, signal);
    if (posted.status >= 400) throw Object.assign(paintError(posted), posted.status < 500 ? { usd: 0 } : {});
    for (;;) {
      const got = await serveLocal(routes, 'GET', `/v1/chain/paint/${key}`, null, signal);
      if (got.status === 202) { await waitPoll(POLL_MS, signal); continue; }
      if (got.status !== 200 || !isRecord(got.body) || typeof got.body.patch !== 'string') throw paintError(got);
      const decoded = await decodePngPixels(Buffer.from(got.body.patch, 'base64'));
      return {
        patch: { width: decoded.width, height: decoded.height, data: new Uint8ClampedArray(decoded.data) },
        placed: (got.body.placed === 'known' || got.body.placed === 'other' ? got.body.placed : 'unknown'),
        shift: typeof got.body.shift === 'number' ? got.body.shift : 0,
        usd: typeof got.body.usd === 'number' ? got.body.usd : 0,
        isNew: got.body.isNew === true,
        ...(got.body.guess === true ? { isGuess: true } : {}),
      };
    }
  };

  return { paint, close: () => ledger.close() };
}

/**
 * Terminal / headless consent callback for made pictures in `askPython`.
 * At a terminal: ALWAYS asks (`--yes` never answers for full-size crops/photo going to Google).
 * Headless: only allowed when `--complete`, `--yes`, AND `--most DOLLARS` were all explicitly given.
 */
export function terminalPictureConsent(
  { complete = false, mostUsd, yes }: { readonly complete?: boolean; readonly mostUsd: number | null; readonly yes: boolean },
  terminal: Terminal | null,
  told: Told,
): (plan: CompletePartsPlan) => Promise<boolean> {
  return async (plan) => {
    if (terminal === null) {
      if (!complete || !yes || mostUsd === null) {
        told.say(`${plan.summary} Nobody sits at a terminal to agree, so hidden areas were left clear. Headless completion needs --complete together with --yes and --most DOLLARS.`);
        return false;
      }
      told.say(plan.summary);
      return true;
    }
    return /^\s*y(?:es)?\s*$/iu.test(await terminal.ask(`${plan.summary} Complete hidden areas? (y/n) `));
  };
}

/** Build the CLI `PictureRoad` for `askPython`: uses Google key via Ask's `chainService`, or explains plainly when unset or `--helium agy`. */
export async function cliPictureRoad(options: {
  readonly googleKey: string | null;
  readonly isAgyRequested?: boolean;
  readonly folder: string;
  readonly capUsd: number;
  readonly maxPictures?: number;
  readonly purse?: WishPurse;
  readonly state?: CompletePartsGateState;
  readonly remainingUsd?: () => number;
  readonly agree: (plan: CompletePartsPlan) => Promise<boolean>;
  readonly onSpent?: (usd: number, pictures: number) => void;
  readonly onCapStop?: () => void;
}): Promise<PictureRoad> {
  const { agree, capUsd, folder, googleKey, isAgyRequested = false, maxPictures, onCapStop, onSpent, purse, remainingUsd, state } = options;
  if (isAgyRequested) {
    return {
      unavailableWhy: 'No road for made pictures is set up here: Antigravity for made pictures runs only through the desktop engine, not standalone CLI, so hidden areas were left clear.',
    };
  }
  if (!googleKey) {
    return {
      unavailableWhy: `No road for made pictures is set up here (set ${GOOGLE_KEY_PLACES}), so hidden areas were left clear.`,
    };
  }
  const safeCapUsd = Math.max(0, capUsd);
  const safePictures = maxPictures === undefined ? AGREED.pictures : Math.max(0, Math.min(AGREED.pictures, Math.floor(maxPictures)));
  const { close, paint } = await openChainPicturePainter(googleKey, folder, Math.floor(safeCapUsd * 1e6));
  const gateState = state ?? newCompletePartsGateState();
  let closed = false;
  return {
    paint,
    recipient: 'Google (Gemini)',
    agreed: { pictures: safePictures, usd: safeCapUsd },
    state: gateState,
    ...(purse ? { purse } : {}),
    ...(remainingUsd ? { remainingUsd } : {}),
    agree,
    ...(onSpent ? { onSpent } : {}),
    ...(onCapStop ? { onCapStop } : {}),
    close: async () => { if (closed) return; closed = true; await close(); },
  };
}
