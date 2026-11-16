// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { emptyHistogramData } from '@/model/Histogram';
import { useAdjustmentHistogram } from './useAdjustmentHistogram';

afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); useEditorStore.getState().setResourceBridge(null); vi.unstubAllGlobals(); });

it('samples a bounded composite for adjustment tone controls, retaining it through a native preview', async () => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addAdjustmentLayer('levels');
  const layerId = useEditorStore.getState().activeLayerId!;
  const capture = vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array([255, 0, 0, 255]) }));
  useEditorStore.getState().setResourceBridge({ captureCompositeSample: capture } as unknown as LayerResourceBridge);
  const { result, rerender } = renderHook(({ active }) => useAdjustmentHistogram(active, layerId, 'levels', null), { initialProps: { active: true } });
  await waitFor(() => expect(result.current.histogram?.sampleCount).toBe(1));
  expect(result.current.composite).toBe(true);
  expect(result.current.histogram?.red[255]).toBe(1);
  expect(capture).toHaveBeenCalledExactlyOnceWith(192);
  const histogram = result.current.histogram;
  act(() => useEditorStore.setState(state => ({ document: { ...state.document!, revision: -1 } })));
  expect(result.current.histogram).toBe(histogram);
  expect(capture).toHaveBeenCalledOnce();
  act(() => useEditorStore.setState(state => ({ document: { ...state.document!, revision: 10 } })));
  await waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
  act(() => useEditorStore.setState(state => ({ documentReplacementEpoch: state.documentReplacementEpoch + 1 })));
  await waitFor(() => expect(capture).toHaveBeenCalledTimes(3));
  rerender({ active: false });
  act(() => useEditorStore.setState(state => ({ document: { ...state.document!, revision: 11 } })));
  expect(capture).toHaveBeenCalledTimes(3);
});

it('keeps raster histograms and non-tone adjustments on the existing path', () => {
  const histogram = emptyHistogramData();
  const { result } = renderHook(() => useAdjustmentHistogram(true, 'raster', 'levels', histogram));
  expect(result.current).toEqual({ composite: false, histogram });
});
