// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type ColorRangeSettings } from '@/lib/color/colorRange';
import { createSelectionFromNormalizedMask, type Selection, type SelectionBounds } from '@/model/Selection';
import { TooltipProvider } from '@/ui/primitives';

import { ColorRangeDialog } from './ColorRangeDialog';

afterEach(cleanup);

const SETTINGS: ColorRangeSettings = { antialias: true, color: '#ff0000', criterion: 'composite', feather: 4, mode: 'replace', threshold: 32 };

function renderDialog({
  documentName = 'studio-ceramic' as string | null,
  documentWidth = 800 as number | null,
  onSettingsChange = vi.fn(),
  onShowOverlayChange,
  onSubmit = vi.fn(),
  previewBounds = { x: 0, y: 0, w: 40, h: 30 } as SelectionBounds | null,
  previewReady = false,
  previewSelection = null as Selection | null,
  settings = SETTINGS,
  showOverlay,
}: {
  documentName?: string | null;
  documentWidth?: number | null;
  onSettingsChange?: ReturnType<typeof vi.fn>;
  onShowOverlayChange?: (show: boolean) => void;
  onSubmit?: ReturnType<typeof vi.fn>;
  previewBounds?: SelectionBounds | null;
  previewReady?: boolean;
  previewSelection?: Selection | null;
  settings?: ColorRangeSettings;
  showOverlay?: boolean;
} = {}) {
  render(
    <TooltipProvider>
      <ColorRangeDialog
        documentHeight={documentWidth === null ? null : 600}
        documentName={documentWidth === null ? null : documentName}
        documentWidth={documentWidth}
        onOpenChange={vi.fn()}
        onSettingsChange={onSettingsChange}
        onShowOverlayChange={onShowOverlayChange}
        onSubmit={onSubmit}
        open
        previewBounds={previewBounds}
        previewReady={previewReady}
        previewSelection={previewSelection}
        settings={settings}
        showOverlay={showOverlay}
      />
    </TooltipProvider>,
  );
  return { dialog: screen.getByRole('dialog'), onSettingsChange };
}

it('keeps its controls and drops the result-guide box that restated them', () => {
  const { dialog } = renderDialog();
  expect(screen.getByRole('button', { name: 'Select Colors' })).toBeTruthy();
  expect(screen.getByLabelText('Color range reference color')).toBeTruthy();
  expect(screen.queryByText('Color range result guide')).toBeNull();
  expect(dialog.querySelector('[data-color-range-summary]')).toBeNull();
  expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
  expect(dialog.textContent).toContain('studio-ceramic · 800 × 600 · all visible layers');
});

describe('Match preview', () => {

  it('estimates pixel coverage from an in-memory Selection mask without extra worker work', () => {
    const mask = new Float32Array(16 * 8);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        mask[y * 16 + x] = 1;
      }
    }
    const selection = createSelectionFromNormalizedMask(16, 8, mask, 0, { x: 0, y: 0, w: 8, h: 8 });
    const { dialog } = renderDialog({
      documentWidth: 16,
      previewBounds: selection.bounds,
      previewReady: true,
      previewSelection: selection,
    });
    const preview = dialog.querySelector('[data-color-range-preview]');
    expect(preview?.textContent).toContain('50% of canvas');
    expect(preview?.textContent).toContain('8 × 8 px');
  });

  it('reports when a resolved preview matches no pixels', () => {
    const { dialog } = renderDialog({ previewBounds: null, previewReady: true, previewSelection: null });
    const preview = dialog.querySelector('[data-color-range-preview]');
    expect(preview?.querySelector('[data-color-range-preview-thumb="empty"]')).not.toBeNull();
    expect(preview?.textContent).toContain('No matching pixels');
  });
});

describe('Threshold and Feather', () => {

  it('moves each setting from its slider', () => {
    const { onSettingsChange } = renderDialog();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Threshold' }), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Feather' }), { key: 'ArrowLeft' });
    expect(onSettingsChange).toHaveBeenNthCalledWith(1, { threshold: 33 });
    expect(onSettingsChange).toHaveBeenNthCalledWith(2, { feather: 3 });
  });

  it('opens with focus in the Threshold field', () => {
    renderDialog();
    expect(document.activeElement).toBe(screen.getByRole('spinbutton', { name: 'Threshold' }));
  });
});

it('does not run Select Colors from the unavailable action or a submitted form', () => {
  const onSubmit = vi.fn();
  renderDialog({ documentWidth: null, onSubmit });
  const action = screen.getByRole('button', { name: 'Select Colors' }) as HTMLButtonElement;
  fireEvent.click(action);
  fireEvent.submit(action.form!);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('runs Select Colors for a fractional Threshold the field steps past by whole numbers', () => {
  const onSubmit = vi.fn();
  renderDialog({ onSubmit, settings: { ...SETTINGS, threshold: 32.1 } });
  const field = screen.getByRole('spinbutton', { name: 'Threshold' }) as HTMLInputElement;
  expect(field.validity.stepMismatch).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Select Colors' }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

describe('Feel: value bubbles, combine segments, overlay well', () => {

  it('toggles the selection overlay on the preview well without touching the settings', () => {
    const { dialog, onSettingsChange } = renderDialog();
    const toggle = screen.getByRole('button', { name: 'Selection overlay' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(dialog.querySelector('[data-color-range-overlay="on"]')).not.toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(dialog.querySelector('[data-color-range-overlay="off"]')).not.toBeNull();
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  it('delegates overlay visibility to controlled props when supplied by the host', () => {
    const onShowOverlayChange = vi.fn();
    const { dialog, onSettingsChange } = renderDialog({ showOverlay: false, onShowOverlayChange });
    const toggle = screen.getByRole('button', { name: 'Selection overlay' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(dialog.querySelector('[data-color-range-overlay="off"]')).not.toBeNull();
    fireEvent.click(toggle);
    expect(onShowOverlayChange).toHaveBeenCalledWith(true);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(onSettingsChange).not.toHaveBeenCalled();
  });
});
