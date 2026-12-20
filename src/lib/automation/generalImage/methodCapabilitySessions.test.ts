import { describe, expect, it, vi } from 'vitest';
import { CAPABILITY_HARD_CEILINGS } from './capability/capabilityProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from './capability/capabilityProof';
import {
  buildCapabilitySetRasters,
  CAPABILITY_SET_EDGE,
  CAPABILITY_SET_READ_CONCURRENCY,
  downsampleCapabilitySetTile,
  MAX_CAPABILITY_SET_TILES,
  openMethodCapabilitySessions,
  packCapabilitySetRasters,
} from './methodCapabilitySessions';
import { buildMethodCapabilityBinding } from './methodRecipeProtocol';

describe('capability set tiles', () => {
  // The session helper keeps its own copy of the input ceiling so the compiler stays lazy;
  // this pins the copy to the real ceiling.
  it('derives the tile cap from the capability hard input ceiling', () => {
    expect(MAX_CAPABILITY_SET_TILES).toBe(
      Math.floor(CAPABILITY_HARD_CEILINGS.maxInputPixels / (CAPABILITY_SET_EDGE * CAPABILITY_SET_EDGE)),
    );
  });

  it('skips disabled capability bindings without opening sandboxes or reducing sets', async () => {
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };
    const enabledCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-active-verdict',
      name: 'Active check',
      sentence: 'Runs on every photo.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }',
      proofDigest: '1'.repeat(64),
    });
    const disabledCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-disabled-mask',
      name: 'Disabled margin clean',
      sentence: 'Should not open a sandbox when disabled.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-and-set-summary',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'corners', maxChangedFraction: 0.1 },
      limits,
      source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }',
      setReducerSource: 'function reduceSet(set, std) { return std.u8(4); }',
      proofDigest: '2'.repeat(64),
      enabled: false,
    });

    const reduceSet = vi.fn(async () => ({ summary: new Uint8Array(4), elapsedMs: 1, usedBytes: 4, fuelRemaining: 100 }));
    const close = vi.fn(async () => {});
    const openSandbox = vi.fn(async (_def: { readonly capabilityId: string }) => ({
      reduceSet,
      executePhoto: vi.fn(),
      close,
    }));

    const opened = await openMethodCapabilitySessions([enabledCap, disabledCap], {
      openSandbox,
      setRasters: { count: 1, width: 2, height: 2, rgba: new Uint8Array(16) },
    });
    expect(openSandbox).toHaveBeenCalledTimes(1);
    expect(openSandbox.mock.calls[0]?.[0]?.capabilityId).toBe('cap-active-verdict');
    expect(reduceSet).not.toHaveBeenCalled();
    expect([...opened.sessions.keys()]).toEqual(['cap-active-verdict']);

    await opened.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('reads set tiles 3 at a time and matches the serial packed buffer byte-for-byte', async () => {
    expect(CAPABILITY_SET_READ_CONCURRENCY).toBe(3);

    const makeRaster = (seed: number, width: number, height: number) => {
      const rgba = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        const p = i * 4;
        rgba[p] = (seed * 37 + i * 11) & 0xff;
        rgba[p + 1] = (seed * 53 + i * 7) & 0xff;
        rgba[p + 2] = (seed * 71 + i * 13) & 0xff;
        rgba[p + 3] = 255;
      }
      return { width, height, rgba };
    };

    type FakeItem =
      | { readonly id: number; readonly kind: 'raster'; readonly width: number; readonly height: number; readonly ticks: number }
      | { readonly id: number; readonly kind: 'null'; readonly ticks: number }
      | { readonly id: number; readonly kind: 'throw'; readonly ticks: number };

    const items: readonly FakeItem[] = [
      { id: 0, kind: 'raster', width: 4, height: 4, ticks: 10 },
      { id: 1, kind: 'raster', width: 6, height: 4, ticks: 9 },
      { id: 2, kind: 'raster', width: 3, height: 5, ticks: 2 },
      { id: 3, kind: 'null', ticks: 1 },
      { id: 4, kind: 'raster', width: 5, height: 5, ticks: 6 },
      { id: 5, kind: 'throw', ticks: 1 },
      { id: 6, kind: 'raster', width: 8, height: 3, ticks: 4 },
      { id: 7, kind: 'raster', width: 2, height: 7, ticks: 1 },
      { id: 8, kind: 'raster', width: 4, height: 6, ticks: 3 },
    ];

    const serialTiles: Uint8Array[] = [];
    for (const item of items) {
      if (item.kind === 'raster') {
        const raster = makeRaster(item.id, item.width, item.height);
        serialTiles.push(downsampleCapabilitySetTile(raster.width, raster.height, raster.rgba));
      }
    }
    const expected = packCapabilitySetRasters(serialTiles);
    expect(expected).not.toBeNull();

    let inFlight = 0;
    let maxInFlight = 0;
    const completedOrder: number[] = [];

    const actual = await buildCapabilitySetRasters(items, async item => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        for (let t = 0; t < item.ticks; t++) {
          await Promise.resolve();
        }
        completedOrder.push(item.id);
        if (item.kind === 'null') return null;
        if (item.kind === 'throw') throw new Error(`unreadable-${item.id}`);
        return makeRaster(item.id, item.width, item.height);
      } finally {
        inFlight -= 1;
      }
    });

    expect(maxInFlight).toBe(3);
    // Confirm reads actually completed out of input order so slot ordering is exercised.
    expect(completedOrder.indexOf(2)).toBeLessThan(completedOrder.indexOf(0));
    expect(actual).not.toBeNull();
    expect(actual!.count).toBe(expected!.count);
    expect(actual!.width).toBe(expected!.width);
    expect(actual!.height).toBe(expected!.height);
    expect(actual!.rgba).toEqual(expected!.rgba);
  });

  it('handles empty sets, sets smaller than concurrency, and all-unreadable sets', async () => {
    const neverCalled = vi.fn(async () => null);
    expect(await buildCapabilitySetRasters([], neverCalled)).toBeNull();
    expect(neverCalled).not.toHaveBeenCalled();

    let inFlight = 0;
    let maxInFlight = 0;
    const twoItems = [1, 2];
    const result = await buildCapabilitySetRasters(twoItems, async id => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await Promise.resolve();
        return { width: 2, height: 2, rgba: new Uint8Array(16).fill(id * 40) };
      } finally {
        inFlight -= 1;
      }
    });
    expect(maxInFlight).toBe(2);
    expect(result?.count).toBe(2);

    const allSkipped = await buildCapabilitySetRasters([1, 2, 3, 4], async id => {
      await Promise.resolve();
      if (id % 2 === 0) throw new Error('missing');
      return null;
    });
    expect(allSkipped).toBeNull();
  });

  it('stops starting new reads and rejects when assertActive throws before or mid-batch', async () => {
    const preAbortedRead = vi.fn(async () => ({ width: 2, height: 2, rgba: new Uint8Array(16) }));
    await expect(
      buildCapabilitySetRasters([1, 2, 3, 4], preAbortedRead, () => {
        throw new Error('run-aborted-early');
      }),
    ).rejects.toThrow('run-aborted-early');
    expect(preAbortedRead).not.toHaveBeenCalled();

    const started: number[] = [];
    const resolvers: Array<() => void> = [];
    let aborted = false;

    const pending = buildCapabilitySetRasters(
      [0, 1, 2, 3, 4, 5, 6],
      async id => {
        started.push(id);
        await new Promise<void>(resolve => {
          resolvers.push(resolve);
        });
        return { width: 2, height: 2, rgba: new Uint8Array(16).fill(id) };
      },
      () => {
        if (aborted) throw new Error('run-aborted-mid-batch');
      },
    );

    expect(started).toEqual([0, 1, 2]);
    aborted = true;
    resolvers[0]!();
    await expect(pending).rejects.toThrow('run-aborted-mid-batch');
    // Settling the remaining in-flight reads must not start any additional items.
    resolvers[1]!();
    resolvers[2]!();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
  });

  it('starts no read after one failed activity check, even if later checks would pass', async () => {
    const started: number[] = [];
    let checks = 0;
    const read = async (id: number) => {
      started.push(id);
      await Promise.resolve();
      return { width: 2, height: 2, rgba: new Uint8Array(16).fill(id) };
    };
    // Check 1 is the pre-start check; checks 2 to 4 claim the first three items; check 5 fails once.
    await expect(buildCapabilitySetRasters([0, 1, 2, 3, 4, 5, 6, 7], read, () => {
      checks += 1;
      if (checks === 5) throw new Error('run-aborted-once');
    })).rejects.toThrow('run-aborted-once');
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
  });

  it('skips a failed read like the serial path and keeps the other tiles in order', async () => {
    const read = async (id: number) => {
      if (id === 1) throw new Error('unreadable');
      return { width: 2, height: 2, rgba: new Uint8Array(16).fill(id + 10) };
    };
    const result = await buildCapabilitySetRasters([0, 1, 2, 3], read);
    const serial = packCapabilitySetRasters([0, 2, 3].map(id => downsampleCapabilitySetTile(2, 2, new Uint8Array(16).fill(id + 10))));
    expect(result).toEqual(serial);
  });
});
