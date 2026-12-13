// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { photoActionParamLabel } from '@/lib/wholeLayerFilterCopy';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { TooltipProvider } from '@/ui/primitives';

import { PhotoActionDialog } from './PhotoActionDialog';

afterEach(cleanup);

function renderDialog(method: string, values: EditorCommandParameters, onValuesChange = vi.fn()) {
  render(
    <TooltipProvider>
      <PhotoActionDialog
        label="Filter"
        method={method}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
        onValuesChange={onValuesChange}
        open
        values={values}
      />
    </TooltipProvider>,
  );
  return onValuesChange;
}

describe('PhotoActionDialog', () => {
  it('labels every control in plain words for every filter, never with the camelCase name', () => {
    let sliders = 0;
    for (const [method, table] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      if (table.params.length === 0) continue;
      renderDialog(method, table.defaults);
      for (const spec of table.params) {
        if (spec.kind !== 'number') continue;
        const label = photoActionParamLabel(method, spec.name);
        expect(label, `${method}.${spec.name}`).not.toBe(spec.name);
        expect(screen.getByRole('slider', { name: label })).toBeTruthy();
        expect(screen.getByRole('spinbutton', { name: `${label} value` })).toBeTruthy();
        sliders += 1;
      }
      cleanup();
    }
    expect(sliders).toBe(51);
  });

  it('shows enum options capitalised', () => {
    renderDialog('pixelSortImage', WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults);
    expect(screen.getByRole('radio', { name: 'Horizontal' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Vertical' })).toBeTruthy();
  });

  it('sets a value typed into a number field', () => {
    const onValuesChange = renderDialog('adaptiveEqualize', { tiles: 8, clipLimit: 2.5 });
    const field = screen.getByRole('spinbutton', { name: 'Tiles value' });
    fireEvent.change(field, { target: { value: '5' } });
    fireEvent.blur(field);
    expect(onValuesChange).toHaveBeenCalledWith({ tiles: 5, clipLimit: 2.5 });
  });

  it('never sends a typed fraction to an integer parameter', () => {
    const onValuesChange = renderDialog('adaptiveEqualize', { tiles: 8, clipLimit: 2.5 });
    const field = screen.getByRole('spinbutton', { name: 'Tiles value' });
    fireEvent.change(field, { target: { value: '5.6' } });
    fireEvent.blur(field);
    expect(onValuesChange).toHaveBeenCalledWith({ tiles: 6, clipLimit: 2.5 });
  });

  it('disables Reset at defaults and enables it once a value moves', () => {
    renderDialog('surfaceBlur', { radius: 4, rangeSigma: 30 });
    expect(screen.getByRole('button', { name: 'Reset to defaults' }).getAttribute('aria-disabled')).toBe('true');
    cleanup();

    const onValuesChange = renderDialog('surfaceBlur', { radius: 6, rangeSigma: 30 });
    const reset = screen.getByRole('button', { name: 'Reset to defaults' });
    expect(reset.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(reset);
    expect(onValuesChange).toHaveBeenCalledWith({ radius: 4, rangeSigma: 30 });
  });

  it('shows the History entry on one line with plain labels', () => {
    renderDialog('pixelSortImage', { direction: 'horizontal', low: 60, high: 200, ascending: false });
    expect(screen.getByText('Filter (Ascending off)')).toBeTruthy();
  });
});
