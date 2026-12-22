// @vitest-environment jsdom
/** What the sampling panels do while an Adjust slider is dragged on a photo, and when they read it after. */
import { act, cleanup, render } from '@testing-library/react';
import { Profiler, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { NavigatorPanel } from './NavigatorPanel';
import { ScopesPanel } from './ScopesPanel';

const TICKS = 20;
const store = () => useEditorStore.getState();
const renders = { navigator: 0, scopes: 0 };
const counted = (id: keyof typeof renders, panel: ReactNode) => <Profiler id={id} onRender={() => { renders[id] += 1; }}>{panel}</Profiler>;
const settle = () => act(async () => { await new Promise(resolve => { setTimeout(resolve, 60); }); });

let finishFrame: Array<() => void> = [];
const capture = vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array([9, 9, 9, 255]) }));

beforeEach(async () => {
  finishFrame = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => new Proxy({}, {
    get: (_target, key) => key === 'createImageData'
      ? (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }) : () => undefined,
    set: () => true,
  }) as unknown as CanvasRenderingContext2D);
  act(() => {
    store().newDocument(40, 30, 'transparent');
    store().addEffectToActiveLayer('exposure');
    store().setResourceBridge({
      captureCompositeSample: capture,
      invalidateEffectCache: () => undefined, invalidateEffectCaches: () => undefined,
      whenPhotoDrawn: () => new Promise<void>(resolve => { finishFrame.push(resolve); }),
    } as unknown as LayerResourceBridge);
  });
  render(<TooltipProvider>{counted('navigator', <NavigatorPanel />)}{counted('scopes', <ScopesPanel />)}</TooltipProvider>);
  await settle();
  finishFrame.splice(0).forEach(done => done());
  await settle();
  capture.mockClear();
  Object.assign(renders, { navigator: 0, scopes: 0 });
});

afterEach(() => {
  cleanup();
  const draft = store().effectDraft;
  if (draft) store().cancelEffectParamChange(draft.token);
  store().setResourceBridge(null);
  store().setDocument(null);
  vi.restoreAllMocks();
});

it('leaves the panels alone through a slider drag, and reads the photo once its final frame is drawn', async () => {
  const layer = store().document!.layers.find(entry => entry.effects.length > 0)!;
  const begun = store().beginEffectParamChange(layer.id, layer.effects[0]!.id, 'param');
  if (begun.status !== 'started') throw new Error('Expected an effect draft');
  const move = (tick: number) => act(() => { expect(store().previewEffectParam(begun.token, 'exposure', tick / 10).status).toBe('previewed'); });
  move(1);
  // The first tick tells the panels a preview began; the rest of the drag is none of their business.
  Object.assign(renders, { navigator: 0, scopes: 0 });
  for (let tick = 2; tick <= TICKS; tick += 1) move(tick);
  expect(renders).toEqual({ navigator: 0, scopes: 0 });
  expect(capture).not.toHaveBeenCalled();

  act(() => { store().commitEffectParamChange(begun.token); });
  await settle();
  // The full-size frame is still on the GPU: a read now would freeze the page until it ends.
  expect(capture).not.toHaveBeenCalled();
  finishFrame.splice(0).forEach(done => done());
  await settle();
  expect(capture).toHaveBeenCalledTimes(2);
});

it('drops a waiting read when a newer edit lands, and reads once for the newest', async () => {
  act(() => { store().setLayerOpacity(store().document!.activeLayerId!, 0.5); });
  await settle();
  const older = finishFrame.splice(0);
  act(() => { store().setLayerOpacity(store().document!.activeLayerId!, 0.25); });
  older.forEach(done => done());
  await settle();
  expect(capture).not.toHaveBeenCalled();
  finishFrame.splice(0).forEach(done => done());
  await settle();
  expect(capture).toHaveBeenCalledTimes(2);
});
