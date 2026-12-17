// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskCropDraftOverlay } from './AskCropDraftOverlay';
import { cropSizeReadout } from './askCropDraftCopy';

let workspace: HTMLDivElement;

const crop = { leftPixels: 0, topPixels: 150, rightPixels: 0, bottomPixels: 150, aspectWidth: 4, aspectHeight: 5 } as never;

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
  vi.restoreAllMocks();
  act(() => useEditorStore.setState({ document: null }));
});

const frame = () => workspace.querySelector<HTMLButtonElement>('[data-ask-crop-frame="true"]')!;
const thirds = () => workspace.querySelector<SVGGElement>('[data-ask-crop-thirds="true"]')!;

describe('AskCropDraftOverlay move grip and size readout', () => {
  it('formats the readout with a multiplication sign', () => {
    expect(cropSizeReadout(1200.4, 1199.6)).toBe('1200 × 1200 px');
  });

  it('draws the grip only when the frame is movable and large enough', () => {
    const { rerender } = render(<AskCropDraftOverlay crop={crop} onReposition={() => true} />);
    expect(workspace.querySelector('[data-ask-crop-grip]')).not.toBeNull();
    rerender(<AskCropDraftOverlay crop={crop} />);
    expect(workspace.querySelector('[data-ask-crop-grip]')).toBeNull();
    rerender(<AskCropDraftOverlay crop={crop} onReposition={() => true} disabled />);
    expect(workspace.querySelector('[data-ask-crop-grip]')).toBeNull();
    act(() => useEditorStore.setState({ viewport: { zoom: 0.02, panX: 20, panY: 30 } }));
    rerender(<AskCropDraftOverlay crop={crop} onReposition={() => true} />);
    expect(workspace.querySelector('[data-ask-crop-grip]')).toBeNull();
  });

  it('fades the grip in on hover and brightens the thirds while dragging, with a size readout', () => {
    render(<AskCropDraftOverlay crop={crop} onReposition={() => true} />);
    const grip = () => workspace.querySelector<SVGGElement>('[data-ask-crop-grip]')!;
    expect(grip().style.opacity).toBe('0');
    expect(thirds().style.strokeOpacity).toBe('0.18');
    expect(workspace.querySelector('[data-ask-crop-readout]')).toBeNull();
    fireEvent.pointerEnter(frame());
    expect(grip().style.opacity).toBe('1');
    expect(thirds().style.strokeOpacity).toBe('0.28');
    fireEvent(frame(), new MouseEvent('pointerdown', { button: 0, clientX: 200, clientY: 200, bubbles: true }));
    expect(grip().style.opacity).toBe('0.6');
    expect(thirds().style.strokeOpacity).toBe('0.55');
    const readout = workspace.querySelector('[data-ask-crop-readout]');
    expect(readout?.textContent).toBe('1200 × 1500 px');
    expect(readout?.getAttribute('aria-hidden')).toBe('true');
    fireEvent(frame(), new MouseEvent('pointerup', { button: 0, clientX: 200, clientY: 200, bubbles: true }));
    expect(workspace.querySelector('[data-ask-crop-readout]')).toBeNull();
  });

  it('shows the readout briefly after an Arrow key move', () => {
    vi.useFakeTimers();
    try {
      render(<AskCropDraftOverlay crop={crop} onReposition={() => true} />);
      fireEvent.keyDown(frame(), { key: 'ArrowUp' });
      expect(workspace.querySelector('[data-ask-crop-readout]')).not.toBeNull();
      act(() => { vi.advanceTimersByTime(950); });
      expect(workspace.querySelector('[data-ask-crop-readout]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
