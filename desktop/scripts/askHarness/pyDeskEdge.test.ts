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
  const call = edgeTool(host())({ own: true, settled: true, waits: false }, [photo, packed])!, made = await call.make([photo, packed], signal);
  expect(draw.mock.calls.at(-1)![0]).toMatchObject({ mask: cover, isOwn: true, isSettled: true });
  expect(made).toMatchObject({ value: { by: 'networks', isPassing: false, isSame: true }, isPassing: false });
  // Another question for the same photo and mask is not answered out of the store.
  expect(call.args).toEqual({ own: true, settled: true });
  expect(made.blocks.map((one) => one[4])).toEqual([128]);
  expect(call.sizes(made.value)).toEqual([WIDE * HIGH]);
});

it('gives no block where the networks stay out, says why, and lets nobody keep that', async () => {
  const call = edgeTool(host(1))({ own: false, settled: false, waits: false }, [photo, packed])!, made = await call.make([photo, packed], signal);
  expect(made).toMatchObject({ value: { by: 'mask', why: expect.stringContaining('another large model') as string, isPassing: true }, blocks: [], isPassing: true });
  expect(call.sizes(made.value)).toEqual([]);
});

it('waits for room only in a set, and the answer is the same one for both', async () => {
  const patience = { left: 30 }, tool = edgeTool(host(1), patience), one = tool({ own: false, settled: false, waits: false }, [photo, packed])!, ofSet = tool({ own: false, settled: false, waits: true }, [photo, packed])!;
  await one.make([photo, packed], signal);
  expect(patience.left).toBe(30);
  await ofSet.make([photo, packed], signal);
  expect(patience.left).toBeLessThanOrEqual(0);
  expect(ofSet.args).toEqual(one.args);
});

it('leaves a thing that came cut out with the edge it has', async () => {
  const clear: DeskPicture = { ...photo, data: photo.data.map((value, at) => (at % 4 === 3 ? cover[at >> 2]! : value)) };
  draw.mockClear();
  expect(await edgeTool(host())({ own: false, settled: false, waits: false }, [clear, packed])!.make([clear, packed], signal)).toEqual({ value: { by: 'mask', why: '', isPassing: false, isSame: false }, blocks: [] });
  expect(draw).not.toHaveBeenCalled();
});

it('is no call of it with another mask, or without the three answers it needs', () => {
  const tool = edgeTool(host()), how = { own: true, settled: false, waits: false };
  for (const [args, pictures] of [[how, [photo]], [how, [photo, photo]], [how, [photo, packed, packed]], [{ ...how, own: 1 }, [photo, packed]], [{ own: true, waits: false }, [photo, packed]], [{ own: true, settled: false }, [photo, packed]]] as const) expect(tool(args, pictures)).toBeNull();
});
