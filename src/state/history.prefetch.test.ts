import { describe, expect, it, vi } from 'vitest';
import { createHistoryState, warmHistoryNearCursor, type Command, type CommandSpillController } from './history';

describe('large structural history hydration', () => {
  it('leaves disk-backed geometry cold while still prefetching ordinary raster history', () => {
    const controller = (prefetch?: boolean): CommandSpillController => ({ prefetch, canSpill: () => false, residentMemoryBytes: () => 0,
      needsHydration: () => true, beginSpill: async () => true, hydrate: vi.fn(async () => true) });
    const structural = controller(false);
    const ordinary = controller();
    const command = (spill: CommandSpillController): Command => ({ label: 'Pixels', do: () => {}, undo: () => {}, spill });
    warmHistoryNearCursor({ ...createHistoryState(), undoStack: [command(structural), command(ordinary)] });
    expect(structural.hydrate).not.toHaveBeenCalled();
    expect(ordinary.hydrate).toHaveBeenCalledTimes(1);
  });
});
