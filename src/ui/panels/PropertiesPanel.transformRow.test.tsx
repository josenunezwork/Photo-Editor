// @vitest-environment jsdom
/**
 * The layer transform row reads -90 / Reset / +90. Reset is words only: a second RotateCcw
 * beside "-90" made it look like another rotate-left button.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    clearRect: () => {},
    fillStyle: '#000000',
    fillText: () => {},
    font: '',
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(1, width * height * 4)),
    }),
    measureText: (text: string) => ({ width: text.length * 8 }),
    textAlign: 'left',
    textBaseline: 'top',
  };
  HTMLCanvasElement.prototype.getContext =
    (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

let restoreCanvas: (() => void) | null = null;

beforeEach(() => {
  restoreCanvas = stubCanvas2D();
});

afterEach(() => {
  cleanup();
  restoreCanvas?.();
  restoreCanvas = null;
});

describe('layer transform row icons', () => {
  it('draws an icon on -90 and +90 but none on Reset', () => {
    useEditorStore.getState().newDocument(120, 60, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Headline' });
    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Position & transform|^Position on canvas|^Canvas position/ }));
    const left = screen.getByRole('button', { name: 'Rotate layer left 90 degrees' });
    const reset = screen.getByRole('button', { name: 'Reset layer transform' });
    const right = screen.getByRole('button', { name: 'Rotate layer right 90 degrees' });

    expect(left.querySelector('svg')).not.toBeNull();
    expect(right.querySelector('svg')).not.toBeNull();
    expect(reset.querySelector('svg')).toBeNull();
    expect(reset.textContent).toBe('Reset');
  });
});
