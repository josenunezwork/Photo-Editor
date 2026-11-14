// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useMenuEffectPreviewBindings } from './menuEffectPreview';

afterEach(cleanup);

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
