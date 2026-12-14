// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskCropDraftOverlay } from './AskCropDraftOverlay';

let workspace: HTMLDivElement;
const crop = {
  kind: 'crop' as const,
  leftPixels: 100,
  topPixels: 100,
  rightPixels: 600,
  bottomPixels: 600,
  aspectWidth: 1,
  aspectHeight: 1,
};

beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  act(() =>
    useEditorStore.setState({
      document: createBlankDocument(1200, 1800, 'Portrait'),
      viewport: { zoom: 0.5, panX: 20, panY: 30 },
      canvasSize: { width: 1000, height: 1000, dpr: 1 },
    }),
  );
});

afterEach(() => {
  cleanup();
  workspace.remove();
  act(() => useEditorStore.setState({ document: null }));
});

function frame(): HTMLElement {
  return document.querySelector<HTMLElement>('[data-ask-crop-frame]')!;
}

describe('AskCropDraftOverlay refused moves', () => {
  it('keeps the frame put when the host refuses an arrow-key move', () => {
    const onReposition = vi.fn(() => false);
    render(<AskCropDraftOverlay crop={crop as never} onReposition={onReposition} />);
    const before = frame().getAttribute('data-ask-crop-x');
    fireEvent.keyDown(frame(), { key: 'ArrowRight' });
    expect(onReposition).toHaveBeenCalledTimes(1);
    expect(frame().getAttribute('data-ask-crop-x')).toBe(before);
  });

  it('moves the frame when the host accepts', () => {
    render(<AskCropDraftOverlay crop={crop as never} onReposition={() => true} />);
    const before = Number(frame().getAttribute('data-ask-crop-x'));
    fireEvent.keyDown(frame(), { key: 'ArrowRight' });
    expect(Number(frame().getAttribute('data-ask-crop-x'))).toBe(before + 10);
  });

  it('snaps a refused drag back to the committed position', () => {
    render(<AskCropDraftOverlay crop={crop as never} onReposition={() => false} />);
    const before = frame().getAttribute('data-ask-crop-x');
    fireEvent.pointerDown(frame(), { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(frame(), { pointerId: 1, clientX: 140, clientY: 100 });
    fireEvent.pointerUp(frame(), { pointerId: 1, clientX: 140, clientY: 100 });
    expect(frame().getAttribute('data-ask-crop-x')).toBe(before);
  });
});
