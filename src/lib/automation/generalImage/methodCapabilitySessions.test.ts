import { describe, expect, it, vi } from 'vitest';
import { CAPABILITY_HARD_CEILINGS } from './capability/capabilityProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from './capability/capabilityProof';
import {
  CAPABILITY_SET_EDGE,
  MAX_CAPABILITY_SET_TILES,
  openMethodCapabilitySessions,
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
});
