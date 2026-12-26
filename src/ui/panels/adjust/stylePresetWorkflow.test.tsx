// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useScrollRestPointer } from '@/ui/primitives/useScrollRestPointer';
import { useLayerStylePresetWorkflow, admitStylePreset, focusStylePresetResult } from './useLayerStylePresetWorkflow';
import { useTextStylePresetWorkflow } from './useTextStylePresetWorkflow';
import { LayerStylePresetWorkspace } from './LayerStylePresetWorkspace';
import { STYLE_PRESET_COPY, STYLE_PRESET_REASON_COPY, savedStylePresetText, stylePresetPosition } from './stylePresetCopy';

type Family = 'fx' | 'type';
function fixture(family: Family, admission = () => true) {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  const layerId = useEditorStore.getState().activeLayerId!;
  if (family === 'fx') useEditorStore.getState().addLayerStyle('drop-shadow');
  else {
    const source = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({ ...source, layers: source.layers.map(layer => layer.id === layerId
      ? { ...layer, text: { ...createTextContent(40, 30), content: 'Private content' } } : layer) });
  }
  useEditorStore.getState().clearHistory();
  const documentId = useEditorStore.getState().document!.id;
  const hook = family === 'fx' ? useLayerStylePresetWorkflow : useTextStylePresetWorkflow;
  const view = renderHook(() => hook(true, documentId, layerId, admission));
  const list = () => family === 'fx' ? useEditorStore.getState().customLayerStylePresets : useEditorStore.getState().customTextStylePresets;
  return { ...view, layerId, documentId, list };
}

beforeEach(() => {
  localStorage.clear();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ customLayerStylePresets: [], customTextStylePresets: [] });
});
afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

for (const family of ['fx', 'type'] as const) describe(`${family} captured preset visit`, () => {
  it('keeps admission refusal visible without capturing or saving through a retained edit', () => {
    let admitted = false;
    const editor = fixture(family, () => admitted);
    act(() => editor.result.current.open());
    expect(editor.result.current.review).toBeNull();
    expect(editor.result.current.notice).toBe(STYLE_PRESET_COPY.admissionRefused);
    admitted = true;
    act(() => editor.result.current.open());
    const definition = editor.result.current.review!.definition;
    admitted = false;
    act(() => editor.result.current.save());
    expect(editor.result.current.review).toMatchObject({ candidate: null, message: STYLE_PRESET_COPY.admissionRefused });
    expect(editor.result.current.review!.definition).toBe(definition);
    expect(editor.list()).toHaveLength(0);
  });

  it('retires the old result when a storage callback replaces its source during save', () => {
    const editor = fixture(family);
    act(() => editor.result.current.open());
    const nativeWrite = localStorage.setItem;
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce((key, value) => {
      nativeWrite.call(localStorage, key, value);
      useEditorStore.getState().newDocument(40, 30, 'transparent');
    });
    act(() => editor.result.current.save());
    expect(editor.result.current.review).toBeNull();
    expect(editor.list()).toHaveLength(1);
    expect(useEditorStore.getState().document!.id).not.toBe(editor.documentId);
    act(() => editor.result.current.save());
    expect(editor.list()).toHaveLength(1);
    expect(editor.result.current.consumeReveal()).toBeNull();
  });

  it('retains capture and name on same-owner drift and only refresh admits a new definition', () => {
    const editor = fixture(family);
    act(() => { editor.result.current.open(); editor.result.current.changeName('Retained Name'); });
    const definition = editor.result.current.review!.definition;
    act(() => useEditorStore.getState().setLayerOpacity(editor.layerId, 0.5));
    expect(editor.result.current.review).toMatchObject({ name: 'Retained Name', stale: true });
    expect(editor.result.current.review!.definition).toBe(definition);
    act(() => editor.result.current.save());
    expect(editor.list()).toHaveLength(0);
    act(() => editor.result.current.refresh());
    expect(editor.result.current.review).toMatchObject({ name: 'Retained Name', stale: false, candidate: null });
    expect(editor.result.current.review!.definition).not.toBe(definition);
    act(() => editor.result.current.save());
    expect(editor.result.current.review!.result).toMatchObject({ code: 'stored', preset: { label: 'Retained Name' } });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('permanently retires an away-and-back source before a retained handler can save', () => {
    const editor = fixture(family);
    act(() => editor.result.current.open());
    const staleSave = editor.result.current.save;
    act(() => {
      useEditorStore.getState().addLayer();
      useEditorStore.getState().setActiveLayer(editor.layerId);
      staleSave();
    });
    expect(editor.result.current.review).toBeNull();
    expect(editor.list()).toHaveLength(0);
  });

  it('retires replacement with reused document and layer IDs', () => {
    const editor = fixture(family);
    act(() => editor.result.current.open());
    const source = useEditorStore.getState().document!;
    act(() => useEditorStore.getState().setDocument({ ...source }));
    expect(editor.result.current.review).toBeNull();
    act(() => editor.result.current.save());
    expect(editor.list()).toHaveLength(0);
  });

  it('reserves the candidate once across a storage refusal and prevents duplicate saves', () => {
    const editor = fixture(family);
    act(() => { editor.result.current.open(); editor.result.current.changeName('  Captured   Name  '); });
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
    act(() => editor.result.current.save());
    expect(editor.result.current.review!.result).toMatchObject({ code: 'refused', reason: 'storage-write-failed' });
    const candidate = editor.result.current.review!.candidate!;
    expect(candidate.label).toBe('Captured Name');
    act(() => { editor.result.current.changeName('Changed'); editor.result.current.save(); });
    expect(editor.result.current.review!.result).toMatchObject({ code: 'stored', preset: { id: candidate.id, label: candidate.label } });
    expect(editor.list()).toHaveLength(1);
    act(() => editor.result.current.save());
    expect(editor.list()).toHaveLength(1);
  });

  it('keeps unconfirmed identity and warns when refresh starts a new candidate', () => {
    const editor = fixture(family);
    const nativeFX = useEditorStore.getState().saveLayerStylePreset;
    const nativeType = useEditorStore.getState().saveTextStylePreset;
    const unconfirmed = vi.fn(() => { throw new Error('unconfirmed'); });
    useEditorStore.setState(family === 'fx' ? { saveLayerStylePreset: unconfirmed } : { saveTextStylePreset: unconfirmed });
    try {
      act(() => { editor.result.current.open(); editor.result.current.changeName('Review'); editor.result.current.save(); });
      expect(editor.result.current.review!.result).toMatchObject({ code: 'uncertain', reason: 'save-unconfirmed' });
      const candidate = editor.result.current.review!.candidate;
      act(() => editor.result.current.save());
      expect(unconfirmed.mock.calls[0]).toEqual(unconfirmed.mock.calls[1]);
      expect(editor.result.current.review!.candidate).toBe(candidate);
      act(() => editor.result.current.refresh());
      expect(editor.result.current.review).toMatchObject({ name: 'Review', candidate: null, message: STYLE_PRESET_COPY.uncertainRefresh });
      act(() => { editor.result.current.close(); editor.result.current.open(); });
      expect(editor.result.current.review!.message).toBe(STYLE_PRESET_COPY.uncertainRefresh);
    } finally {
      useEditorStore.setState({ saveLayerStylePreset: nativeFX, saveTextStylePreset: nativeType });
    }
  });

  it('reveals only the exact saved identity without applying it or adding history', () => {
    const editor = fixture(family);
    act(() => { editor.result.current.open(); editor.result.current.save(); });
    const saved = editor.list()[0]!;
    const source = useEditorStore.getState().document;
    const reveal = vi.fn(() => true);
    act(() => editor.result.current.show(reveal));
    expect(reveal).toHaveBeenCalledExactlyOnceWith(saved.id);
    expect(editor.result.current.review).toBeNull();
    let request;
    act(() => { request = editor.result.current.consumeReveal(); });
    expect(request).toMatchObject({ presetId: saved.id });
    expect(editor.result.current.consumeReveal()).toBeNull();
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('captures a keyed delete visit and refuses a target removed before confirmation', () => {
    const editor = fixture(family);
    act(() => { editor.result.current.open(); editor.result.current.save(); editor.result.current.close(); });
    const saved = editor.list()[0]!;
    act(() => editor.result.current.openDelete(saved.id));
    const visit = editor.result.current.deletion!.visit;
    expect(editor.result.current.deletion).toMatchObject({ id: saved.id, label: saved.label });
    act(() => {
      if (family === 'fx') useEditorStore.getState().deleteCustomLayerStylePreset(saved.id);
      else useEditorStore.getState().deleteCustomTextStylePreset(saved.id);
    });
    expect(() => editor.result.current.confirmDelete()).toThrow(STYLE_PRESET_REASON_COPY.unavailable);
    act(() => editor.result.current.closeDelete(visit));
    act(() => { editor.result.current.open(); editor.result.current.save(); editor.result.current.close(); });
    act(() => editor.result.current.openDelete(editor.list()[0]!.id));
    expect(editor.result.current.deletion!.visit).toBeGreaterThan(visit);
    act(() => editor.result.current.closeDelete(visit));
    expect(editor.result.current.deletion).not.toBeNull();
  });
});

it('settles only section-local numeric input and rereads admission after blur', () => {
  const section = document.createElement('section');
  const input = document.createElement('input'); input.type = 'number';
  section.append(input); document.body.append(section); input.focus();
  const blur = vi.fn(() => section.setAttribute('data-blurred', 'true'));
  input.addEventListener('blur', blur);
  expect(admitStylePreset(section)).toBe(true);
  expect(blur).toHaveBeenCalledOnce();
  input.setAttribute('data-draft-active', 'true');
  expect(admitStylePreset(section)).toBe(false);
  input.removeAttribute('data-draft-active');
  useEditorStore.setState({ automationDocumentIsolationActive: true });
  expect(admitStylePreset(section)).toBe(false);
  useEditorStore.setState({ automationDocumentIsolationActive: false });
  section.remove();
});

it('focuses the exact preset seat once and yields to a newer focus', () => {
  const root = document.createElement('div');
  const source = document.createElement('button'); const target = document.createElement('button'); const newer = document.createElement('button');
  target.setAttribute('data-fx-preset-id', 'saved'); root.append(source, target, newer); document.body.append(root);
  const scroll = vi.fn(); target.scrollIntoView = scroll;
  source.focus();
  focusStylePresetResult(root, { presetId: 'saved', source }, 'data-fx-preset-id');
  expect(document.activeElement).toBe(target); expect(scroll).toHaveBeenCalledOnce();
  newer.focus();
  focusStylePresetResult(root, { presetId: 'saved', source }, 'data-fx-preset-id');
  expect(document.activeElement).toBe(newer); expect(scroll).toHaveBeenCalledOnce();
  root.remove();
});

it('keeps FX action seats stable across refusal and result and blocks IME submission', () => {
  const editor = fixture('fx');
  act(() => editor.result.current.open());
  const onSave = vi.fn();
  const actions = { onSave, onRefresh: vi.fn(), onClose: vi.fn(), onShow: vi.fn(), onNameChange: vi.fn() };
  const review = editor.result.current.review!;
  if (!('length' in review.definition)) throw new Error('Expected FX capture');
  const fxReview = { ...review, definition: review.definition, candidate: null, result: null };
  const view = render(<TooltipProvider><LayerStylePresetWorkspace {...actions} review={fxReview} paramLabel={(_type, name) => name} /></TooltipProvider>);
  const submit = screen.getByRole('button', { name: STYLE_PRESET_COPY.save });
  const refresh = screen.getByRole('button', { name: STYLE_PRESET_COPY.refresh });
  const input = screen.getByRole('textbox', { name: STYLE_PRESET_COPY.name });
  fireEvent.compositionStart(input); fireEvent.submit(input.closest('form')!); expect(onSave).not.toHaveBeenCalled();
  fireEvent.compositionEnd(input); fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  fireEvent.submit(input.closest('form')!); expect(onSave).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' }); fireEvent.submit(input.closest('form')!); expect(onSave).toHaveBeenCalledOnce();
  const preset = { id: 'saved', label: 'Saved Name', styles: fxReview.definition };
  view.rerender(<TooltipProvider><LayerStylePresetWorkspace {...actions} review={{ ...fxReview, phase: 'result', candidate: preset,
    result: { code: 'refused', preset, reason: 'storage-write-failed' } }} paramLabel={(_type, name) => name} /></TooltipProvider>);
  expect(screen.getByRole('button', { name: STYLE_PRESET_COPY.retry })).toBe(submit);
  expect(screen.getByRole('button', { name: STYLE_PRESET_COPY.refresh })).toBe(refresh);
  expect(screen.getByText(STYLE_PRESET_REASON_COPY['storage-write-failed'])).toBeTruthy();
  view.rerender(<TooltipProvider><LayerStylePresetWorkspace {...actions} review={{ ...fxReview, phase: 'result', candidate: preset,
    result: { code: 'stored', preset } }} paramLabel={(_type, name) => name} /></TooltipProvider>);
  expect(screen.getByText(savedStylePresetText(preset.label))).toBeTruthy();
  expect(screen.getByRole('button', { name: STYLE_PRESET_COPY.showFX }).hasAttribute('disabled')).toBe(false);
});

it('shows why Save is unavailable when the name is empty, and Save does nothing', () => {
  const editor = fixture('fx');
  act(() => editor.result.current.open());
  const onSave = vi.fn();
  const actions = { onSave, onRefresh: vi.fn(), onClose: vi.fn(), onShow: vi.fn(), onNameChange: vi.fn() };
  const review = editor.result.current.review!;
  if (!('length' in review.definition)) throw new Error('Expected FX capture');
  const empty = { ...review, definition: review.definition, candidate: null, result: null, name: '  ' };
  const view = render(<TooltipProvider><LayerStylePresetWorkspace {...actions} review={empty} paramLabel={(_type, name) => name} /></TooltipProvider>);
  const submit = screen.getByRole('button', { name: STYLE_PRESET_COPY.save });
  const reason = screen.getByText('Name the preset to save it.');
  expect(submit.getAttribute('aria-disabled')).toBe('true');
  expect(submit.getAttribute('aria-describedby')).toBe(reason.id);
  fireEvent.submit(document.querySelector('form')!); expect(onSave).not.toHaveBeenCalled();
  view.rerender(<TooltipProvider><LayerStylePresetWorkspace {...actions} review={{ ...empty, name: 'Glow' }} paramLabel={(_type, name) => name} /></TooltipProvider>);
  expect(screen.queryByText('Name the preset to save it.')).toBeNull();
  expect(screen.getByRole('button', { name: STYLE_PRESET_COPY.save }).hasAttribute('aria-describedby')).toBe(false);
});

it('uses plain preset words with no storage mention', () => {
  expect(STYLE_PRESET_COPY.refresh).toBe('Refresh');
  expect(STYLE_PRESET_COPY.showFX).toBe('Show in Presets');
  expect(STYLE_PRESET_COPY.showType).toBe('Show in Presets');
  expect(STYLE_PRESET_COPY.typeFields.fontFamily).toBe('Font');
  expect(stylePresetPosition(0)).toBe('Style 1');
  expect(savedStylePresetText('Glow')).toBe('Saved “Glow”.');
});

it('blocks sub-pixel and micro-jitter pointer moves after wheel scroll until the pointer moves at least 4 px', () => {
  const container = document.createElement('div');
  const other = document.createElement('div');
  document.body.append(container, other);
  const onScrollRest = vi.fn();
  const view = renderHook(() => useScrollRestPointer(true, onScrollRest, { current: container }));
  try {
    expect(view.result.current(100, 100)).toBe(true);
    // Wheel on an unrelated surface (e.g. canvas) does not fire this container's scroll-rest callback.
    act(() => { other.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX: 100, clientY: 100 })); });
    expect(onScrollRest).not.toHaveBeenCalled();
    // Wheel on the list itself triggers scroll-rest and blocks half-pixel / 2px jitter until >= 4px travel.
    act(() => { container.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX: 100, clientY: 100 })); });
    expect(onScrollRest).toHaveBeenCalledOnce();
    expect(view.result.current(100.5, 100.5)).toBe(false);
    expect(view.result.current(102, 101)).toBe(false);
    expect(view.result.current(104, 100)).toBe(true);
  } finally {
    view.unmount();
    container.remove();
    other.remove();
  }
});
