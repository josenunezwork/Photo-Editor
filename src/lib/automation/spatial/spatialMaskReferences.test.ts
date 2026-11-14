import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpatialMaskReferences } from './spatialMaskReferences';

function lockManager(): LockManager {
  const held = new Map<string, { shared: number; exclusive: boolean }>();
  return {
    request: async (name: string, options: LockOptions, callback: (lock: Lock | null) => Promise<unknown>) => {
      const current = held.get(name) ?? { shared: 0, exclusive: false };
      if (current.exclusive || (options.mode !== 'shared' && current.shared > 0)) return callback(null);
      if (options.mode === 'shared') current.shared += 1;
      else current.exclusive = true;
      held.set(name, current);
      try { return await callback({ name, mode: options.mode ?? 'exclusive' }); }
      finally {
        if (options.mode === 'shared') current.shared -= 1;
        else current.exclusive = false;
      }
    },
  } as LockManager;
}

describe('spatial mask cross-tab references', () => {
  beforeEach(() => vi.stubGlobal('navigator', { locks: lockManager() }));
  afterEach(() => vi.unstubAllGlobals());
  it('protects shared references across independent in-memory registries and releases them for collection', async () => {
    const name = `cross-tab-${Math.random()}`;
    const first = new SpatialMaskReferences({}, name);
    const otherTab = new SpatialMaskReferences({}, name);
    const hash = 'a'.repeat(64);
    await first.retain(hash);
    expect(otherTab.has(hash)).toBe(false);
    expect(await otherTab.withUnreferenced([hash], async (available) => available.has(hash))).toBe(false);
    await first.release(hash);
    expect(await otherTab.withUnreferenced([hash], async (available) => available.has(hash))).toBe(true);
  });

  it('keeps another reader protected when one workspace releases the same mask', async () => {
    const name = `shared-readers-${Math.random()}`;
    const factory = {};
    const first = new SpatialMaskReferences(factory, name);
    const second = new SpatialMaskReferences(factory, name);
    const collector = new SpatialMaskReferences(factory, name);
    const hash = 'b'.repeat(64);
    await Promise.all([first.retain(hash), second.retain(hash)]);
    await first.release(hash);
    expect(await collector.withUnreferenced([hash], async (available) => available.size)).toBe(0);
    await second.release(hash);
    expect(await collector.withUnreferenced([hash], async (available) => available.size)).toBe(1);
  });
});
