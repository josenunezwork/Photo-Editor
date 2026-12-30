import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { PaintAsk, Pixels } from '@/lib/automation/askChain/types';
import { packedHole, paintKey } from '@/lib/automation/generalImage/chainClient';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { createChainRoutes, type ChainMeans } from './chainService';
import { createGeminiInteractions } from './geminiImageService';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { createPaidImageCallRunner } from './paidImageCall';

export const W = 160, H = 120;
export function scene(hasDisc: boolean): Pixels {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const v = 125 + 26 * Math.sin(x / 11 + y / 23) + 18 * Math.sin(y / 8 - x / 31) + ((Math.floor(x / 23) * 3 + Math.floor(y / 17) * 2) % 7 < 2 ? -38 : 0);
    data.set(hasDisc && Math.hypot(x - 80, y - 60) < 18 ? [30, 60, 190, 255] : [v + 12, v, v - 14, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
export const png = ({ data, height, width }: Pixels): string => Buffer.from(encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(data) })).toString('base64');
export const hole = Uint8Array.from({ length: W * H }, (_, p) => (Math.abs(p % W - 80) < 24 && Math.abs(Math.floor(p / W) - 60) < 24 ? 1 : 0));
export const asked: PaintAsk = { part: scene(true), hole, words: 'Take the blue disc away.', shape: '4:3', attempt: 1 };
export const body = (more: object = { by: 'agy' }) => ({ part: png(asked.part), hole: Buffer.from(packedHole(hole)).toString('base64'), words: asked.words, shape: asked.shape, attempt: 1, ...more });

export let desk = '';
export const openDesk = async (): Promise<void> => { desk = await mkdtemp(join(tmpdir(), 'chain-agy-')); };
export const clearDesk = (): Promise<void> => rm(desk, { recursive: true, force: true });
/** An engine over the same folder: a second one is that engine after a restart. */
export function engine(means: Partial<ChainMeans>) {
  const ledger = createInMemoryImageReservationLedger(), routes = createChainRoutes({ means: { claude: null, google: 'off', maxCostMicros: 1, ...means }, ledgerPath: join(desk, 'image-reservations.json'), ledger: () => ledger, calls: createPaidImageCallRunner(() => ledger), slot: () => Promise.resolve(() => undefined) });
  const call = async (method: string, path: string, given?: unknown, signal = new AbortController().signal): Promise<{ status: number; body: Record<string, unknown> }> => {
    let got = { status: 0, body: {} };
    await routes.serve(method, `/v1/chain/${path}`, { signal, live: () => true, setDeadline: () => undefined, read: () => Promise.resolve(given), send: (status, said) => { got = { status, body: said as object }; } });
    return got;
  };
  const finished = async () => { const key = await paintKey(asked); for (;;) { const got = await call('GET', `paint/${key}`); if (got.status !== 202) return got; await new Promise((next) => { setTimeout(next, 10); }); } };
  return { call, finished, ledger, paint: async (given = body()) => { const at = await call('POST', 'paint', given); return at.status === 202 ? finished() : at; } };
}

export const net = (status = 429) => { const post = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: { code: status, message: 'monthly spending cap' } }), { status }))); return { post, google: createGeminiInteractions('made-up-key-1234567890', post as unknown as typeof fetch) }; };
