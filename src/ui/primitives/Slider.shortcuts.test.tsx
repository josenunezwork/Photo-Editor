// @vitest-environment jsdom
//
// The kit thumb is a span, so editor keys reach it. Only what can damage the document or an open preview is held back:
// digits (layer opacity or fill), and Cmd/Ctrl+Z/Y during a gesture. Tool letters stay live. Real useGlobalKeymap.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useGlobalKeymap } from '@/lib/shell/keymap';
import { useEditorStore } from '@/state/editorStore';

import { LayerOpacityControl } from '@/ui/panels/LayerOpacityControl';
import { EffectDraftSlider } from '@/ui/panels/properties/ParameterSliderControls';
import { mapEffectGesture, useEffectDraftGesture } from '@/ui/panels/properties/useEffectDraftGesture';
import { act } from '@testing-library/react';

import { Slider } from './Slider';
import { TooltipProvider } from './Tooltip';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});
// jsdom may lack PointerEvent; without it `button` is dropped and the slider ignores the press.
if (typeof window.PointerEvent === 'undefined') {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {});
}
Object.assign(Element.prototype, { hasPointerCapture: () => false, releasePointerCapture: () => {}, setPointerCapture: () => {} });

const dialogs = {
  toggleCommandPalette: vi.fn(),
  toggleShortcuts: vi.fn(),
  openNewDocument: vi.fn(),
  openNewLayer: vi.fn(),
  openExport: vi.fn(),
  quickExport: vi.fn(),
  openMergeDown: vi.fn(),
  openUngroupLayer: vi.fn(),
  openImageSize: vi.fn(),
  openCanvasSize: vi.fn(),
  copyEditorHandoffPack: vi.fn(),
};

function Harness({ inDialog = false, onChange }: { inDialog?: boolean; onChange?: (value: number) => void }) {
  useGlobalKeymap(null, dialogs);
  const [value, setValue] = useState(50);
  const slider = (
    <TooltipProvider>
      <Slider label="Opacity" onChange={(next) => { setValue(next); onChange?.(next); }} value={value} />
    </TooltipProvider>
  );
  return inDialog ? <div role="dialog" aria-label="Settings">{slider}</div> : slider;
}

const initial = useEditorStore.getState();
const restore = { hubOpen: initial.hubOpen, redo: initial.redo, setActiveTool: initial.setActiveTool, toggleZenMode: initial.toggleZenMode, undo: initial.undo };

afterEach(() => {
  cleanup();
  useEditorStore.setState(restore);
});

/** Keys the window keymap would see (the real useGlobalKeymap listens there). */
function windowKeys(): { seen: string[]; stop: () => void } {
  const seen: string[] = [];
  const listener = (event: KeyboardEvent) => { seen.push(event.key); };
  window.addEventListener('keydown', listener);
  return { seen, stop: () => window.removeEventListener('keydown', listener) };
}

describe('kit Slider keyboard ownership', () => {
  it('blocks digits and Shift+digits, which would set layer opacity or fill', () => {
    useEditorStore.setState({ hubOpen: false });
    render(<Harness />);
    const thumb = screen.getByRole('slider');
    thumb.focus();
    const { seen, stop } = windowKeys();

    fireEvent.keyDown(thumb, { key: '5', code: 'Digit5' });
    fireEvent.keyDown(thumb, { key: '%', code: 'Digit5', shiftKey: true });
    stop();

    expect(seen).toEqual([]);
  });

  it('lets tool letters and F reach the editor from a focused thumb', () => {
    const setActiveTool = vi.fn();
    const toggleZenMode = vi.fn();
    useEditorStore.setState({ hubOpen: false, setActiveTool, toggleZenMode });
    render(<Harness />);
    const thumb = screen.getByRole('slider');
    thumb.focus();

    fireEvent.keyDown(thumb, { key: 'b', code: 'KeyB' });
    fireEvent.keyDown(thumb, { key: 'f', code: 'KeyF' });

    expect(setActiveTool).toHaveBeenCalledWith('brush');
    expect(toggleZenMode).toHaveBeenCalledTimes(1);
  });

  it('blocks Cmd/Ctrl+Z and Y during a pointer drag, then undoes normally after release', () => {
    const undo = vi.fn();
    const redo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo, redo });
    render(<Harness />);
    const thumb = screen.getByRole('slider');
    const root = thumb.parentElement as HTMLElement;

    fireEvent.pointerDown(root, { button: 0, clientX: 10, clientY: 0, pointerId: 1 });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true, shiftKey: true });
    fireEvent.keyDown(thumb, { key: 'y', ctrlKey: true });
    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();

    fireEvent.pointerUp(root, { button: 0, pointerId: 1 });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('blocks Cmd+Z while a step key is held, until its keyup', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    render(<Harness />);
    const thumb = screen.getByRole('slider');
    thumb.focus();

    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });
    expect(undo).not.toHaveBeenCalled();

    fireEvent.keyUp(thumb, { key: 'ArrowRight' });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('still moves with arrows, Page and Home/End (in a dialog: %s)', (inDialog) => {
    const onChange = vi.fn();
    render(<Harness inDialog={inDialog} onChange={onChange} />);
    const thumb = screen.getByRole('slider');
    thumb.focus();

    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(51);
    fireEvent.keyDown(thumb, { key: 'PageUp' });
    expect(onChange).toHaveBeenLastCalledWith(61);
    fireEvent.keyDown(thumb, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(0);
    fireEvent.keyDown(thumb, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(100);
  });

  it('lets Escape and Tab propagate untouched', () => {
    render(<Harness />);
    const thumb = screen.getByRole('slider');
    const seen: string[] = [];
    const listener = (event: KeyboardEvent) => { seen.push(event.key + ':' + String(event.defaultPrevented)); };
    window.addEventListener('keydown', listener);
    fireEvent.keyDown(thumb, { key: 'Escape' });
    fireEvent.keyDown(thumb, { key: 'Tab' });
    window.removeEventListener('keydown', listener);

    expect(seen).toEqual(['Escape:false', 'Tab:false']);
  });
});

// Review round 1, finding 1: the host sliders commit their draft in their own outer capture, which runs before the Slider's.
describe('Cmd+Z mid-gesture on the host sliders', () => {
  function EffectHost({ layerId, nodeId }: { layerId: string; nodeId: string }) {
    useGlobalKeymap(null, dialogs);
    const gestures = useEffectDraftGesture(layerId, nodeId);
    const createGesture = mapEffectGesture(gestures.parameter('stdDevX'), (next: number) => next);
    return <TooltipProvider><EffectDraftSlider createGesture={createGesture} label="Radius" max={100} min={0} step={1} value={10} /></TooltipProvider>;
  }
  function OpacityHost({ layerId }: { layerId: string }) {
    useGlobalKeymap(null, dialogs);
    return <TooltipProvider><LayerOpacityControl label="Opacity" layerId={layerId} mixed={false} tooltip="Opacity" value={50} /></TooltipProvider>;
  }
  const openDoc = () => {
    act(() => {
      useEditorStore.getState().newDocument(20, 20, 'transparent');
      useEditorStore.getState().addEffectToActiveLayer('gaussian-blur');
    });
    const state = useEditorStore.getState();
    return { layerId: state.activeLayerId!, nodeId: state.document!.layers.find(l => l.id === state.activeLayerId)!.effects[0]!.id, depth: state.history.undoStack.length };
  };

  it('a held arrow plus Cmd+Z on EffectDraftSlider keeps the draft open and adds no history entry', () => {
    const { layerId, nodeId, depth } = openDoc();
    render(<EffectHost layerId={layerId} nodeId={nodeId} />);
    const thumb = screen.getByRole('slider');
    thumb.focus();
    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    expect(useEditorStore.getState().effectDraft?.phase).toBe('active');

    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });

    expect(useEditorStore.getState().effectDraft?.phase).toBe('active');
    expect(useEditorStore.getState().history.undoStack.length).toBe(depth);
  });

  it('a held arrow plus Cmd+Z on LayerOpacityControl keeps the draft open and adds no history entry', () => {
    const { layerId, depth } = openDoc();
    render(<OpacityHost layerId={layerId} />);
    const thumb = screen.getByRole('slider');
    thumb.focus();
    fireEvent.keyDown(thumb, { key: 'ArrowLeft' });
    expect(useEditorStore.getState().opacityDraft).not.toBeNull();

    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });

    expect(useEditorStore.getState().opacityDraft).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack.length).toBe(depth);
  });
});

// Review round 1, findings 2 to 4.
describe('kit Slider gesture bookkeeping', () => {
  it('lets NumLock-off navigation keys (key ArrowRight, code Numpad6) move the slider, and still blocks a real numpad digit', () => {
    const onChange = vi.fn();
    useEditorStore.setState({ hubOpen: false });
    render(<Harness onChange={onChange} />);
    const thumb = screen.getByRole('slider');
    thumb.focus();
    const { seen, stop } = windowKeys();

    fireEvent.keyDown(thumb, { key: 'ArrowRight', code: 'Numpad6' });
    fireEvent.keyDown(thumb, { key: '6', code: 'Numpad6' });
    stop();

    expect(onChange).toHaveBeenCalledWith(51);
    expect(seen).toEqual(['ArrowRight']);
  });

  it('keeps Cmd+Z blocked while any step key is still held', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    render(<Harness />);
    const thumb = screen.getByRole('slider');
    thumb.focus();

    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    fireEvent.keyDown(thumb, { key: 'ArrowUp' });
    fireEvent.keyUp(thumb, { key: 'ArrowRight' });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });
    expect(undo).not.toHaveBeenCalled();

    fireEvent.keyUp(thumb, { key: 'ArrowUp' });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it.each(['pointerCancel', 'lostPointerCapture'] as const)('ends the drag on %s so Cmd+Z undoes again', (ending) => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    render(<Harness />);
    const thumb = screen.getByRole('slider');
    const root = thumb.parentElement as HTMLElement;

    fireEvent.pointerDown(root, { button: 0, clientX: 10, clientY: 0, pointerId: 1 });
    fireEvent[ending](root, { pointerId: 1 });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });

    expect(undo).toHaveBeenCalledTimes(1);
  });
});
