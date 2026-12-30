import { describe, expect, it, vi } from 'vitest';

import { parseRequest, type DesktopSegmentRequest } from '@/lib/platform/host/desktopBridgeContract';
import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

import { samCutFinder } from './samCutFinder';

const part = { width: 4, height: 2, data: new Uint8ClampedArray(32).fill(9) }, plane = new Uint8Array(8).fill(255), on = () => new AbortController().signal;
type Models = NonNullable<PlatformHost['models']>;
const mac = (available: readonly string[], segment: (asked: DesktopSegmentRequest) => Promise<unknown>): PlatformHost =>
  ({ ...webPlatformHost, models: { status: async () => ({ ok: true, value: { available } }), segment } as unknown as Models });

describe('SAM as the cut tool asks it', () => {
  it('is not there in a browser, nor on a Mac without it, and then no photo is handed over', async () => {
    const segment = vi.fn(async () => null);
    expect(await samCutFinder(webPlatformHost)).toBeNull();
    expect(await samCutFinder(mac(['isnet'], segment))).toBeNull();
    expect(segment).not.toHaveBeenCalled();
  });

  it('asks by words or by a box inside the part, in the form the app takes', async () => {
    const asked: DesktopSegmentRequest[] = [], sam = await samCutFinder(mac(['sam31'], async (one) => {
      asked.push(one);
      return { ok: true, value: { width: 4, height: 2, alpha: plane, ...(one.text ? { named: [{ alpha: plane, score: 0.9 }] } : { masks: [{ alpha: plane, score: 0.8 }] }) } };
    }));
    expect(await sam?.byName(part, 'red mug', on())).toEqual({ outlines: [{ alpha: plane, score: 0.9 }], all: plane });
    expect(await sam?.inBox(part, { left: -3, top: 0.4, right: 9, bottom: 1.2 }, on())).toEqual({ outlines: [{ alpha: plane, score: 0.8 }] });
    expect(asked.map(({ box, text }) => ({ box, text }))).toEqual([{ text: 'red mug' }, { box: { x0: 0, y0: 0, x1: 4, y1: 2 } }]);
    for (const one of asked) expect(parseRequest('models.segment', one).ok).toBe(true);
  });

  it('says nothing where the app fails or answers in another size, and stops at once when it is stopped', async () => {
    const failing = await samCutFinder(mac(['sam31'], async () => { throw new Error('gone'); }));
    expect(await failing?.byName(part, 'red mug', on())).toBeNull();
    const other = await samCutFinder(mac(['sam31'], async () => ({ ok: true, value: { width: 2, height: 2, alpha: plane, named: [] } })));
    expect(await other?.byName(part, 'red mug', on())).toBeNull();
    await expect(other?.byName(part, 'red mug', AbortSignal.abort(new Error('stopped')))).rejects.toThrow('stopped');
  });
});
