import { afterEach, describe, expect, it, vi } from 'vitest';

const loads = vi.hoisted(() => vi.fn());
vi.mock('./wandSelectionMath', () => {
  loads();
  return { computeWandSelection: vi.fn(), fuzzySelect: vi.fn(), selectByColor: vi.fn(), computeReducedWandPreview: vi.fn() };
});
afterEach(() => { vi.resetModules(); vi.clearAllMocks(); });

describe('wand maths first use', () => {
  it('leaves calculation unloaded until requested and retains the synchronous implementation', async () => {
    const loader = await import('./wandSelectionMathLoader');
    expect(loader.wandSelectionMathIfLoaded()).toBeNull();
    expect(loads).not.toHaveBeenCalled();
    const module = await loader.loadWandSelectionMath();
    expect(loader.wandSelectionMathIfLoaded()).toBe(module);
    expect(await loader.loadWandSelectionMath()).toBe(module);
    expect(loads).toHaveBeenCalledOnce();
  });
});
