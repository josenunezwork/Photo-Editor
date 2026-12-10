// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { AskBeforePreview, coverAskPhotoForRequest, playAskDiscardWipe } from './AskBeforePreview';
import type { AskBeforeImage, AskPhotoPorts } from './askPresentationTypes';

let workspace: HTMLDivElement;

function picture(current: () => boolean = () => true): AskBeforeImage {
  return { image: { close: vi.fn() } as unknown as ImageBitmap, width: 9, height: 5, placement: { left: 0, top: 0, width: 9, height: 5 }, isCurrent: current };
}

type Props = Partial<Parameters<typeof AskBeforePreview>[0]>;
function preview(capture: AskPhotoPorts['captureBefore'], props: Props = {}) {
  return <AskBeforePreview capture={capture} quiet engaged draftKey={null} holding={false} onAvailable={() => undefined} {...props} />;
}

const layer = () => workspace.querySelector<HTMLElement>('[data-ask-before-layer]');
const settle = async (ms = 300) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  // The wipes need the Web Animations API; jsdom has none. These animations never finish on their own.
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true,
    value: vi.fn(() => ({ onfinish: null, cancel: vi.fn() })) });
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => {
  cleanup(); workspace.remove(); vi.restoreAllMocks(); vi.useRealTimers();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  act(() => useEditorStore.setState({ document: null }));
});

describe('the send-time cover', () => {
  it('reads no picture until the person reaches for Ask, then reads one', async () => {
    const capture = vi.fn(async () => picture());
    const view = render(preview(capture, { engaged: false }));
    await settle(1000);
    expect(capture).not.toHaveBeenCalled();
    view.rerender(preview(capture, { engaged: true }));
    await settle();
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('covers only the photo pixels as a request is sent, then wipes when its draft lands', async () => {
    const capture = vi.fn(async () => picture());
    const view = render(preview(capture));
    await settle();
    act(() => coverAskPhotoForRequest());
    expect(layer()?.dataset.askBeforeLayer).toBe('cover');
    // Under the overlay canvas (z-5): a marked area, a selection and Ask's working shimmer stay visible.
    expect(layer()!.className).toContain('z-[4]');
    view.rerender(preview(capture, { quiet: false }));
    view.rerender(preview(capture, { quiet: false, draftKey: 'b:1' }));
    expect(layer()?.dataset.askBeforeLayer).toBe('wipe');
  });

  it('reads a stale picture again at send', async () => {
    let current = true;
    const capture = vi.fn(async () => picture(() => current));
    render(preview(capture));
    await settle();
    expect(capture).toHaveBeenCalledTimes(1);
    current = false;
    act(() => coverAskPhotoForRequest());
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('leaves when the request never starts working, and when it finishes without a draft', async () => {
    const capture = vi.fn(async () => picture());
    const view = render(preview(capture));
    await settle();
    act(() => coverAskPhotoForRequest());
    await settle(1400);
    expect(layer()?.dataset.askBeforeLayer).toBe('cover');
    await settle(200);
    expect(layer()?.dataset.askBeforeLayer).toBe('fade');

    view.rerender(preview(capture, { quiet: true, draftKey: null }));
    act(() => coverAskPhotoForRequest());
    expect(layer()?.dataset.askBeforeLayer).toBe('cover');
    view.rerender(preview(capture, { quiet: false }));
    await settle(3000);
    expect(layer()?.dataset.askBeforeLayer).toBe('cover');
    view.rerender(preview(capture, { quiet: true }));
    expect(layer()?.dataset.askBeforeLayer).toBe('fade');
  });

  it('shows nothing while the send-time picture is still being read, and never wipes a draft already seen', async () => {
    let resolve: (value: AskBeforeImage) => void = () => undefined;
    const capture = vi.fn(() => new Promise<AskBeforeImage>(done => { resolve = done; }));
    const onAvailable = vi.fn();
    const view = render(preview(capture, { engaged: false, onAvailable }));
    act(() => coverAskPhotoForRequest());
    expect(capture).toHaveBeenCalledTimes(1);
    expect(layer()).toBeNull();
    view.rerender(preview(capture, { engaged: false, draftKey: 'b:1', onAvailable }));
    act(() => resolve(picture()));
    await settle(0);
    expect(onAvailable).toHaveBeenLastCalledWith(true);
    expect(layer()).toBeNull();
  });

  it('never shows a stale picture (sent right after Keep) while the new one is read, nor wipes from it late', async () => {
    act(() => useEditorStore.setState(state => ({ viewport: { ...state.viewport, zoom: 1, panX: 0, panY: 0 } })));
    let current = true;
    let resolve: (value: AskBeforeImage) => void = () => undefined;
    const capture = vi.fn(async () => picture(() => current));
    const view = render(preview(capture));
    await settle();
    current = false;
    capture.mockImplementation(() => new Promise<AskBeforeImage>(done => { resolve = done; }));
    act(() => coverAskPhotoForRequest());
    expect(capture).toHaveBeenCalledTimes(2);
    expect(layer()).toBeNull();
    view.rerender(preview(capture, { draftKey: 'b:1' }));
    expect(layer()).toBeNull();
    act(() => resolve(picture()));
    await settle(0);
    expect(layer()).toBeNull();
  });
});

describe('Discard while its wipe plays', () => {
  it('is dropped when Keep or a new request starts before the photo is covered', async () => {
    const capture = vi.fn(async () => picture());
    const view = render(preview(capture, { draftKey: 'b:1' }));
    await settle();
    const discard = vi.fn();
    act(() => playAskDiscardWipe(discard));
    expect(layer()?.dataset.askBeforeLayer).toBe('unwipe');
    // Keep's check starts: the draft stays on the photo and the Discard never runs.
    view.rerender(preview(capture, { draftKey: 'b:1', quiet: false }));
    expect(layer()).toBeNull();
    view.rerender(preview(capture, { draftKey: 'b:1', quiet: true }));
    await settle(2000);
    expect(discard).not.toHaveBeenCalled();

    const second = vi.fn();
    act(() => playAskDiscardWipe(second));
    expect(layer()?.dataset.askBeforeLayer).toBe('unwipe');
    act(() => coverAskPhotoForRequest());
    expect(layer()).toBeNull();
    view.unmount();
    expect(second).not.toHaveBeenCalled();
  });
});
