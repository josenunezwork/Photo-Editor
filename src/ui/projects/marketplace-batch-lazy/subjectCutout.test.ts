import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeSubjectCutout } from './subjectCutout';
import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';

const runtime = vi.hoisted(() => ({ initialize: vi.fn(), segmentSelectionSet: vi.fn(), dispose: vi.fn(), alpha: null as Uint8Array | null }));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {
  initialize = runtime.initialize; segmentSelectionSet = runtime.segmentSelectionSet; dispose = runtime.dispose;
} }));
vi.mock('@/lib/automation/spatial/localSegmentation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/spatial/localSegmentation')>(),
  readLocalSegmentationSelectionCandidateAlpha8: () => runtime.alpha,
}));
const source = { documentId: 'photo', width: 20, height: 20,
  rgba: Uint8Array.from({ length: 1600 }, (_, i) => i % 4 === 3 ? 255 : (Math.floor(i / 4) % 2) * 255) };
beforeEach(() => { vi.clearAllMocks(); runtime.alpha = null; runtime.initialize.mockResolvedValue(undefined); runtime.segmentSelectionSet.mockResolvedValue([]); });

describe('shared subject inference outcomes', () => {
  it('refines an admitted model mask but leaves plain-background fallback on its own path', async () => {
    const alpha = Uint8Array.from({ length: 400 }, (_, i) => i % 20 >= 6 && i % 20 < 14 && i >= 100 && i < 300 ? 255 : 0);
    runtime.alpha = alpha;
    runtime.segmentSelectionSet.mockResolvedValueOnce([{ candidate: {} }]);
    const selected = await computeSubjectCutout(source, new AbortController().signal);
    expect(selected?.method).toBe('portrait');
    expect(selected?.alpha).toEqual(refineSubjectCutout(source, alpha));
    expect(selected?.alpha.some(value => value > 0 && value < 255)).toBe(true);
    expect(alpha.every(value => value === 0 || value === 255)).toBe(true);
    runtime.alpha = null;
    const plain = { ...source, rgba: new Uint8Array(1600).fill(255) };
    for (let y = 5; y < 15; y++) for (let x = 6; x < 14; x++) plain.rgba.set([0, 0, 0, 255], (y * 20 + x) * 4);
    expect((await computeSubjectCutout(plain, new AbortController().signal))?.method).toBe('plain-background');
  });
  it('distinguishes successful empty inference from temporary model failure', async () => {
    await expect(computeSubjectCutout(source, new AbortController().signal)).resolves.toBeNull();
    expect(runtime.segmentSelectionSet).toHaveBeenCalledWith(expect.objectContaining({ kinds: ['subject'] }));
    expect(runtime.dispose).toHaveBeenCalledOnce();
    runtime.initialize.mockRejectedValueOnce(new Error('unavailable'));
    await expect(computeSubjectCutout(source, new AbortController().signal)).rejects.toThrow('subject-cutout-unavailable');
  });
  it('keeps a genuine inference failure retryable', async () => {
    runtime.segmentSelectionSet.mockRejectedValueOnce(new Error('device unavailable'));
    await expect(computeSubjectCutout(source, new AbortController().signal)).rejects.toThrow('subject-cutout-unavailable');
    await expect(computeSubjectCutout(source, new AbortController().signal)).resolves.toBeNull();
    expect(runtime.dispose).toHaveBeenCalledTimes(2);
  });
});
