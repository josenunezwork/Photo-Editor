/** What the desk's last step of a cut-out asks for and gives back; the networks are played by a stand-in. The step itself: fineEdge/finerEdge.test.ts. */
import { expect, it, vi } from 'vitest';

import type { DeskPicture } from '../pydesk/deskToolsPort';
import type { EdgeHost } from './fineEdge/edgeHost';
import { edgeTool } from './pyDeskEdge';

/** Seven wide, so that the packed mask has a pixel more in each row. */
const WIDE = 7, HIGH = 5, signal = new AbortController().signal;
const photo: DeskPicture = { width: WIDE, height: HIGH, data: new Uint8ClampedArray(WIDE * HIGH * 4).fill(255) }, cover = Uint8Array.from({ length: WIDE * HIGH }, (_, p) => (p % WIDE < 4 ? 255 : 0));
const packed: DeskPicture = { width: 2, height: HIGH, data: Uint8ClampedArray.from({ length: 8 * HIGH }, (_, n) => (n % 8 < 4 ? 255 : 0)) };
const draw = vi.fn<EdgeHost['draw']>(({ mask }) => Promise.resolve({ made: mask.map((value, p) => (p === 4 ? 128 : value)), band: mask.map((_, p) => Number(p === 4)), isSame: true }));
const host = (others = 0): EdgeHost => ({ lacks: () => null, isSound: () => true, freeBytes: () => 64e9, others: () => Promise.resolve(others), draw });

it('hands the networks the mask as large as the photo, and gives the edge back as one block of that size', async () => {
  const call = edgeTool(host())({ own: true, said: '', settled: true, waits: false }, [photo, packed])!, made = await call.make([photo, packed], signal);
  expect(draw.mock.calls.at(-1)![0]).toMatchObject({ mask: cover, isOwn: true, isSettled: true });
  expect(made).toMatchObject({ value: { by: 'networks', isPassing: false, isSame: true }, isPassing: false });
  // Another question for the same photo and mask is not answered out of the store.
  expect(call.args).toEqual({ own: true, said: '', settled: true });
  expect(made.blocks.map((one) => one[4])).toEqual([128]);
  expect(call.sizes(made.value)).toEqual([WIDE * HIGH]);
});

it('gives no block where the networks stay out, says why, and lets nobody keep that', async () => {
  const call = edgeTool(host(1))({ own: false, said: '', settled: false, waits: false }, [photo, packed])!, made = await call.make([photo, packed], signal);
  expect(made).toMatchObject({ value: { by: 'mask', why: expect.stringContaining('another large model') as string, isPassing: true }, blocks: [], isPassing: true });
  expect(call.sizes(made.value)).toEqual([]);
});

it('waits for room only in a set, and the answer is the same one for both', async () => {
  const patience = { left: 30 }, tool = edgeTool(host(1), patience), one = tool({ own: false, said: '', settled: false, waits: false }, [photo, packed])!, ofSet = tool({ own: false, said: '', settled: false, waits: true }, [photo, packed])!;
  await one.make([photo, packed], signal);
  expect(patience.left).toBe(30);
  await ofSet.make([photo, packed], signal);
  expect(patience.left).toBeLessThanOrEqual(0);
  expect(ofSet.args).toEqual(one.args);
});

it('leaves a thing that came cut out with the edge it has', async () => {
  const clear: DeskPicture = { ...photo, data: photo.data.map((value, at) => (at % 4 === 3 ? cover[at >> 2]! : value)) };
  draw.mockClear();
  expect(await edgeTool(host())({ own: false, said: '', settled: false, waits: false }, [clear, packed])!.make([clear, packed], signal)).toEqual({ value: { by: 'mask', why: '', isPassing: false, isSame: false, still: [] }, blocks: [] });
  expect(draw).not.toHaveBeenCalled();
});

it('tells which doubt about the line of the mask holds for the new edge as well, unless the network that sees the whole thing drew the same one', async () => {
  const wide = 120, high = 100, size = wide * high, paper: DeskPicture = { width: wide, height: high, data: Uint8ClampedArray.from({ length: size * 4 }, (_, n) => { const x = (n >> 2) % wide, y = Math.floor((n >> 2) / wide); return n % 4 < 3 && x >= 40 && x < 72 && y >= 30 && y < 70 ? 40 : 255; }) };
  // At its right the mask takes eight pixels of the ground along.
  const mask: DeskPicture = { width: wide / 4, height: high, data: Uint8ClampedArray.from({ length: size }, (_, p) => (p % wide >= 40 && p % wide < 80 && Math.floor(p / wide) >= 30 && Math.floor(p / wide) < 70 ? 255 : 0)) };
  const strip = 'At one stretch the cut does not follow an edge in the photo: a strip of the ground or a shadow may have come along there.', still = async (end: number, isSame: boolean): Promise<unknown> => {
    const mends: EdgeHost = { ...host(), draw: ({ mask: given }) => Promise.resolve({ made: given.map((value, p) => (p % wide >= end ? 0 : value)), band: given.map(() => 1), isSame }) };
    return (await edgeTool(mends)({ own: false, said: `It is small. ${strip}`, settled: true, waits: false }, [paper, mask])!.make([paper, mask], signal)).value.still;
  };
  expect([await still(80, false), await still(72, false), await still(80, true)]).toEqual([[strip], [], []]);
});

it('is no call of it with another mask, or without the four answers it needs', () => {
  const tool = edgeTool(host()), how = { own: true, said: '', settled: false, waits: false };
  for (const [args, pictures] of [[how, [photo]], [how, [photo, photo]], [how, [photo, packed, packed]], [{ ...how, own: 1 }, [photo, packed]], [{ ...how, said: null }, [photo, packed]], [{ own: true, said: '', waits: false }, [photo, packed]], [{ own: true, said: '', settled: false }, [photo, packed]]] as const) expect(tool(args, pictures)).toBeNull();
});
