import { beforeEach, describe, expect, it, vi } from 'vitest';
const { memory, masks } = vi.hoisted(() => ({ memory: vi.fn(), masks: vi.fn() }));
vi.mock('./database', () => ({ AutomationMemoryDatabase: class { garbageCollect = memory; } }));
vi.mock('@/lib/automation/spatial/spatialMaskStore', () => ({ SpatialMaskStore: class { garbageCollect = masks; } }));
import { collectLocalAutomationStores } from './maintenance';

describe('local automation maintenance', () => {
  beforeEach(() => { memory.mockReset(); masks.mockReset(); });
  it('collects both stores in the existing maintenance pass', async () => {
    await collectLocalAutomationStores();
    expect(memory).toHaveBeenCalledOnce();
    expect(masks).toHaveBeenCalledOnce();
  });
  it.each(['memory', 'masks'])('isolates a %s failure from the other store and the Jobs pump', async (failing) => {
    (failing === 'memory' ? memory : masks).mockRejectedValue(new Error('injected failure'));
    await expect(collectLocalAutomationStores()).resolves.toBeUndefined();
    expect(memory).toHaveBeenCalledOnce();
    expect(masks).toHaveBeenCalledOnce();
  });
});
