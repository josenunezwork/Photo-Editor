// @vitest-environment jsdom
/**
 * A Properties slider can unmount mid-gesture: zen mode can toggle (the View menu, or a click while an
 * arrow key is held) and hide the panel. A focused slider now keeps single-key shortcuts like F to itself.
 * The open effect draft must be cancelled then, or the layer list, menu bar and status bar
 * keep showing the pre-drag document until some unrelated edit settles it.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { TooltipProvider } from '@/ui/primitives';

import { EffectDraftSlider, EffectNumberInput } from './ParameterSliderControls';
import { mapEffectGesture, useEffectDraftGesture } from './useEffectDraftGesture';

const store = () => useEditorStore.getState();

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  useEditorStore.setState({ zenMode: false });
  store().setDocument(null);
});
afterEach(() => {
  cleanup();
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  useEditorStore.setState({ zenMode: false });
  store().setDocument(null);
  vi.unstubAllGlobals();
});

function openWithBlur() {
  act(() => {
    store().newDocument(20, 20, 'transparent');
    store().addEffectToActiveLayer('gaussian-blur');
  });
  const layerId = store().activeLayerId!;
  const nodeId = store().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  const radius = () => store().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.params.stdDevX as number;
  return { layerId, nodeId, radius };
}

/** Hidden in zen mode, the way the Properties panel is. */
function Panel({ layerId, nodeId, input = false }: { layerId: string; nodeId: string; input?: boolean }) {
  const zen = useEditorStore(state => state.zenMode);
  const value = useEditorStore(state => state.document!.layers.find(layer => layer.id === layerId)!.effects[0]!.params.stdDevX as number);
  const gestures = useEffectDraftGesture(layerId, nodeId);
  if (zen) return null;
  const createGesture = mapEffectGesture(gestures.parameter('stdDevX'), (next: number) => next);
  return input
    ? <EffectNumberInput createGesture={createGesture} label="Radius value" max={100} min={0} onSet={() => {}} step={1} value={value} />
    : <EffectDraftSlider createGesture={createGesture} label="Radius" max={100} min={0} step={1} value={value} />;
}

function Held() { return <span data-testid="held">{String(useDocumentExceptEffectPreview()?.revision)}</span>; }

describe('an effect slider that unmounts mid-gesture', () => {
  it('a focused slider owns single-key shortcuts, like the native range input it replaced', () => {
    const { layerId, nodeId } = openWithBlur();
    render(<TooltipProvider><Panel layerId={layerId} nodeId={nodeId} /></TooltipProvider>);
    expect(isEditableTarget(screen.getByRole('slider', { name: 'Radius' }))).toBe(true);
  });

  it('cancels its open draft when hidden while an arrow key is held', () => {
    const { layerId, nodeId, radius } = openWithBlur();
    const before = store().document;
    const start = radius();
    const baseDepth = store().history.undoStack.length;
    render(<TooltipProvider><Panel layerId={layerId} nodeId={nodeId} /><Held /></TooltipProvider>);
    const slider = screen.getByRole('slider', { name: 'Radius' });
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyDown(slider, { key: 'ArrowRight', repeat: true });
    expect(store().effectDraft?.phase).toBe('active');
    expect(radius()).not.toBe(start);

    act(() => store().toggleZenMode());

    expect(screen.queryByRole('slider')).toBeNull();
    expect(store().effectDraft).toBeNull();
    expect(radius()).toBe(start);
    expect(store().document!.layers).toBe(before!.layers);
    expect(screen.getByTestId('held').textContent).toBe(String(store().document!.revision));
    expect(store().history.undoStack.length).toBe(baseDepth);
  });

  it('commit then unmount keeps the committed value', () => {
    const { layerId, nodeId, radius } = openWithBlur();
    const start = radius();
    const baseDepth = store().history.undoStack.length;
    render(<TooltipProvider><Panel layerId={layerId} nodeId={nodeId} /></TooltipProvider>);
    const slider = screen.getByRole('slider', { name: 'Radius' });
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(store().effectDraft).toBeNull();
    const committed = radius();
    expect(committed).not.toBe(start);
    const undoDepth = store().history.undoStack.length;
    expect(undoDepth).toBe(baseDepth + 1);

    act(() => store().toggleZenMode());

    expect(radius()).toBe(committed);
    expect(store().history.undoStack.length).toBe(undoDepth);
  });

  it('leaves a draft another control owns alone', () => {
    const { layerId, nodeId, radius } = openWithBlur();
    const start = radius();
    render(<TooltipProvider><Panel layerId={layerId} nodeId={nodeId} /></TooltipProvider>);
    const slider = screen.getByRole('slider', { name: 'Radius' });
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    // A different control opens its own draft; then this slider unmounts.
    const other = store().beginEffectParamChange(layerId, nodeId, 'param');
    if (other.status !== 'started') throw new Error('Expected draft');
    act(() => { store().previewEffectParam(other.token, 'stdDevX', 40); });

    act(() => store().toggleZenMode());

    expect(store().effectDraft?.token).toBe(other.token);
    expect(store().effectDraft?.phase).toBe('active');
    expect(radius()).toBe(40);
    expect(store().commitEffectParamChange(other.token).status).toBe('committed');
    expect(radius()).not.toBe(start);
  });

  it('cancels an open number-field scrub when hidden mid-drag', () => {
    const { layerId, nodeId, radius } = openWithBlur();
    const start = radius();
    render(<TooltipProvider><Panel input layerId={layerId} nodeId={nodeId} /></TooltipProvider>);
    const field = screen.getByLabelText('Radius value');
    fireEvent.pointerDown(field, { pointerId: 1, button: 0, buttons: 1, clientX: 0 });
    fireEvent.pointerMove(field, { pointerId: 1, buttons: 1, clientX: 40 });
    expect(store().effectDraft?.phase).toBe('active');
    expect(radius()).not.toBe(start);

    act(() => store().toggleZenMode());

    expect(store().effectDraft).toBeNull();
    expect(radius()).toBe(start);
  });
});
