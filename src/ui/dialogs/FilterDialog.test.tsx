// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { TooltipProvider } from '@/ui/primitives';

import { FilterDialog } from './FilterDialog';
import { FilterPreviewHost } from './FilterPreviewHost';
import { beginFilterApply, endFilterApply, forgetFilterDialogValues, rememberFilterDialogValues, rememberedFilterDialogValues } from './filterDialogSessionMemory';

afterEach(() => {
  cleanup();
  forgetFilterDialogValues();
  useEditorStore.setState({ document: null });
});

function renderDialog(method: string, values: EditorCommandParameters, onValuesChange = vi.fn()) {
  render(
    <TooltipProvider>
      <FilterDialog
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

describe('FilterDialog', () => {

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
    renderDialog('surfaceBlur', { radius: 6, rangeSigma: 45 });
    expect(screen.getByRole('button', { name: 'Reset' }).getAttribute('aria-disabled')).toBe('true');
    cleanup();

    const onValuesChange = renderDialog('surfaceBlur', { radius: 6, rangeSigma: 30 });
    const reset = screen.getByRole('button', { name: 'Reset' });
    expect(reset.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(reset);
    expect(onValuesChange).toHaveBeenCalledWith({ radius: 6, rangeSigma: 45 });
  });

  it('stores a typed percent as the fraction the filter reads', () => {
    const onValuesChange = renderDialog('dehazeImage', { patchRadius: 7, omega: 0.95, smoothRadius: 12 });
    const field = screen.getByRole('spinbutton', { name: 'Haze removal value' });
    fireEvent.change(field, { target: { value: '80' } });
    fireEvent.blur(field);
    expect(onValuesChange).toHaveBeenCalledWith({ patchRadius: 7, omega: 0.8, smoothRadius: 12 });
  });

  it('submits via the pinned footer Apply Filter button and cancels via Cancel', () => {
    const onSubmit = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <TooltipProvider>
        <FilterDialog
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
        <FilterDialog label="Surface Blur" method="surfaceBlur" onOpenChange={vi.fn()} onSubmit={onSubmit} onValuesChange={vi.fn()} open values={{ radius: 4, rangeSigma: 30 }} />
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
        <FilterDialog label="Surface Blur" method="surfaceBlur" onOpenChange={vi.fn()} onSubmit={onSubmit} onValuesChange={vi.fn()} open values={{ radius: 4, rangeSigma: 30.5 }} />
      </TooltipProvider>,
    );
    const field = screen.getByRole('spinbutton', { name: 'Edge threshold value' }) as HTMLInputElement;
    expect(field.value).toBe('30.5');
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
    const onValuesChange = renderDialog('surfaceBlur', { radius: 2, rangeSigma: 30 });
    const radius = screen.getByRole('slider', { name: 'Radius' });
    for (let press = 0; press < 2; press += 1) { fireEvent.pointerDown(radius, { button: 0 }); fireEvent.pointerUp(radius); }
    fireEvent.doubleClick(radius);
    expect(onValuesChange).toHaveBeenCalledWith({ radius: 6, rangeSigma: 30 });
  });

  it('resets a number row from its name, as the radius row does, and still opens on the first control', () => {
    const onValuesChange = renderDialog('cannyEdges', { sigma: 3, highPercentile: 0.7, lowRatio: 0.4 });
    expect(document.activeElement).toBe(screen.getByRole('slider', { name: 'Edge threshold' }));
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Reset Edge threshold' }));
    expect(onValuesChange).toHaveBeenLastCalledWith({ sigma: 3, highPercentile: 0.9, lowRatio: 0.4 });
    cleanup();
    renderDialog('pixelSortImage', WHOLE_LAYER_FILTER_PARAMS.pixelSortImage.defaults);
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Horizontal' }));
  });

  it('steps a wide eased track by one whole value per key', () => {
    const colors = () => screen.getByRole('slider', { name: 'Colors' });
    const onValuesChange = renderDialog('quantizeColors', { colors: 16 });
    expect(colors().getAttribute('aria-valuenow')).toBe('16');
    expect(colors().getAttribute('aria-valuemax')).toBe('256');
    fireEvent.keyDown(colors(), { key: 'ArrowRight' });
    expect(onValuesChange).toHaveBeenLastCalledWith({ colors: 17 });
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
    ['a held arrow key', 'Radius', (slider: HTMLElement) => { fireEvent.keyDown(slider, { key: 'ArrowRight' }); }, (slider: HTMLElement) => { fireEvent.keyUp(slider, { key: 'ArrowRight' }); }],
    ['a drag over its notches', 'Radius', (slider: HTMLElement) => {
      slider.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
      fireEvent.pointerDown(slider, { button: 0, clientX: 50 });
      fireEvent.pointerMove(slider, { clientX: 80 });
    }, (slider: HTMLElement) => {
      fireEvent.pointerMove(slider, { clientX: 90 });
      fireEvent.pointerUp(slider, { clientX: 90 });
    }],
    ['a drag on its track', 'Edge threshold', (slider: HTMLElement) => {
      const root = slider.parentElement!.parentElement!;
      root.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
      fireEvent.pointerDown(root, { button: 0, clientX: 50 });
      fireEvent.pointerMove(root, { clientX: 80 });
    }, (slider: HTMLElement) => {
      const root = slider.parentElement!.parentElement!;
      fireEvent.pointerMove(root, { clientX: 90 });
      fireEvent.pointerUp(root, { clientX: 90 });
    }],
  ])('puts a track value back on the first Escape during %s, and closes only on the second', (_name, control, move, release) => {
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
        return <TooltipProvider><FilterDialog label="Filter" method="surfaceBlur" onOpenChange={onOpenChange} onSubmit={vi.fn()} onValuesChange={setValues} open values={values} /></TooltipProvider>;
      };
      render(<Host />);
      const undoSteps = useEditorStore.getState().history.undoStack.length;
      const radius = () => screen.getByRole('slider', { name: control });
      move(radius());
      expect(latest).not.toEqual({ radius: 4, rangeSigma: 30 });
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
    expect(onValuesChange).toHaveBeenLastCalledWith({ density: 0.12, iterations: 3, dotRadius: 1, seed: 42 });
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
        <FilterDialog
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
        <FilterDialog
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
          <FilterDialog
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
    expect(field().value).toBe('45');
    expect(screen.getByRole('button', { name: 'Reset' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('shows the technical name small when the plain heading differs from it, and omits it when identical', () => {
    render(
      <TooltipProvider>
        <FilterDialog
          label="Retinex (MSRCR)"
          method="retinexImage"
          onOpenChange={vi.fn()}
          onSubmit={vi.fn()}
          onValuesChange={vi.fn()}
          open
          title="Even Out Light"
          values={WHOLE_LAYER_FILTER_PARAMS.retinexImage.defaults}
        />
      </TooltipProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Even Out Light' })).toBeTruthy();
    expect(screen.getByTestId('filter-technical-name').textContent).toBe('Retinex (MSRCR)');
    cleanup();

    render(
      <TooltipProvider>
        <FilterDialog
          label="Surface Blur"
          method="surfaceBlur"
          onOpenChange={vi.fn()}
          onSubmit={vi.fn()}
          onValuesChange={vi.fn()}
          open
          title="Surface Blur"
          values={WHOLE_LAYER_FILTER_PARAMS.surfaceBlur.defaults}
        />
      </TooltipProvider>,
    );
    expect(screen.queryByTestId('filter-technical-name')).toBeNull();
  });

  it('rolls back remembered filter settings when Apply settles as a no-op', () => {
    rememberFilterDialogValues('dehazeImage', { omega: 0.8, patchRadius: 7, smoothRadius: 24 }, 1);
    beginFilterApply();
    endFilterApply(true);
    expect(rememberedFilterDialogValues('dehazeImage', 1)?.omega).toBe(0.8);

    rememberFilterDialogValues('dehazeImage', { omega: 0.5, patchRadius: 7, smoothRadius: 24 }, 1);
    beginFilterApply();
    endFilterApply(false);
    expect(rememberedFilterDialogValues('dehazeImage', 1)?.omega).toBe(0.8);
  });

  it('shows the no-haze preview notice on a clear photo and clears it when Add haze is chosen', async () => {
    const layer = createRasterLayer({ name: 'Clear', width: 8, height: 8 });
    useEditorStore.setState({ document: createDocument({ name: 'Clear', width: 8, height: 8, layers: [layer], activeLayerId: layer.id }) });
    const sample = { sourceWidth: 8, sourceHeight: 8, pixels: { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(180) } };
    const actions = { sampleActiveLayerPixels: vi.fn(() => sample) } as unknown as CanvasActions;
    const host = {
      generation: 1,
      nextIdentity: () => ({ requestId: 1, generation: 1, documentId: 'photo-action-preview', layerId: 'dehazeImage', revision: 0 }),
      run: vi.fn(async (input: { params: Record<string, number>; pixels: Uint8ClampedArray; width: number; height: number }) => ({
        kind: 'ok' as const,
        width: input.width,
        height: input.height,
        data: new Uint8ClampedArray(input.pixels),
        ...(typeof input.params.omega === 'number' && input.params.omega > 0 ? { noOpReason: 'no-haze' as const } : {}),
      })),
      cancel: vi.fn(),
      dispose: vi.fn(),
    } as unknown as WholeLayerFilterWorkerHost;

    function ProvideActions({ children }: { children: ReactNode }) {
      const { actions: current, setActions } = useCanvasActionsRegistry();
      useLayoutEffect(() => { setActions(actions); return () => setActions(null); }, [setActions]);
      return current ? <>{children}</> : null;
    }
    const view = (omega: number) => (
      <TooltipProvider>
        <CanvasActionsProvider>
          <ProvideActions>
            <FilterPreviewHost createWorkerHost={async () => host} label="Dehaze" method="dehazeImage" values={{ omega, patchRadius: 7, smoothRadius: 24 }} />
          </ProvideActions>
        </CanvasActionsProvider>
      </TooltipProvider>
    );
    const { rerender } = render(view(0.5));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('This photo has no haze to clear.'));

    rerender(view(-0.35));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});
