import { expect, it } from 'vitest';

import { boxesOverWire } from '../../scripts/deskHost/boxWords';
import { deskHostDoor, type FromHost } from '../../scripts/deskHost/hostWire';
import type { BoxAnswer } from './codeBox/host';
import { deskBoxKeeper } from './deskWords';

const frame = (...bytes: readonly number[]): Uint8Array => new Uint8Array(bytes), good = (...bytes: readonly number[]): BoxAnswer => ({ frame: frame(...bytes), failed: null });

/** Both sides, with copies going between them as over the real channel. */
function wired(starts: () => Promise<BoxAnswer>, most = 2) {
  const did: string[] = [];
  let opened = 0;
  const keeper = deskBoxKeeper(() => { const nth = opened += 1; return { start: (one) => { did.push(`start ${String(nth)}: ${one.join()}`); return starts(); }, step: (one) => { did.push(`step ${String(nth)}: ${one.join()}`); return Promise.resolve(good(9)); }, end: () => { did.push(`end ${String(nth)}`); } }; }, most);
  const door = deskHostDoor((message) => { const one = structuredClone(message); if (one.is === 'boxed') host.boxed(one); }, { ask: () => Promise.reject(new Error('No.')), boxes: keeper, onRow: () => undefined });
  const host = boxesOverWire((message: FromHost) => { door.hear(structuredClone(message)); });
  return { did, door, host };
}

it('carries each frame to the box it is for and its answer back, and closes the boxes of a host that is gone', async () => {
  const { did, door, host } = wired(() => Promise.resolve(good(1))), one = await host.open(), other = await host.open();
  expect(await Promise.all([one.port.start(frame(1)), other.port.start(frame(2))])).toEqual([good(1), good(1)]);
  expect(await one.port.step(frame(3))).toEqual(good(9));
  one.close();
  const third = await host.open();
  expect(await third.port.start(frame(4))).toEqual(good(1));
  door.lost();
  expect(did).toEqual(['start 1: 1', 'start 2: 2', 'step 1: 3', 'end 1', 'start 3: 4', 'end 2', 'end 3']);
});

it('opens no more than there is room for, tries once more where a page did not open, and a stop answers at once', async () => {
  let tries = 0;
  const { did, host } = wired(() => { tries += 1; return tries === 1 ? Promise.resolve({ frame: null, failed: 'unavailable' as const }) : new Promise(() => undefined); }, 1), one = await host.open(), other = await host.open(), works = one.port.start(frame(1));
  expect(await other.port.start(frame(2))).toMatchObject({ failed: 'unavailable' });
  one.port.end();
  expect([await works, did.at(-1)]).toEqual([{ frame: null, failed: 'cancelled' }, 'end 1']);
});
