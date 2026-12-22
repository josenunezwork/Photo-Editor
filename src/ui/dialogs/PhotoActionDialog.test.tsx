// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { photoActionParamLabel } from '@/lib/wholeLayerFilterCopy';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { PhotoActionDialog } from './PhotoActionDialog';
import { forgetPhotoActionValues } from './photoActionSessionMemory';

afterEach(() => {
  cleanup();
  forgetPhotoActionValues();
  useEditorStore.setState({ document: null });
});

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
    let seeds = 0;
    for (const [method, table] of Object.entries(WHOLE_LAYER_FILTER_PARAMS)) {
      if (table.params.length === 0) continue;
      renderDialog(method, table.defaults);
      for (const spec of table.params) {
        if (spec.kind !== 'number') continue;
        const label = photoActionParamLabel(method, spec.name);
        expect(label, `${method}.${spec.name}`).not.toBe(spec.name);
        // A seed is a typeable figure with a dice and a lock; every other number has a slider axis.
        if (spec.name === 'seed') seeds += 1;
        else { expect(screen.getByRole('slider', { name: label })).toBeTruthy(); sliders += 1; }
        expect(screen.getByRole('spinbutton', { name: `${label} value` })).toBeTruthy();
      }
      cleanup();
    }
    expect(sliders).toBe(49);
    expect(seeds).toBe(2);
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
    expect(screen.getByRole('button', { name: 'Reset' }).getAttribute('aria-disabled')).toBe('true');
    cleanup();

    const onValuesChange = renderDialog('surfaceBlur', { radius: 6, rangeSigma: 30 });
    const reset = screen.getByRole('button', { name: 'Reset' });
    expect(reset.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(reset);
    expect(onValuesChange).toHaveBeenCalledWith({ radius: 4, rangeSigma: 30 });
  });

  it('shows a 0-1 parameter as a whole percent', () => {
    renderDialog('dehazeImage', { patchRadius: 7, omega: 0.95, smoothRadius: 12 });
    expect(screen.getByRole('slider', { name: 'Haze removal' }).getAttribute('aria-valuetext')).toBe('95%');
    expect((screen.getByRole('spinbutton', { name: 'Haze removal value' }) as HTMLInputElement).value).toBe('95');
  });

  it('stores a typed percent as the fraction the filter reads', () => {
    const onValuesChange = renderDialog('dehazeImage', { patchRadius: 7, omega: 0.95, smoothRadius: 12 });
    const field = screen.getByRole('spinbutton', { name: 'Haze removal value' });
    fireEvent.change(field, { target: { value: '80' } });
    fireEvent.blur(field);
    expect(onValuesChange).toHaveBeenCalledWith({ patchRadius: 7, omega: 0.8, smoothRadius: 12 });
  });

  it('names the unit after the number field', () => {
    renderDialog('surfaceBlur', { radius: 4, rangeSigma: 30 });
    expect(screen.getByRole('slider', { name: 'Radius' }).getAttribute('aria-valuetext')).toBe('4 px');
    expect(screen.queryByTestId('photo-action-unit-rangeSigma')).toBeNull();
    cleanup();
    renderDialog('halftoneImage', { cellSize: 6 });
    expect(screen.getByTestId('photo-action-unit-cellSize').textContent).toBe('px');
    cleanup();
    renderDialog('dehazeImage', { patchRadius: 7, omega: 0.95, smoothRadius: 12 });
    expect(screen.getByTestId('photo-action-unit-omega').textContent).toBe('%');
  });

  it('wraps long labels instead of clipping them', () => {
    renderDialog('retinexImage', WHOLE_LAYER_FILTER_PARAMS.retinexImage.defaults);
    const label = screen.getByText('Color restoration');
    expect(label.className).not.toContain('truncate');
  });

  it('heads the dialog with the title prop and leaves the label for History', () => {
    render(
      <TooltipProvider>
        <PhotoActionDialog
          label="Adaptive Equalize (CLAHE)"
          method="dehazeImage"
          onOpenChange={vi.fn()}
          onSubmit={vi.fn()}
          onValuesChange={vi.fn()}
          open
          title="Local Contrast"
          values={{ patchRadius: 7, omega: 0.8, smoothRadius: 12 }}
        />
      </TooltipProvider>,
    );
    expect(screen.getByRole('dialog', { name: 'Local Contrast' })).toBeTruthy();
    expect(screen.queryByText('Details')).toBeNull();
  });

  it('names the layer in the subtitle, drops the Settings caption and puts a text Reset first in the footer', () => {
    const layer = createRasterLayer({ name: 'Product shot', width: 10, height: 10 });
    useEditorStore.setState({ document: createDocument({ name: 'a-very-long-file-name-that-used-to-crowd-out-the-subtitle', width: 10, height: 10, layers: [layer], activeLayerId: layer.id }) });
    renderDialog('surfaceBlur', { radius: 6, rangeSigma: 30 });
    expect(screen.getByText('Layer “Product shot”')).toBeTruthy();
    expect(screen.queryByText('a-very-long-file-name', { exact: false })).toBeNull();
    expect(screen.queryByText('Settings')).toBeNull();
    const reset = screen.getByRole('button', { name: 'Reset' });
    const footerButtons = [...reset.parentElement!.querySelectorAll('button')].map((button) => button.textContent);
    expect(footerButtons).toEqual(['Reset', 'Cancel', 'Apply Filter']);
    expect(reset.className).toContain('mr-auto');
  });

  it('says the one consequence outright, with no Details disclosure', () => {
    renderDialog('pixelSortImage', WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults);
    expect(screen.getByText("Changes this layer's pixels. Undo once to put them back.")).toBeTruthy();
    expect(screen.getByRole('dialog').querySelector('details')).toBeNull();
    expect(screen.queryByText('Changes only the selected part of this layer', { exact: false })).toBeNull();
  });

  it('says whether an active selection limits the filter', () => {
    const layer = createRasterLayer({ name: 'L', width: 10, height: 10 });
    const selection = { id: 's', width: 10, height: 10, data: new Float32Array(100).fill(1), bounds: { x: 0, y: 0, w: 10, h: 10 } } as Selection;
    useEditorStore.setState({ document: { ...createDocument({ name: 'D', width: 10, height: 10, layers: [layer], activeLayerId: layer.id }), selection } });
    renderDialog('surfaceBlur', WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults);
    expect(screen.getByText('Changes only the selected part of this layer. Undo once to put it back.')).toBeTruthy();
    expect(screen.queryByText("Changes this layer's pixels", { exact: false })).toBeNull();
    cleanup();
    renderDialog('quantizeColors', WHOLE_LAYER_FILTER_PARAMS.quantizeColors.defaults);
    expect(screen.getByText('Changes the whole layer, not just the selection. Undo once to put it back.')).toBeTruthy();
  });

  it('renders the dialog icon tile, subtitle and content-sized toggle rows', () => {
    renderDialog('pixelSortImage', WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults);
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(screen.getByText('No layer selected')).toBeTruthy();

    // Both Direction and Ascending segmented groups sit in flex rows so they size to their content.
    const directionGroup = screen.getByRole('radiogroup', { name: 'Direction' });
    const ascendingGroup = screen.getByRole('radiogroup', { name: 'Ascending' });
    expect(directionGroup.parentElement?.className).toContain('flex');
    expect(directionGroup.parentElement?.className).not.toContain('grid-cols-');
    expect(ascendingGroup.parentElement?.className).toContain('flex');
    expect(ascendingGroup.parentElement?.className).not.toContain('grid-cols-');
  });

  it('submits via the pinned footer Apply Filter button and cancels via Cancel', () => {
    const onSubmit = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <TooltipProvider>
        <PhotoActionDialog
          label="Pixel Sort"
          method="pixelSortImage"
          onOpenChange={onOpenChange}
          onSubmit={onSubmit}
          onValuesChange={vi.fn()}
          open
          values={WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Apply Filter' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('applies on Enter from the slider it opens on, once, and never from a held or modified Enter', () => {
    const onSubmit = vi.fn();
    render(
      <TooltipProvider>
        <PhotoActionDialog label="Surface Blur" method="surfaceBlur" onOpenChange={vi.fn()} onSubmit={onSubmit} onValuesChange={vi.fn()} open values={{ radius: 4, rangeSigma: 30 }} />
      </TooltipProvider>,
    );
    const radius = screen.getByRole('slider', { name: 'Radius' });
    // The Enter that chose the menu item may still be held down when the dialog takes focus.
    fireEvent.keyDown(radius, { key: 'Enter', repeat: true });
    fireEvent.keyDown(radius, { key: 'Enter', metaKey: true });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Reset' }), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(radius, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('says the filter works on the layer and not on the mask being edited', () => {
    const layer = { ...createRasterLayer({ name: 'Product shot', width: 10, height: 10 }), hasMask: true };
    useEditorStore.setState({ document: createDocument({ name: 'D', width: 10, height: 10, layers: [layer], activeLayerId: layer.id }), activeEditTarget: { kind: 'mask', layerId: layer.id } });
    renderDialog('surfaceBlur', { radius: 6, rangeSigma: 30 });
    expect(screen.getByText('Layer “Product shot” (not its mask)')).toBeTruthy();
    useEditorStore.setState({ activeEditTarget: null });
  });

  it('applies a typed decimal on a float parameter whose slider steps by whole numbers', () => {
    const onSubmit = vi.fn();
    render(
      <TooltipProvider>
        <PhotoActionDialog label="Surface Blur" method="surfaceBlur" onOpenChange={vi.fn()} onSubmit={onSubmit} onValuesChange={vi.fn()} open values={{ radius: 4, rangeSigma: 30.5 }} />
      </TooltipProvider>,
    );
    const field = screen.getByRole('spinbutton', { name: 'Edge threshold value' }) as HTMLInputElement;
    // The field steps by 1, so the browser calls 30.5 a step mismatch; that must not block Apply Filter.
    expect(field.value).toBe('30.5');
    expect(field.validity.stepMismatch).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Apply Filter' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('keeps an integer parameter whole when its control is fine-stepped with Alt', () => {
    const onValuesChange = renderDialog('surfaceBlur', { radius: 4, rangeSigma: 30 });
    const radius = screen.getByRole('slider', { name: 'Radius' });
    fireEvent.keyDown(radius, { key: 'ArrowUp', altKey: true });
    expect(onValuesChange).toHaveBeenCalled();
    for (const [values] of onValuesChange.mock.calls as [EditorCommandParameters][]) {
      expect(Number.isInteger(values.radius)).toBe(true);
    }
  });

  it('resets a slider parameter to its default on thumb double-click', () => {
    const onValuesChange = renderDialog('surfaceBlur', { radius: 6, rangeSigma: 30 });
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Radius' }));
    expect(onValuesChange).toHaveBeenCalledWith({ radius: 4, rangeSigma: 30 });
  });

  it('resets a number row from its name, as the radius row does, and still opens on the first control', () => {
    const onValuesChange = renderDialog('cannyEdges', { sigma: 3, highPercentile: 0.9, lowRatio: 0.4 });
    expect(document.activeElement).toBe(screen.getByRole('slider', { name: 'Edge threshold' }));
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Reset Edge threshold' }));
    expect(onValuesChange).toHaveBeenLastCalledWith({ sigma: 3, highPercentile: 0.7, lowRatio: 0.4 });
    cleanup();
    renderDialog('pixelSortImage', WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults);
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Horizontal' }));
  });

  it('draws every number as one name, field and track, and a seed with the seed control', () => {
    for (const [method, label] of [['surfaceBlur', 'Radius'], ['medianDenoise', 'Radius'], ['generateNormalMap', 'Strength'], ['tvDenoise', 'Strength']] as const) {
      renderDialog(method, WHOLE_LAYER_FILTER_PARAMS[method].defaults);
      expect(screen.getByRole('slider', { name: label }).closest('[data-radius-glyph]'), method).toBeNull();
      expect(screen.getByRole('dialog').querySelectorAll('[data-slider-track]'), method).toHaveLength(WHOLE_LAYER_FILTER_PARAMS[method].params.length);
      cleanup();
    }
    renderDialog('lowPolyImage', WHOLE_LAYER_FILTER_PARAMS.lowPolyImage.defaults);
    expect(screen.getByRole('group', { name: 'Seed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Roll a new seed' })).toBeTruthy();
  });

  it('gives small values room on a wide track, and leaves the value and the keys alone', () => {
    const colors = () => screen.getByRole('slider', { name: 'Colors' });
    const trackShare = () => Number.parseFloat(screen.getByRole('dialog').querySelector<HTMLElement>('[data-slider-range]')!.style.right);
    const onValuesChange = renderDialog('quantizeColors', { colors: 16 });
    // 16 of 2-256 is 5.5% of an even track; here it sits near a quarter.
    expect(trackShare()).toBeLessThan(80);
    expect(colors().getAttribute('aria-valuenow')).toBe('16');
    expect(colors().getAttribute('aria-valuemax')).toBe('256');
    fireEvent.keyDown(colors(), { key: 'ArrowRight' });
    expect(onValuesChange).toHaveBeenLastCalledWith({ colors: 17 });
    cleanup();
    renderDialog('medianDenoise', { radius: 2 });
    expect(trackShare()).toBe(0);
  });

  it('keeps the Pixel Sort limits in order by taking the other one along', () => {
    const defaults = WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults;
    const onValuesChange = renderDialog('pixelSortImage', defaults);
    const type = (name: string, value: string) => {
      const field = screen.getByRole('spinbutton', { name });
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    };
    type('Dark limit value', '220');
    expect(onValuesChange).toHaveBeenLastCalledWith({ ...defaults, low: 220, high: 220 });
    type('Bright limit value', '30');
    expect(onValuesChange).toHaveBeenLastCalledWith({ ...defaults, low: 30, high: 30 });
    type('Bright limit value', '90');
    expect(onValuesChange).toHaveBeenLastCalledWith({ ...defaults, high: 90 });
  });

  it('puts the deciding setting first and passes after the rest', () => {
    const names = () => screen.getAllByRole('slider').map((slider) => slider.getAttribute('aria-label'));
    renderDialog('denoiseImage', WHOLE_LAYER_FILTER_PARAMS.denoiseImage.defaults);
    expect(names()).toEqual(['Strength', 'Patch radius', 'Search radius']);
    cleanup();
    renderDialog('anisotropicSmooth', WHOLE_LAYER_FILTER_PARAMS.anisotropicSmooth.defaults);
    expect(names()).toEqual(['Edge threshold', 'Step size', 'Passes']);
  });

  it('previews a radius key press through the dialog values and keeps the other values', () => {
    const onValuesChange = renderDialog('surfaceBlur', { radius: 4, rangeSigma: 30 });
    const radius = screen.getByRole('slider', { name: 'Radius' });
    fireEvent.keyDown(radius, { key: 'ArrowUp' });
    expect(onValuesChange).toHaveBeenLastCalledWith({ radius: 5, rangeSigma: 30 });
  });

  it.each([
    ['a held arrow key', (slider: HTMLElement) => { fireEvent.keyDown(slider, { key: 'ArrowRight' }); }, (slider: HTMLElement) => { fireEvent.keyUp(slider, { key: 'ArrowRight' }); }],
    ['a drag on its track', (slider: HTMLElement) => {
      const root = slider.parentElement!.parentElement!;
      root.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
      fireEvent.pointerDown(root, { button: 0, clientX: 50 });
      fireEvent.pointerMove(root, { clientX: 80 });
    }, (slider: HTMLElement) => {
      const root = slider.parentElement!.parentElement!;
      fireEvent.pointerMove(root, { clientX: 90 });
      fireEvent.pointerUp(root, { clientX: 90 });
    }],
  ])('puts a track value back on the first Escape during %s, and closes only on the second', (_name, move, release) => {
    vi.stubGlobal('PointerEvent', class extends MouseEvent { readonly pointerId = 1; });
    vi.stubGlobal('DOMRect', class { constructor(readonly left: number, readonly top: number, readonly width: number, readonly height: number) {} });
    // jsdom has no pointer capture, and Radix follows a drag only while the slider holds it.
    const proto = HTMLElement.prototype;
    const had = { has: proto.hasPointerCapture, release: proto.releasePointerCapture, set: proto.setPointerCapture };
    let captured = false;
    proto.setPointerCapture = () => { captured = true; };
    proto.hasPointerCapture = () => captured;
    proto.releasePointerCapture = () => { captured = false; };
    try {
      const onOpenChange = vi.fn();
      let latest: EditorCommandParameters = {};
      const Host = () => {
        const [values, setValues] = useState<EditorCommandParameters>({ radius: 4, rangeSigma: 30 });
        latest = values;
        return <TooltipProvider><PhotoActionDialog label="Filter" method="surfaceBlur" onOpenChange={onOpenChange} onSubmit={vi.fn()} onValuesChange={setValues} open values={values} /></TooltipProvider>;
      };
      render(<Host />);
      const undoSteps = useEditorStore.getState().history.undoStack.length;
      const radius = () => screen.getByRole('slider', { name: 'Radius' });
      move(radius());
      expect(latest.radius).not.toBe(4);
      fireEvent.keyDown(radius(), { key: 'Escape' });
      expect(latest).toEqual({ radius: 4, rangeSigma: 30 });
      expect(onOpenChange).not.toHaveBeenCalled();
      // The key is still down and repeating: a cancelled gesture stays cancelled until its release.
      fireEvent.keyDown(radius(), { key: 'ArrowRight', repeat: true });
      expect(latest).toEqual({ radius: 4, rangeSigma: 30 });
      release(radius());
      expect(latest).toEqual({ radius: 4, rangeSigma: 30 });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(undoSteps);
      fireEvent.keyDown(radius(), { key: 'Escape' });
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      Object.assign(proto, { hasPointerCapture: had.has, releasePointerCapture: had.release, setPointerCapture: had.set });
      vi.unstubAllGlobals();
    }
  });

  it('puts a value back when a drag on its name is cancelled with Escape', () => {
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      readonly pointerId = 1;
    });
    try {
      const onValuesChange = renderDialog('surfaceBlur', { radius: 4, rangeSigma: 30 });
      const name = screen.getByRole('button', { name: 'Reset Edge threshold' });
      fireEvent.pointerDown(name, { button: 0, clientX: 0 });
      fireEvent.pointerMove(name, { clientX: 40 });
      expect((onValuesChange.mock.calls.at(-1)?.[0] as EditorCommandParameters).rangeSigma).toBeGreaterThan(30);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onValuesChange).toHaveBeenLastCalledWith({ radius: 4, rangeSigma: 30 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sets a typed seed and rolls a new one through the dialog values', () => {
    const onValuesChange = renderDialog('lowPolyImage', { cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 1 });
    const field = screen.getByRole('spinbutton', { name: 'Seed value' });
    fireEvent.change(field, { target: { value: '77' } });
    fireEvent.blur(field);
    expect(onValuesChange).toHaveBeenLastCalledWith({ cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 77 });
    onValuesChange.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Roll a new seed' }));
    const rolled = onValuesChange.mock.calls.at(-1)?.[0] as EditorCommandParameters;
    expect(rolled.seed).not.toBe(1);
    expect(rolled.cellSize).toBe(40);
  });

  it('keeps a locked seed through Reset to defaults', () => {
    const onValuesChange = renderDialog('stippleImage', { density: 0.1, iterations: 3, dotRadius: 2, seed: 42 });
    fireEvent.click(screen.getByRole('button', { name: 'Lock seed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onValuesChange).toHaveBeenLastCalledWith({ density: 0.05, iterations: 6, dotRadius: 1.4, seed: 42 });
  });

  it('disables Apply Filter with an inline notice when selection misses a clippable filter layer, while keeping unclipped filters enabled', () => {
    const width = 40;
    const height = 20;
    const movedLayer = createRasterLayer({ name: 'Cutout', width, height, offset: { x: 40, y: 0 } });
    const data = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < 10; x += 1) data[y * width + x] = 1;
    }
    const selection: Selection = {
      id: 'sel-miss',
      width,
      height,
      data,
      bounds: { x: 0, y: 0, w: 10, h: height },
    } as Selection;
    useEditorStore.setState({
      document: {
        ...createDocument({
          name: 'Cutout photo',
          width,
          height,
          layers: [movedLayer],
          activeLayerId: movedLayer.id,
        }),
        selection,
      },
    });

    const onSubmitClipped = vi.fn();
    render(
      <TooltipProvider>
        <PhotoActionDialog
          label="Surface Blur"
          method="surfaceBlur"
          onOpenChange={vi.fn()}
          onSubmit={onSubmitClipped}
          onValuesChange={vi.fn()}
          open
          values={WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults}
        />
      </TooltipProvider>,
    );

    const notice = screen.getByRole('status');
    expect(notice.textContent).toBe('The active selection does not overlap this layer. Clear or move the selection to apply.');
    const applyClipped = screen.getByRole('button', { name: 'Apply Filter' }) as HTMLButtonElement;
    expect(applyClipped.disabled).toBe(true);
    expect(applyClipped.getAttribute('aria-describedby')).toBe(notice.id);
    fireEvent.click(applyClipped);
    expect(onSubmitClipped).not.toHaveBeenCalled();

    cleanup();

    const onSubmitUnclipped = vi.fn();
    render(
      <TooltipProvider>
        <PhotoActionDialog
          label="Pixel Sort"
          method="pixelSortImage"
          onOpenChange={vi.fn()}
          onSubmit={onSubmitUnclipped}
          onValuesChange={vi.fn()}
          open
          values={WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults}
        />
      </TooltipProvider>,
    );

    expect(screen.queryByRole('status')).toBeNull();
    const applyUnclipped = screen.getByRole('button', { name: 'Apply Filter' }) as HTMLButtonElement;
    expect(applyUnclipped.disabled).toBe(false);
    expect(applyUnclipped.hasAttribute('aria-describedby')).toBe(false);
    fireEvent.click(applyUnclipped);
    expect(onSubmitUnclipped).toHaveBeenCalledTimes(1);
  });

  it('reopens a filter at the values last applied, keeps them through Cancel, and Reset returns to defaults', () => {
    const onSubmit = vi.fn();
    // Mirrors the menu bar: every open seeds the filter's defaults; submit and Cancel both close.
    function Host() {
      const [open, setOpen] = useState(false);
      const [values, setValues] = useState<EditorCommandParameters>({});
      return (
        <TooltipProvider>
          <button onClick={() => { setValues({ ...WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults }); setOpen(true); }} type="button">Open filter</button>
          <PhotoActionDialog
            label="Surface Blur"
            method="surfaceBlur"
            onOpenChange={(next) => { if (!next) setOpen(false); }}
            onSubmit={() => { onSubmit(values); setOpen(false); }}
            onValuesChange={setValues}
            open={open}
            values={values}
          />
        </TooltipProvider>
      );
    }
    render(<Host />);
    const field = () => screen.getByRole('spinbutton', { name: 'Edge threshold value' }) as HTMLInputElement;
    const setField = (value: string) => { fireEvent.change(field(), { target: { value } }); fireEvent.blur(field()); };

    fireEvent.click(screen.getByRole('button', { name: 'Open filter' }));
    expect(field().value).toBe('30');
    setField('55');
    fireEvent.click(screen.getByRole('button', { name: 'Apply Filter' }));
    expect(onSubmit).toHaveBeenLastCalledWith({ radius: 4, rangeSigma: 55 });

    fireEvent.click(screen.getByRole('button', { name: 'Open filter' }));
    expect(field().value).toBe('55');
    expect(screen.getByRole('button', { name: 'Reset' }).getAttribute('aria-disabled')).toBeNull();
    setField('80');
    expect(field().value).toBe('80');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Open filter' }));
    expect(field().value).toBe('55');
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(field().value).toBe('30');
    expect(screen.getByRole('button', { name: 'Reset' }).getAttribute('aria-disabled')).toBe('true');
  });
});
