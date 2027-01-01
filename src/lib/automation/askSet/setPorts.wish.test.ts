/** A planned set holds each result against the wish by code, too. */
import { expect, it, vi } from 'vitest';

import type { cutOut } from '@/lib/automation/cutTool/cutOut';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

import { knowCut, type KnowAsk } from './knowCut';
import { setPorts, type SetHands } from './setPorts';

vi.mock('@/lib/automation/programBox/programBoxRun', () => ({ runProgramInBox: vi.fn() }));

it('names another shape than the wish and words written along, and nothing where the wish is not known', async () => {
  const W = 60, H = 40, ground = (): Uint8ClampedArray<ArrayBuffer> => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) if (p % W > 20 && p % W < 40 && p > W * 10 && p < W * 30) data.set([40, 70, 170], p * 4); return data; };
  const photo = { width: W, height: H, data: ground() }, cover = Uint8Array.from({ length: W * H }, (_, p) => (photo.data[p * 4]! < 255 ? 255 : 0)), signal = new AbortController().signal;
  const thing = { ok: true, use: 'yes', say: [], report: { by: 'finder', agrees: null, empty: { side: 'top', share: 0 } }, thing: 'the block', left: 21, top: 10, pixels: { width: 19, height: 20, data: new Uint8ClampedArray(19 * 20 * 4).fill(255) } } as unknown as Awaited<ReturnType<typeof cutOut>>;
  vi.mocked(runProgramInBox).mockResolvedValue({ results: [{ kind: 'picture', name: 'out.png', width: W, height: H, quality: null, bytes: new Uint8Array(photo.data) }], answer: null, printed: '' });
  const say = async (wish?: string): Promise<unknown> => {
    const ports = setPorts({ boxes: [{}], ...(wish ? { wish } : {}), know: async (ask: KnowAsk, load: () => Promise<typeof photo>) => knowCut(await load(), ask, { cover: () => Promise.resolve(cover), cut: () => Promise.resolve(thing) }, signal), print: () => Promise.resolve('p'), load: () => Promise.resolve(photo), hash: () => 'h', keep: () => Promise.resolve('kept'), timed: (_step: string, work: () => Promise<unknown>) => work() } as unknown as SetHands);
    const row = await ports.run("words('Sale in the sky')", 'a.jpg', { lies: 'stands', own: null } as never, signal);
    if (!('say' in row)) throw new Error(JSON.stringify(row)); return row.say;
  };
  expect(await say('Write Sale in the sky, 1:1')).toMatch(/not 1 to 1[^]*“in the sky” is written/u);
  expect(await say()).toBe('');
});
