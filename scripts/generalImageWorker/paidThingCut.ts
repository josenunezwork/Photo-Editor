import { admitPaidOutline } from '@/lib/automation/generalImage/paidOutlineMatte';
import type { CutAsk } from '@/lib/automation/cutTool/cutOut';

import { createHash } from 'node:crypto';

import { buildGeminiOutlineBody, parseGeminiOutlineReply, planGeminiOutlineCanvas, renderGeminiOutlineCarrier, type GeminiOutlineBody } from './geminiOutlineRequest';

/** Sends one request and gives back the service's answer. Whoever calls has asked the person first, with the price, and keeps the count of what was spent. */
export type SendOutline = (body: GeminiOutlineBody, signal: AbortSignal) => Promise<unknown>;

/**
 * The paid outline as `cutOut` asks for it: as `exact`, or as `find` for a cut that somebody saw to be wrong. Only the outline of the
 * answer is used, never its colors, and only when it is the outline of this very photo: moved, warped, repainted or see-through
 * ones are refused, and `refused` is told why.
 */
export function paidThingCut(send: SendOutline, refused?: (why: string) => void): NonNullable<CutAsk['exact']> {
  return async (part, thing, signal) => {
    const rgba = new Uint8Array(part.data.buffer, part.data.byteOffset, part.data.byteLength), source = { width: part.width, height: part.height, rgba }, plan = planGeminiOutlineCanvas(part.width, part.height), carrier = renderGeminiOutlineCarrier(source, plan);
    const reply = parseGeminiOutlineReply(await send(buildGeminiOutlineBody({ carrier, plan, noun: thing }), signal));
    signal.throwIfAborted();
    if (reply.status !== 'image') { refused?.(reply.status); return null; }
    const made = admitPaidOutline({ source, carrier, reply: reply.raster, mapping: plan, sourcePixelDigest: createHash('sha256').update(rgba).digest('hex') });
    if (made.status === 'admitted') return made.alpha;
    refused?.(made.reason);
    return null;
  };
}
