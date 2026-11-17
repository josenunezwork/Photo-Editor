// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCandidateImageUrl, useCandidatePreviewUrl } from './useCandidateImageUrl';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

const encoding = vi.hoisted(() => ({ finish: null as null | ((bytes: Uint8Array) => void) }));
vi.mock('@/lib/automation/generalImage/pixels', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/pixels')>(),
  encodeGeneralImagePng: vi.fn(() => new Promise<Uint8Array>(resolve => { encoding.finish = resolve; })),
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); encoding.finish = null; });
describe('asynchronous result images', () => {
  it('never allocates a URL for a full-size encode whose consumer has gone away', async () => {
    const create = vi.fn(() => 'blob:late'), revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const pixels = encodeGeneralImagePixels(512, 512, new Uint8Array(512 * 512 * 4))!;
    const hook = renderHook(() => useCandidateImageUrl(pixels));
    expect(hook.result.current).toBeNull(); hook.unmount();
    await act(async () => encoding.finish?.(new Uint8Array([1])));
    expect(create).not.toHaveBeenCalled(); expect(revoke).not.toHaveBeenCalled();
  });
  it('draws a bounded first look without starting the full-size PNG encoder', async () => {
    const pixels = encodeGeneralImagePixels(1024, 2, new Uint8Array(8192))!;
    const hook = renderHook(() => useCandidatePreviewUrl(pixels));
    await act(async () => {});
    expect(hook.result.current).toMatch(/^data:image\/png;base64,/);
    expect(encoding.finish).toBeNull();
  });
});
