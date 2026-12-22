/** What the fill worker does with a request: which fill runs, and that the native loops reach the texture fill only. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SelectionFillWorkerRequest, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

const native = { marker: 'native loops' };
const load = vi.fn<() => Promise<unknown>>();
const texture = vi.fn();
const smooth = vi.fn();
vi.mock('@/lib/fill/textureFillWasm', () => ({ loadTextureFillWasm: load }));
vi.mock('@/lib/fill/textureFill', () => ({ fillTexture: texture }));
vi.mock('@/lib/fill/smoothFill', () => ({ fillSmooth: smooth }));

const scope: { onmessage: ((event: { data: SelectionFillWorkerRequest }) => Promise<void>) | null; postMessage: ReturnType<typeof vi.fn> } =
  { onmessage: null, postMessage: vi.fn() };
const ask = async (kind: 'texture' | 'smooth'): Promise<SelectionFillWorkerResponse[]> => {
  await scope.onmessage!({ data: { kind, width: 1, height: 1, pixels: new ArrayBuffer(4), state: new ArrayBuffer(1) } as SelectionFillWorkerRequest });
  return scope.postMessage.mock.calls.map(([message]) => message as SelectionFillWorkerResponse);
};

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('self', scope);
  scope.postMessage.mockClear();
  load.mockReset().mockResolvedValue(native);
  texture.mockReset().mockReturnValue(new Uint8ClampedArray(4));
  smooth.mockReset().mockReturnValue(new Uint8ClampedArray(4));
  await import('./selectionFill.worker');
});
afterEach(() => vi.unstubAllGlobals());

describe('selection fill worker', () => {
  it('gives the native loops to Content-Aware Fill', async () => {
    expect((await ask('texture')).map((message) => message.kind)).toEqual(['done']);
    expect(texture.mock.calls[0]![2]).toMatchObject({ seed: 1, native });
    expect(smooth).not.toHaveBeenCalled();
  });

  it('fills without them when they cannot load', async () => {
    load.mockResolvedValue(null);
    expect((await ask('texture')).map((message) => message.kind)).toEqual(['done']);
    expect(texture.mock.calls[0]![2]).toMatchObject({ native: null });
  });

  it('does not load them for Smooth Fill', async () => {
    expect((await ask('smooth')).map((message) => message.kind)).toEqual(['done']);
    expect(load).not.toHaveBeenCalled();
    expect(texture).not.toHaveBeenCalled();
  });

  it('answers with a failure, not silence, when the fill throws', async () => {
    texture.mockImplementation(() => { throw new Error('out of memory'); });
    expect((await ask('texture')).map((message) => message.kind)).toEqual(['failed']);
  });
});
