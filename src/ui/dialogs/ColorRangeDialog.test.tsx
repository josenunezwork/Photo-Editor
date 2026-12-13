// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ColorRangeSettings } from '@/lib/color/colorRange';
import { TooltipProvider } from '@/ui/primitives';

import { ColorRangeDialog } from './ColorRangeDialog';
import { COLOR_RANGE_COPY } from './colorRangeDialogCopy';

afterEach(cleanup);

const SETTINGS: ColorRangeSettings = { antialias: true, color: '#ff0000', criterion: 'composite', feather: 4, mode: 'replace', threshold: 32 };

function renderDialog({ documentWidth = 800 as number | null, onSettingsChange = vi.fn(), onSubmit = vi.fn() } = {}) {
  render(<TooltipProvider><ColorRangeDialog documentHeight={documentWidth === null ? null : 600} documentWidth={documentWidth}
    onOpenChange={vi.fn()} onSettingsChange={onSettingsChange} onSubmit={onSubmit} open
    previewBounds={{ x: 0, y: 0, w: 40, h: 30 }} settings={SETTINGS} /></TooltipProvider>);
  return { dialog: screen.getByRole('dialog'), onSettingsChange };
}

it('keeps its controls and drops the result-guide box that restated them', () => {
  renderDialog();
  expect(screen.getByRole('button', { name: 'Select Colors' })).toBeTruthy();
  expect(screen.getByLabelText('Color range reference color')).toBeTruthy();
  expect(screen.queryByText('Color range result guide')).toBeNull();
  expect(screen.getByRole('dialog').querySelector('[data-color-range-summary]')).toBeNull();
});

it('describes itself in plain words, without "merged image"', () => {
  const { dialog } = renderDialog();
  expect(dialog.textContent).toContain(COLOR_RANGE_COPY.description);
  expect(dialog.textContent).not.toMatch(/merged image/i);
});

describe('Threshold and Feather', () => {
  it('sit on the 88 px label grid as a slider plus a number field, Feather in px', () => {
    const { dialog } = renderDialog();
    for (const [name, value, unit] of [['Threshold', 32, ''], ['Feather', 4, 'px']] as const) {
      const slider = screen.getByRole('slider', { name });
      const field = screen.getByRole('spinbutton', { name }) as HTMLInputElement;
      expect(slider.getAttribute('aria-valuenow')).toBe(String(value));
      expect(field.value).toBe(String(value));
      const row = field.closest('.grid-cols-\\[88px_1fr\\]');
      expect(row).not.toBeNull();
      expect(row?.contains(slider)).toBe(true);
      expect(row?.firstElementChild?.textContent).toBe(name);
      expect(row?.lastElementChild?.lastElementChild?.textContent).toBe(unit);
    }
    // Every row of settings shares the one label grid.
    expect(dialog.querySelectorAll('form > .grid-cols-\\[88px_1fr\\]').length).toBe(6);
  });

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

describe('disabled action', () => {
  it('says why Select Colors is unavailable with no photo open', () => {
    const { dialog } = renderDialog({ documentWidth: null });
    const action = screen.getByRole('button', { name: 'Select Colors' });
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(action.getAttribute('title')).toBe(COLOR_RANGE_COPY.noDocumentReason);
    expect(document.getElementById(action.getAttribute('aria-describedby')!)?.textContent).toBe(COLOR_RANGE_COPY.noDocumentReason);
    expect(dialog.querySelectorAll('[data-color-range-disabled-reason]').length).toBe(1);
  });

  it('shows no reason while a photo is open', () => {
    const { dialog } = renderDialog();
    const action = screen.getByRole('button', { name: 'Select Colors' }) as HTMLButtonElement;
    expect(action.disabled).toBe(false);
    expect(action.getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByText(COLOR_RANGE_COPY.noDocumentReason)).toBeNull();
    expect(dialog.querySelector('[data-color-range-disabled-reason]')).toBeNull();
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
