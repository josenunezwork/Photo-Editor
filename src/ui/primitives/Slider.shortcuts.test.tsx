// @vitest-environment jsdom
//
// A native range input kept editor shortcuts off itself (it is a text-entry-like target) and Cmd/Ctrl+Z/Y never reached
// document undo from it. The kit thumb is a span, so the Slider root owns the same keyboard boundary. These tests run the
// real useGlobalKeymap against a focused thumb.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useGlobalKeymap } from '@/lib/shell/keymap';
import { useEditorStore } from '@/state/editorStore';

import { Slider } from './Slider';
import { TooltipProvider } from './Tooltip';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});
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
const restore = { hubOpen: initial.hubOpen, redo: initial.redo, setActiveTool: initial.setActiveTool, undo: initial.undo };

afterEach(() => {
  cleanup();
  useEditorStore.setState(restore);
});

describe('kit Slider keyboard ownership', () => {
  it('keeps single-key editor shortcuts off a focused thumb', () => {
    const setActiveTool = vi.fn();
    useEditorStore.setState({ hubOpen: false, setActiveTool });
    render(<Harness />);
    const thumb = screen.getByRole('slider');
    thumb.focus();

    for (const key of ['b', 'v', 'g']) fireEvent.keyDown(thumb, { key });

    expect(setActiveTool).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(thumb);
  });

  it('keeps Cmd/Ctrl+Z, Cmd+Shift+Z and Ctrl+Y away from document undo and redo', () => {
    const undo = vi.fn();
    const redo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo, redo });
    render(<Harness />);
    const thumb = screen.getByRole('slider');

    fireEvent.keyDown(thumb, { key: 'z', metaKey: true });
    fireEvent.keyDown(thumb, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(thumb, { key: 'z', metaKey: true, shiftKey: true });
    fireEvent.keyDown(thumb, { key: 'y', ctrlKey: true });

    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
  });

  it('still undoes from outside the slider (the keymap is live)', () => {
    const undo = vi.fn();
    useEditorStore.setState({ hubOpen: false, undo });
    render(<Harness />);

    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });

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
