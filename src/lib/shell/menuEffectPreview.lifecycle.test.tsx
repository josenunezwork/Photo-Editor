// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyHistogramData } from '@/model/Histogram';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useMenuEffectPreviewBindings } from './menuEffectPreview';

afterEach(cleanup);

it('dispatches each retained binding to its latest fallback', () => {
  useEditorStore.getState().setDocument(createBlankDocument(12, 12));
  const { result, rerender } = renderHook(() => useMenuEffectPreviewBindings(() => true));
  const effect = { type: 'film-grain' } as const;
  const auto = { auto: 'contrast' } as const;
  const oldEffect = vi.fn();
  const oldAuto = vi.fn();
  const effectBinding = result.current(effect, 'Film Grain', oldEffect);
  const autoBinding = result.current(auto, 'Auto Contrast', oldAuto);

  rerender();
  const latestEffect = vi.fn();
  const latestAuto = vi.fn();
  expect(result.current(effect, 'Film Grain', latestEffect)).toBe(effectBinding);
  expect(result.current(auto, 'Auto Contrast', latestAuto)).toBe(autoBinding);

  effectBinding.onSelect();
  expect(oldEffect).not.toHaveBeenCalled();
  expect(latestEffect).toHaveBeenCalledOnce();
  expect(latestAuto).not.toHaveBeenCalled();
  autoBinding.onSelect();
  expect(oldAuto).not.toHaveBeenCalled();
  expect(latestAuto).toHaveBeenCalledOnce();
  expect(latestEffect).toHaveBeenCalledOnce();
});

it('retains prepared values across transport refreshes but replaces them after source changes', () => {
  useEditorStore.getState().setDocument(createBlankDocument(12, 12));
  const first = vi.fn(() => true);
  const second = vi.fn(() => true);
  const { result, rerender } = renderHook(({ preview }) => useMenuEffectPreviewBindings(preview), { initialProps: { preview: first } });
  const binding = result.current({ type: 'film-grain' }, 'Film Grain', vi.fn());
  act(() => { expect(binding.preview.show()).toBe(true); });
  rerender({ preview: second });
  const retained = result.current({ type: 'film-grain' }, 'Film Grain', vi.fn());
  expect(retained).toBe(binding);
  act(() => { retained.preview.show(); });
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
  expect(second.mock.calls[0]).toEqual(first.mock.calls[0]);
  act(() => { useEditorStore.getState().setDocument(createBlankDocument(12, 12)); });
  const replaced = result.current({ type: 'film-grain' }, 'Film Grain', vi.fn());
  expect(replaced).not.toBe(binding);
});


it('shares one histogram across auto items and refreshes it after source changes', () => {
  useEditorStore.getState().setDocument(createBlankDocument(12, 12));
  const histogram = emptyHistogramData();
  histogram.sampleCount = 1;
  const capture = vi.fn(() => histogram);
  useEditorStore.setState({ resourceBridge: { captureHistogram: capture } as unknown as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']> });
  const preview = vi.fn(() => true);
  const { result } = renderHook(() => useMenuEffectPreviewBindings(preview));
  const contrast = result.current({ auto: 'contrast' }, 'Auto Contrast', vi.fn());
  const color = result.current({ auto: 'color' }, 'Auto Color', vi.fn());
  expect(contrast.preview.prepare()).toBe(true);
  expect(color.preview.prepare()).toBe(true);
  expect(capture).toHaveBeenCalledOnce();
  expect(preview).not.toHaveBeenCalled();
  act(() => { useEditorStore.getState().setDocument(createBlankDocument(12, 12)); });
  const replacement = result.current({ auto: 'contrast' }, 'Auto Contrast', vi.fn());
  expect(replacement.preview.prepare()).toBe(true);
  expect(capture).toHaveBeenCalledTimes(2);
});

it('retries a histogram that was unavailable during preparation', () => {
  useEditorStore.getState().setDocument(createBlankDocument(12, 12));
  const histogram = emptyHistogramData();
  histogram.sampleCount = 1;
  const capture = vi.fn().mockReturnValueOnce(null).mockReturnValue(histogram);
  useEditorStore.setState({ resourceBridge: { captureHistogram: capture } as unknown as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']> });
  const { result } = renderHook(() => useMenuEffectPreviewBindings(() => true));
  const binding = result.current({ auto: 'contrast' }, 'Auto Contrast', vi.fn());
  expect(binding.preview.prepare()).toBe(false);
  expect(binding.preview.prepare()).toBe(true);
  expect(capture).toHaveBeenCalledTimes(2);
});

it('refreshes a retained binding histogram when its source changes before rerender', () => {
  useEditorStore.getState().setDocument(createBlankDocument(12, 12));
  const histogram = emptyHistogramData();
  histogram.sampleCount = 1;
  const capture = vi.fn(() => histogram);
  useEditorStore.setState({ resourceBridge: { captureHistogram: capture } as unknown as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']> });
  const { result } = renderHook(() => useMenuEffectPreviewBindings(() => true));
  const binding = result.current({ auto: 'contrast' }, 'Auto Contrast', vi.fn());
  expect(binding.preview.prepare()).toBe(true);
  const history = useEditorStore.getState().history;
  act(() => { useEditorStore.setState({ history: { ...history } }); });
  expect(binding.preview.prepare()).toBe(true);
  expect(capture).toHaveBeenCalledTimes(2);
});
