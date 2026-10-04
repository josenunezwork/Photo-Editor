// @vitest-environment jsdom
import { StrictMode, useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { EFFECT_SETTINGS_REUSE_COPY as SETTINGS } from '@/ui/panels/properties/effectSettingsReuseCopy';
import { useEffectSettingsReuse } from '@/ui/panels/properties/useEffectSettingsReuse';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { REUSE_REVIEW_COPY as COPY } from './effectSettingsReuseCopy';

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

function fixture(hookOnly = false) {
  const state = useEditorStore.getState();
  state.newDocument(40, 30, 'transparent');
  state.setHubOpen(false);
  state.setActiveEssentialPanel('properties');
  state.setExperienceMode('pro');
  state.addEffectToActiveLayer('brightness-contrast');
  state.addEffectToActiveLayer('brightness-contrast');
  const document = useEditorStore.getState().document!;
  const layer = document.layers[0];
  const [source, destination] = layer.effects;
  state.setEffectParam(layer.id, source.id, 'brightness', 0.4);
  state.setEffectParam(layer.id, source.id, 'contrast', 0.6);
  state.setEffectParam(layer.id, destination.id, 'brightness', -0.1);
  state.setEffectParam(layer.id, destination.id, 'contrast', 0.2);
  state.setEffectOpacity(layer.id, source.id, 0.8);
  state.setEffectOpacity(layer.id, destination.id, 0.5);
  state.selectEffect(destination.id);
  state.clearHistory();
  function Harness({ tick }: { tick: number }) {
    const sectionRef = useRef<HTMLDivElement>(null);
    const review = useEffectSettingsReuse({ active: true, documentId: document.id, layerId: layer.id,
      nodeId: destination.id, previewConflict: () => false, sectionRef });
    const Body = review.Body;
    return <TooltipProvider><div data-tick={tick} ref={sectionRef}>
      <button onClick={(event) => {
        event.currentTarget.focus();
        void review.open(new WeakRef(event.currentTarget));
      }}>{SETTINGS.launch}</button>
      {Body && review.visit ? <Body available={review.available} dispatch={review.dispatch} message={review.message}
        onClose={review.close} onPresent={review.present} opener={review.visit.opener} owner={review.visit.owner} /> : null}
    </div></TooltipProvider>;
  }
  const tree = (tick: number) => hookOnly ? <Harness tick={tick} />
    : <StrictMode><CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider></StrictMode>;
  const mounted = render(tree(0));
  return { ...mounted, rerenderContext: () => mounted.rerender(tree(1)), layerId: layer.id, sourceId: source.id };
}

async function openReview() {
  fireEvent.click(screen.getByRole('button', { name: SETTINGS.launch, exact: true }));
  const review = await screen.findByRole('dialog', { name: COPY.title, exact: true });
  await waitFor(() => expect(document.activeElement).toBe(within(review).getByRole('button', { name: COPY.cancel, exact: true })));
  fireEvent.click(within(review).getByRole('radio'));
  return review;
}

it.each(['none', 'during-commit', 'after-commit'] as const)('retires a presented review once when its installed source changes, retaining comparison and native History (native disabled blur: %s)', async (nativeDisabledBlur) => {
  const editor = fixture();
  const before = useEditorStore.getState();
  const review = await openReview();
  const comparison = within(review).getByRole('region', { name: COPY.comparison }).textContent;
  const apply = within(review).getByRole('button', { name: /^Apply Settings to / });
  let restoreFocusRead: (() => void) | undefined;
  act(() => apply.focus());
  if (nativeDisabledBlur !== 'none') {
    const setAttribute = apply.setAttribute.bind(apply);
    vi.spyOn(apply, 'setAttribute').mockImplementation((name, value) => {
      const focused = document.activeElement === apply;
      setAttribute(name, value);
      if (name === 'disabled' && focused) {
        if (nativeDisabledBlur === 'during-commit') {
          apply.blur();
          review.focus();
        } else {
          // jsdom retains disabled focus; Chromium exposes body before Radix's later focus event.
          const activeElement = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(document.body);
          restoreFocusRead = () => activeElement.mockRestore();
        }
      }
    });
  }
  act(() => useEditorStore.getState().setEffectParam(editor.layerId, editor.sourceId, 'brightness', 0.7));
  if (nativeDisabledBlur === 'after-commit') {
    restoreFocusRead?.();
    act(() => review.focus());
  }
  await waitFor(() => expect(within(review).getByRole('status').textContent).toBe(SETTINGS.retired));
  expect(apply).toHaveProperty('disabled', true);
  expect(document.activeElement).toBe(within(review).getByRole('button', { name: COPY.close, exact: true }));
  expect(within(review).getByRole('region', { name: COPY.comparison }).textContent).toBe(comparison);
  const retired = useEditorStore.getState();
  expect(retired.document!.layers[0].effects[1]).toBe(before.document!.layers[0].effects[1]);
  expect(retired.effectDraft).toBeNull();
  expect(retired.history.undoStack).toHaveLength(1);
  fireEvent.click(apply);
  expect(useEditorStore.getState().document).toBe(retired.document);
  expect(useEditorStore.getState().history).toBe(retired.history);
  act(() => useEditorStore.getState().undo());
  expect(useEditorStore.getState().document!.layers[0].effects).toEqual(before.document!.layers[0].effects);
  expect(within(review).getByRole('status').textContent).toBe(SETTINGS.retired);
  fireEvent.click(within(review).getByRole('button', { name: COPY.close, exact: true }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: COPY.title, exact: true })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: SETTINGS.launch, exact: true })));
});

it('keeps terminal metadata and refuses renewed authority on later context renders and source Undo/Redo', async () => {
  const editor = fixture(true);
  const review = await openReview();
  act(() => useEditorStore.getState().setEffectParam(editor.layerId, editor.sourceId, 'brightness', 0.7));
  expect(within(review).getByRole('status').textContent).toBe(SETTINGS.retired);
  editor.rerenderContext();
  expect(within(review).getByRole('status').textContent).toBe(SETTINGS.retired);
  act(() => useEditorStore.getState().undo());
  editor.rerenderContext();
  expect(within(review).getByRole('status').textContent).toBe(SETTINGS.retired);
  expect(within(review).getByRole('button', { name: /^Apply Settings to / })).toHaveProperty('disabled', true);
  act(() => useEditorStore.getState().redo());
  expect(within(review).getByRole('status').textContent).toBe(SETTINGS.retired);
});

it.each([false, true])('preserves unfinished search text and focus through source retirement (composing: %s)', async (composing) => {
  const editor = fixture();
  const review = await openReview();
  const comparison = within(review).getByRole('region', { name: COPY.comparison }).textContent;
  const search = within(review).getByRole('searchbox', { name: COPY.search, exact: true });
  act(() => search.focus());
  if (composing) fireEvent.compositionStart(search);
  fireEvent.input(search, { target: { value: 'unfinished source search' } });
  expect(search.getAttribute('data-draft-active')).toBe('true');
  act(() => useEditorStore.getState().setEffectParam(editor.layerId, editor.sourceId, 'brightness', 0.7));
  expect(within(review).getByRole('status').textContent).toBe(SETTINGS.retired);
  expect(search).toHaveProperty('value', 'unfinished source search');
  expect(document.activeElement).toBe(search);
  expect(within(review).getByRole('region', { name: COPY.comparison }).textContent).toBe(comparison);
  expect(search).toHaveProperty('readOnly', !composing);
  if (composing) {
    fireEvent.keyDown(search, { key: 'Escape', isComposing: true, keyCode: 229 });
    expect(search).toHaveProperty('value', 'unfinished source search');
    fireEvent.compositionEnd(search);
    expect(search).toHaveProperty('readOnly', true);
    expect(search).toHaveProperty('value', 'unfinished source search');
  }
  expect(screen.getByRole('dialog', { name: COPY.title, exact: true })).toBe(review);
  expect(useEditorStore.getState().effectDraft).toBeNull();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
});
