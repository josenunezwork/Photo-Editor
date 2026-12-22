import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { photoShowsPeople } from './subjectCutout';

const check = vi.hoisted(() => ({ run: vi.fn<() => Promise<'detected' | 'clear'>>() }));
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({ runPeopleCheckWorker: check.run }));

const photo = { width: 4, height: 4, data: new Uint8Array(64).fill(255) };
const ask = (signal = new AbortController().signal) => photoShowsPeople(photo, signal);

describe('whether a photo shows people', () => {
  beforeEach(() => { vi.stubGlobal('window', {}); vi.stubGlobal('Worker', class {}); });
  afterEach(() => { vi.unstubAllGlobals(); check.run.mockReset(); });

  it('answers as the people check does', async () => {
    check.run.mockResolvedValueOnce('detected');
    await expect(ask()).resolves.toBe(true);
    check.run.mockResolvedValueOnce('clear');
    await expect(ask()).resolves.toBe(false);
  });

  it('does not say nobody when the check cannot run', async () => {
    check.run.mockRejectedValueOnce(new Error('subject-cutout-unavailable'));
    await expect(ask()).resolves.toBeNull();
    vi.stubGlobal('Worker', undefined);
    await expect(ask()).resolves.toBeNull();
  });

  it('stops when the person cancels', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(ask(controller.signal)).rejects.toThrow();
  });
});
