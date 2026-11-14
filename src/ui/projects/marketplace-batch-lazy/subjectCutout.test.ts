import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeSubjectCutout } from './subjectCutout';

const runtime = vi.hoisted(() => ({ initialize: vi.fn(), segmentSelectionSet: vi.fn(), dispose: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {
  initialize = runtime.initialize; segmentSelectionSet = runtime.segmentSelectionSet; dispose = runtime.dispose;
} }));
const source = { documentId: 'photo', width: 20, height: 20,
  rgba: Uint8Array.from({ length: 1600 }, (_, i) => i % 4 === 3 ? 255 : (Math.floor(i / 4) % 2) * 255) };
beforeEach(() => { vi.clearAllMocks(); runtime.initialize.mockResolvedValue(undefined); runtime.segmentSelectionSet.mockResolvedValue([]); });

describe('shared subject inference outcomes', () => {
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
