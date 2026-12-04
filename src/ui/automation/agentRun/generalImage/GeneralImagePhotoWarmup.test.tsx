// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GeneralImagePhotoWarmup } from './GeneralImagePhotoWarmup';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const client = vi.hoisted(() => ({ status: vi.fn(), prewarmPhoto: vi.fn() }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => client }));
let sequence = 0;
const asset = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([30, 40, 50, 255]))!, id: 'source', role: 'source' as const, name: 'Photo' };
function fixture(keep = true, sharePreviews = true) {
  const pairingAddress = `pair-${sequence++}`;
  if (keep) generalImageSessionSetup.set({ pairingAddress, sharePreviews, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  const capture = vi.fn(async () => ({ asset, sourceKey: 'photo-a', binding: { documentId: 'doc', revision: 0, generation: 1 } }));
  return { pairingAddress, enabled: true, capture };
}
const settle = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(150); }); };
const changePhoto = () => act(() => useEditorStore.setState({ document: createBlankDocument(2, 2, 'Next') }));
beforeEach(() => {
  vi.useFakeTimers();
  client.status.mockReset().mockResolvedValue({ runtime: 'ready' });
  client.prewarmPhoto.mockReset().mockResolvedValue({ ready: true });
  useEditorStore.setState({ document: createBlankDocument(1, 1, 'Photo') });
});
afterEach(() => { cleanup(); generalImageSessionSetup.clear(); useEditorStore.setState({ document: null }); vi.useRealTimers(); });

describe('local photo preparation after a kept choice', () => {
  it('does not capture or warm a new photo while preview sharing is off', async () => {
    const props = fixture(true, false);
    render(<GeneralImagePhotoWarmup {...props} />);
    await settle();
    changePhoto();
    await settle();
    expect(props.capture).not.toHaveBeenCalled();
    expect(client.prewarmPhoto).not.toHaveBeenCalled();
  });
  it('warms the exact captured source after debounce when preview sharing is on', async () => {
    const props = fixture(); render(<GeneralImagePhotoWarmup {...props} />);
    expect(props.capture).not.toHaveBeenCalled(); expect(client.status).not.toHaveBeenCalled();
    await settle();
    expect(client.prewarmPhoto).toHaveBeenCalledExactlyOnceWith(asset, expect.any(AbortSignal));
  });
  it('discards a capture whose preview sharing was revoked without changing the connection', async () => {
    const props = fixture();
    const setup = generalImageSessionSetup.get()!;
    let finishCapture!: (capture: Awaited<ReturnType<typeof props.capture>>) => void;
    props.capture.mockReturnValueOnce(new Promise(resolve => { finishCapture = resolve; }));
    render(<GeneralImagePhotoWarmup {...props} />);
    await settle();
    expect(props.capture).toHaveBeenCalledOnce();
    await act(async () => {
      generalImageSessionSetup.set({ ...setup, sharePreviews: false });
      finishCapture({ asset, sourceKey: 'late', binding: { documentId: 'doc', revision: 0, generation: 1 } });
    });
    expect(client.prewarmPhoto).not.toHaveBeenCalled();
  });
  it('does not capture or send for an offered connection, disabled task surface, or absent photo', async () => {
    const props = fixture(false); const view = render(<GeneralImagePhotoWarmup {...props} />); await settle();
    expect(props.capture).not.toHaveBeenCalled(); expect(client.status).not.toHaveBeenCalled();
    act(() => generalImageSessionSetup.set({ pairingAddress: props.pairingAddress, sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
    view.rerender(<GeneralImagePhotoWarmup {...props} enabled={false} />); await settle();
    expect(props.capture).not.toHaveBeenCalled();
    act(() => useEditorStore.setState({ document: null }));
    view.rerender(<GeneralImagePhotoWarmup {...props} />); await settle();
    expect(client.prewarmPhoto).not.toHaveBeenCalled();
  });
  it('cancels pending debounce and an in-flight photo when the source changes', async () => {
    const props = fixture(); render(<GeneralImagePhotoWarmup {...props} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); }); changePhoto();
    await act(async () => { await vi.advanceTimersByTimeAsync(100); }); expect(props.capture).not.toHaveBeenCalled();
    await settle(); const firstSignal = client.prewarmPhoto.mock.calls[0]![1] as AbortSignal;
    props.capture.mockResolvedValueOnce({ asset, sourceKey: 'photo-b', binding: { documentId: 'doc', revision: 1, generation: 1 } });
    changePhoto(); expect(firstSignal.aborted).toBe(true); await settle();
    expect(client.prewarmPhoto).toHaveBeenCalledTimes(2);
  });
  it('ignores a late capture after cancellation, and cancels before a task starts', async () => {
    const props = fixture(); let resolve!: (value: Awaited<ReturnType<typeof props.capture>>) => void;
    props.capture.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const view = render(<GeneralImagePhotoWarmup {...props} />); await settle();
    view.rerender(<GeneralImagePhotoWarmup {...props} enabled={false} />);
    await act(async () => { resolve({ asset, sourceKey: 'late', binding: { documentId: 'doc', revision: 0, generation: 1 } }); });
    expect(client.prewarmPhoto).not.toHaveBeenCalled();
    view.rerender(<GeneralImagePhotoWarmup {...props} />); await settle();
    const signal = client.prewarmPhoto.mock.calls[0]![1] as AbortSignal;
    view.rerender(<GeneralImagePhotoWarmup {...props} enabled={false} />); expect(signal.aborted).toBe(true);
  });
  it('attempts each source only once across rerenders and remounts', async () => {
    const props = fixture(); const view = render(<GeneralImagePhotoWarmup {...props} />); await settle();
    changePhoto(); await settle(); view.unmount(); render(<GeneralImagePhotoWarmup {...props} />); await settle();
    expect(client.prewarmPhoto).toHaveBeenCalledTimes(1);
  });
  it('forgets a disconnected pairing even while the warmup component is unmounted', async () => {
    const props = fixture();
    const setup = generalImageSessionSetup.get()!;
    const view = render(<GeneralImagePhotoWarmup {...props} />);
    await settle();
    view.unmount();
    generalImageSessionSetup.clear();
    generalImageSessionSetup.set(setup);
    render(<GeneralImagePhotoWarmup {...props} />);
    await settle();
    expect(client.prewarmPhoto).toHaveBeenCalledTimes(2);
  });
  it('does not send a capture without a checked source identity', async () => {
    const props = fixture(); props.capture.mockResolvedValue({ asset, sourceKey: '', binding: { documentId: 'doc', revision: 0, generation: 1 } });
    render(<GeneralImagePhotoWarmup {...props} />); await settle(); expect(client.prewarmPhoto).not.toHaveBeenCalled();
  });
  it('keeps unreachable and unready engines quiet on later photo changes', async () => {
    for (const failure of ['offline', 'unready']) {
      const props = fixture();
      if (failure === 'offline') client.status.mockRejectedValueOnce(Error('offline'));
      else client.status.mockResolvedValueOnce({ runtime: 'unavailable' });
      const view = render(<GeneralImagePhotoWarmup {...props} />); await settle(); changePhoto(); await settle(); view.unmount();
    }
    expect(client.status).toHaveBeenCalledTimes(2); expect(client.prewarmPhoto).not.toHaveBeenCalled();
  });
  it('swallows preparation errors without retrying and stops on disconnect', async () => {
    const props = fixture(); client.prewarmPhoto.mockRejectedValueOnce(Error('offline'));
    render(<GeneralImagePhotoWarmup {...props} />); await settle(); changePhoto(); await settle();
    expect(client.prewarmPhoto).toHaveBeenCalledTimes(1);
    const signal = client.prewarmPhoto.mock.calls[0]![1] as AbortSignal;
    act(() => generalImageSessionSetup.clear()); expect(signal.aborted).toBe(true); await settle();
    expect(client.prewarmPhoto).toHaveBeenCalledTimes(1);
  });
  it('uses the paired controller without probing another connection', async () => {
    const props = fixture(); const controller = { prewarmPhoto: vi.fn().mockResolvedValue(true) };
    render(<GeneralImagePhotoWarmup {...props} controller={controller} />); await settle();
    expect(controller.prewarmPhoto).toHaveBeenCalledExactlyOnceWith(asset, expect.any(AbortSignal)); expect(client.status).not.toHaveBeenCalled();
  });
  it('distinguishes a new source binding even if its canvas port reuses a local key', async () => {
    const props = fixture(); render(<GeneralImagePhotoWarmup {...props} />); await settle();
    props.capture.mockResolvedValue({ asset, sourceKey: 'photo-a', binding: { documentId: 'another-doc', revision: 0, generation: 1 } });
    changePhoto(); await settle(); expect(client.prewarmPhoto).toHaveBeenCalledTimes(2);
  });
  it('does not capture after a cancelled status check resolves', async () => {
    const props = fixture(); let resolve!: (value: { runtime: string }) => void;
    client.status.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const view = render(<GeneralImagePhotoWarmup {...props} />); await settle();
    view.rerender(<GeneralImagePhotoWarmup {...props} enabled={false} />);
    await act(async () => { resolve({ runtime: 'ready' }); });
    expect(props.capture).not.toHaveBeenCalled(); expect(client.prewarmPhoto).not.toHaveBeenCalled();
  });
  it('treats a refused controller warmup as unavailable until a new explicit connection', async () => {
    const props = fixture(); const controller = { prewarmPhoto: vi.fn().mockResolvedValue(false) };
    const view = render(<GeneralImagePhotoWarmup {...props} controller={controller} />); await settle();
    props.capture.mockResolvedValue({ asset, sourceKey: 'photo-b', binding: { documentId: 'doc', revision: 1, generation: 1 } });
    changePhoto(); await settle(); expect(controller.prewarmPhoto).toHaveBeenCalledTimes(1);
    const reconnected = { prewarmPhoto: vi.fn().mockResolvedValue(true) };
    view.rerender(<GeneralImagePhotoWarmup {...props} controller={reconnected} />); await settle();
    expect(reconnected.prewarmPhoto).toHaveBeenCalledTimes(1);
  });
  it('cancels a warmup on replacement even when the document object is retained', async () => {
    const props = fixture(); render(<GeneralImagePhotoWarmup {...props} />); await settle();
    const signal = client.prewarmPhoto.mock.calls[0]![1] as AbortSignal;
    act(() => useEditorStore.setState(state => ({ documentReplacementEpoch: state.documentReplacementEpoch + 1 })));
    expect(signal.aborted).toBe(true);
  });

  it('does not contact the worker when cancelled while its client loads', async () => {
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    vi.doMock('@/lib/automation/generalImage/client', async () => {
      await loading;
      return { createGeneralImageWorkerClient: () => client };
    });
    try {
      const props = fixture();
      const view = render(<GeneralImagePhotoWarmup {...props} />);
      await settle();
      view.rerender(<GeneralImagePhotoWarmup {...props} enabled={false} />);
      await act(async () => { release(); await loading; });
      expect(client.status).not.toHaveBeenCalled();
      expect(props.capture).not.toHaveBeenCalled();
      expect(client.prewarmPhoto).not.toHaveBeenCalled();
    } finally {
      vi.doMock('@/lib/automation/generalImage/client', () => ({ createGeneralImageWorkerClient: () => client }));
    }
  });

});
