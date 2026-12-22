// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actions: {
    current: null as null | { showToast: ReturnType<typeof vi.fn> },
  },
  copyText: vi.fn<() => Promise<void>>(),
}));

vi.mock('@/ui/primitives', () => ({
  Slider: ({
    ariaLabel,
    max,
    min,
    onChange,
    step,
    tooltip,
    value,
    valueText,
  }: {
    ariaLabel: string;
    max: number;
    min: number;
    onChange: (value: number) => void;
    step: number;
    tooltip?: ReactNode;
    value: number;
    valueText: string;
  }) => (
    <input
      aria-label={ariaLabel}
      data-tooltip={tooltip === undefined ? undefined : String(tooltip)}
      aria-valuetext={valueText}
      max={max}
      min={min}
      onChange={(event) => onChange(Number(event.currentTarget.value))}
      step={step}
      type="range"
      value={value}
    />
  ),
  Tooltip: ({ children, content }: { children: ReactNode; content: ReactNode }) => (
    <span data-tooltip={String(content)}>{children}</span>
  ),
  TooltipIconButton: ({
    children,
    label,
    onClick,
  }: {
    children: ReactNode;
    label: string;
    onClick?: () => void;
  }) => <button aria-label={label} onClick={onClick} type="button">{children}</button>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => mocks.actions.current,
}));
vi.mock('@/lib/clipboard/clipboardText', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clipboard/clipboardText')>()),
  copyTextToClipboard: mocks.copyText,
}));

import { navigatorFitRectViewport } from '@/lib/shell/navigator';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { createBlankDocument } from '@/model/Document';
import { rasterizeRectangle } from '@/model/Selection';
import type { LayerResourceBridge } from '@/state/editorStore';
import { useEditorStore } from '@/state/editorStore';
import { NavigatorPanel } from './NavigatorPanel';

class PointerEventPolyfill extends MouseEvent {
  readonly isPrimary: boolean;
  readonly pointerId: number;
  readonly pointerType: string;

  constructor(type: string, init: MouseEventInit & { isPrimary?: boolean; pointerId?: number; pointerType?: string } = {}) {
    super(type, init);
    this.isPrimary = init.isPrimary ?? true;
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

const compositeSample = {
  data: new Uint8Array([
    255, 0, 0, 255,
    0, 255, 0, 255,
    0, 0, 255, 255,
    255, 255, 255, 255,
  ]),
  height: 1,
  width: 4,
};

let canvasContext: {
  clearRect: ReturnType<typeof vi.fn>;
  createImageData: ReturnType<typeof vi.fn>;
  drawImage: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
  putImageData: ReturnType<typeof vi.fn>;
  setTransform: ReturnType<typeof vi.fn>;
  strokeRect: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.stubGlobal('PointerEvent', PointerEventPolyfill);
  canvasContext = {
    clearRect: vi.fn(),
    createImageData: vi.fn((width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
      height,
      width,
    })),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    putImageData: vi.fn(),
    setTransform: vi.fn(),
    strokeRect: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => (
    canvasContext as unknown as CanvasRenderingContext2D
  ));
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  mocks.actions.current = { showToast: vi.fn() };
  mocks.copyText.mockReset();
  mocks.copyText.mockResolvedValue(undefined);
  useEditorStore.setState({
    canvasSize: { dpr: 1, height: 1, width: 1 },
    document: null,
    pendingInitialFit: false,
    resourceBridge: null,
    viewport: { panX: 0, panY: 0, zoom: 1 },
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({
    canvasSize: { dpr: 1, height: 1, width: 1 },
    document: null,
    pendingInitialFit: false,
    resourceBridge: null,
    viewport: { panX: 0, panY: 0, zoom: 1 },
  });
  mocks.actions.current = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function installDocument({
  canvasHeight = 500,
  canvasWidth = 800,
  documentHeight = 1000,
  documentWidth = 1600,
  name = 'Campaign poster',
  panX = -200,
  panY = -100,
  zoom = 2,
}: {
  canvasHeight?: number;
  canvasWidth?: number;
  documentHeight?: number;
  documentWidth?: number;
  name?: string;
  panX?: number;
  panY?: number;
  zoom?: number;
} = {}) {
  const captureCompositeSample = vi.fn(() => compositeSample);
  const document = createBlankDocument(documentWidth, documentHeight, name);
  useEditorStore.setState({
    canvasSize: { dpr: 1, height: canvasHeight, width: canvasWidth },
    document,
    pendingInitialFit: false,
    resourceBridge: { captureCompositeSample } as unknown as LayerResourceBridge,
    viewport: { panX, panY, zoom },
  });
  return { captureCompositeSample, document };
}

describe('NavigatorPanel', () => {
  it('shows only the minimap precondition when no document is open', () => {
    render(<NavigatorPanel />);

    expect(screen.getByText(FIRST_RUN_EMPTY_COPY.navigatorPhotoBody)).not.toBeNull();
    expect(screen.queryByRole('application')).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Canvas zoom' })).toBeNull();
  });

  it('captures a composite thumbnail and draws the viewport rectangle represented by the summary', async () => {
    const { captureCompositeSample } = installDocument();
    render(<NavigatorPanel />);

    const minimap = screen.getByRole('application', {
      name: /^Navigator view at 200%, showing 400 × 250 px, 6\.3% of the document, from 100, 50 to 500, 300, in a 1600 × 1000 px document\./,
    });
    expect(minimap).not.toBeNull();
    expect(captureCompositeSample).toHaveBeenCalledWith(480);
    expect(canvasContext.createImageData).toHaveBeenCalledWith(4, 1);
    expect(canvasContext.putImageData).toHaveBeenCalled();
    const thumbnailImage = canvasContext.putImageData.mock.calls[0]?.[0] as ImageData | undefined;
    expect(Array.from(thumbnailImage?.data ?? [])).toEqual(Array.from(compositeSample.data));
    expect(canvasContext.drawImage).toHaveBeenCalled();

    const strokeCalls = canvasContext.strokeRect.mock.calls;
    const stroke = strokeCalls[strokeCalls.length - 1];
    expect(stroke).toBeDefined();
    expect(stroke?.[0]).toBeCloseTo(15.75, 5);
    expect(stroke?.[1]).toBeCloseTo(8.25, 5);
    expect(stroke?.[2]).toBeCloseTo(58.5, 5);
    expect(stroke?.[3]).toBeCloseTo(36, 5);

    // The readout is plain text, never a live region: its labels are recomputed from `viewport`
    // on every pan and zoom frame, so role="status" announced a stream instead of a result.
    expect(screen.getByRole('status').textContent).toBe('');
    const showing = screen.getByText('400 × 250 px of 1600 × 1000 px');
    expect(showing.closest('[role="status"]')).toBeNull();
    // Coverage is the header badge's, position the minimap name's; neither is repeated as a row.
    expect(screen.queryByText('6.3%')).toBeNull();
    expect(screen.queryByText('Coverage')).toBeNull();
    expect(screen.queryByText('From 100, 50 to 500, 300')).toBeNull();
    expect(screen.queryByText(/View \d/)).toBeNull();
    expect(screen.queryByText(/% visible$/)).toBeNull();

    // The zoom percent is not repeated in a readout box (the view bar shows it); the full
    // sentence that box carried for screen readers rides on the slider's aria-valuetext.
    expect(screen.queryByText('200%')).toBeNull();
    expect(screen.getByRole('slider', { name: 'Canvas zoom' }).getAttribute('aria-valuetext')).toBe(
      'Navigator view at 200%, showing 400 × 250 px, 6.3% of the document, from 100, 50 to 500, 300, in a 1600 × 1000 px document',
    );
    expect(
      window.document.body.querySelectorAll(
        'div[aria-label]:not([role]), span[aria-label]:not([role]), p[aria-label]:not([role]), pre[aria-label]:not([role])',
      ),
    ).toHaveLength(0);
  });

  it('says the whole photo is showing instead of giving its size twice', () => {
    installDocument();
    useEditorStore.setState({ canvasSize: { dpr: 1, height: 1000, width: 1600 }, viewport: { panX: 0, panY: 0, zoom: 1 } });
    render(<NavigatorPanel />);
    expect(screen.getByText('Whole photo · 1600 × 1000 px')).not.toBeNull();
  });

  it('does not publish sampled pixels after the same document advances during capture', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    const { captureCompositeSample, document } = installDocument();
    captureCompositeSample.mockImplementationOnce(() => {
      useEditorStore.setState({ document: { ...document, revision: document.revision + 1 } });
      return compositeSample;
    });
    render(<NavigatorPanel />);
    act(() => frames.shift()?.(0));

    expect(captureCompositeSample).toHaveBeenCalledOnce();
    expect(canvasContext.putImageData).not.toHaveBeenCalled();
    expect(canvasContext.drawImage).not.toHaveBeenCalled();
  });

  it('drops a cached thumbnail when a same-ID, same-revision document is replaced', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    const { document } = installDocument();
    render(<NavigatorPanel />);
    act(() => frames.shift()?.(0));
    expect(canvasContext.drawImage).toHaveBeenCalled();
    canvasContext.drawImage.mockClear();

    act(() => useEditorStore.getState().setDocument({ ...document }));
    expect(canvasContext.drawImage).not.toHaveBeenCalled();
    act(() => frames.shift()?.(0));
    expect(canvasContext.drawImage).toHaveBeenCalled();
  });

  it('routes the logarithmic slider, fit, and actual-size controls into viewport state', async () => {
    installDocument({
      canvasHeight: 500,
      canvasWidth: 500,
      documentHeight: 1000,
      documentWidth: 1000,
      panX: 0,
      panY: 0,
      zoom: 1,
    });
    const user = userEvent.setup();
    render(<NavigatorPanel />);

    fireEvent.change(screen.getByRole('slider', { name: 'Canvas zoom' }), { target: { value: '1' } });
    expect(useEditorStore.getState().viewport.zoom).toBe(64);

    // The same word as the zoom bar, beside the same 100%.
    expect(screen.getByRole('button', { name: 'Fit on screen' }).textContent).toBe('Fit');
    await user.click(screen.getByRole('button', { name: 'Fit on screen' }));
    expect(useEditorStore.getState().viewport).toEqual({ panX: 56, panY: 56, zoom: 0.388 });

    await user.click(screen.getByRole('button', { name: 'Actual size, 100%' }));
    expect(useEditorStore.getState().viewport).toEqual({ panX: -250, panY: -250, zoom: 1 });
  });

  it('recenters by pointer, nudges with both keyboard step sizes, and restores document center with Home', () => {
    installDocument({
      canvasHeight: 500,
      canvasWidth: 500,
      documentHeight: 1000,
      documentWidth: 1000,
      panX: 0,
      panY: 0,
      zoom: 1,
    });
    render(<NavigatorPanel />);
    const minimap = screen.getByRole('application');
    vi.spyOn(minimap, 'getBoundingClientRect').mockReturnValue({
      bottom: 150,
      height: 150,
      left: 0,
      right: 240,
      toJSON: () => ({}),
      top: 0,
      width: 240,
      x: 0,
      y: 0,
    });

    fireEvent.pointerDown(minimap, { button: 0, clientX: 120, clientY: 75, isPrimary: true, pointerId: 1 });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -250, panY: -250, zoom: 1 });

    act(() => useEditorStore.setState({ viewport: { panX: 0, panY: 0, zoom: 1 } }));
    fireEvent.keyDown(minimap, { key: 'ArrowRight' });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -50, panY: 0, zoom: 1 });

    act(() => useEditorStore.setState({ viewport: { panX: 0, panY: 0, zoom: 1 } }));
    fireEvent.keyDown(minimap, { key: 'ArrowDown', shiftKey: true });
    expect(useEditorStore.getState().viewport).toEqual({ panX: 0, panY: -250, zoom: 1 });

    act(() => useEditorStore.setState({ viewport: { panX: 99, panY: 88, zoom: 1 } }));
    fireEvent.keyDown(minimap, { key: 'Home' });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -250, panY: -250, zoom: 1 });
  });

  it('admits only one primary pointer and stops panning when that pointer ends', () => {
    installDocument({ canvasHeight: 500, canvasWidth: 500, documentHeight: 1000, documentWidth: 1000, panX: 0, panY: 0, zoom: 1 });
    render(<NavigatorPanel />);
    const minimap = screen.getByRole('application') as HTMLCanvasElement;
    vi.spyOn(minimap, 'getBoundingClientRect').mockReturnValue({
      bottom: 150, height: 150, left: 0, right: 240, toJSON: () => ({}), top: 0, width: 240, x: 0, y: 0,
    });
    minimap.setPointerCapture = vi.fn();
    // A rejected touch may still have implicit browser capture; only an admitted ID may pan.
    minimap.hasPointerCapture = vi.fn(() => true);

    fireEvent.pointerDown(minimap, { button: 0, clientX: 120, clientY: 75, isPrimary: false, pointerId: 2, pointerType: 'touch' });
    fireEvent.pointerMove(minimap, { clientX: 140, clientY: 75, pointerId: 2, pointerType: 'touch' });
    fireEvent.pointerDown(minimap, { button: 2, clientX: 120, clientY: 75, isPrimary: true, pointerId: 3, pointerType: 'pen' });
    fireEvent.pointerMove(minimap, { clientX: 140, clientY: 75, pointerId: 3, pointerType: 'pen' });
    expect(useEditorStore.getState().viewport).toEqual({ panX: 0, panY: 0, zoom: 1 });
    expect(minimap.setPointerCapture).not.toHaveBeenCalled();

    fireEvent.pointerDown(minimap, { button: 0, clientX: 120, clientY: 75, isPrimary: true, pointerId: 7, pointerType: 'touch' });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -250, panY: -250, zoom: 1 });
    fireEvent.pointerMove(minimap, { clientX: 140, clientY: 75, pointerId: 8, pointerType: 'touch' });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -250, panY: -250, zoom: 1 });
    fireEvent.pointerMove(minimap, { clientX: 140, clientY: 75, pointerId: 7, pointerType: 'touch' });
    expect(useEditorStore.getState().viewport.panX).not.toBe(-250);
    const panned = useEditorStore.getState().viewport;
    fireEvent.pointerUp(minimap, { pointerId: 7, pointerType: 'touch' });
    fireEvent.pointerMove(minimap, { clientX: 160, clientY: 75, pointerId: 7, pointerType: 'touch' });
    expect(useEditorStore.getState().viewport).toEqual(panned);
  });

  it('stays fluid so a dock at its 240 px minimum cannot clip it, and maps clicks at the rendered size', () => {
    installDocument({
      canvasHeight: 500,
      canvasWidth: 500,
      documentHeight: 1000,
      documentWidth: 1000,
      panX: 0,
      panY: 0,
      zoom: 1,
    });
    render(<NavigatorPanel />);
    const minimap = screen.getByRole('application') as HTMLCanvasElement;
    minimap.setPointerCapture = vi.fn();
    minimap.hasPointerCapture = vi.fn(() => false);

    // No fixed inline box: the panel's own padding would otherwise overflow a 240 px dock.
    expect(minimap.style.width).toBe('');
    expect(minimap.style.height).toBe('');
    expect(minimap.className).toContain('w-full');
    expect(minimap.className).toContain('max-w-[240px]');
    expect(minimap.className).toContain('h-auto');

    // Rendered narrower than the 240 × 150 logical box: recenter() normalises through the
    // measured bounds, so the document point under the pointer is unchanged.
    vi.spyOn(minimap, 'getBoundingClientRect').mockReturnValue({
      bottom: 125,
      height: 125,
      left: 0,
      right: 200,
      toJSON: () => ({}),
      top: 0,
      width: 200,
      x: 0,
      y: 0,
    });

    fireEvent.pointerDown(minimap, { button: 0, clientX: 100, clientY: 62.5, isPrimary: true, pointerId: 1 });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -250, panY: -250, zoom: 1 });

    act(() => useEditorStore.setState({ viewport: { panX: 0, panY: 0, zoom: 1 } }));
    fireEvent.pointerDown(minimap, { button: 0, clientX: 150, clientY: 25, isPrimary: true, pointerId: 2 });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -650, panY: 50, zoom: 1 });
  });

  it('enables target fitting only for real selection and layer bounds and fits each exact rectangle', async () => {
    const base = createBlankDocument(1600, 1000, 'Fit targets');
    const activeLayer = {
      ...base.layers[0],
      offset: { x: 400, y: 200 },
      size: { h: 100, w: 200 },
    };
    const document = { ...base, layers: [activeLayer] };
    useEditorStore.setState({
      canvasSize: { dpr: 1, height: 500, width: 800 },
      document,
      resourceBridge: null,
      viewport: { panX: 0, panY: 0, zoom: 1 },
    });
    const user = userEvent.setup();
    render(<NavigatorPanel />);

    expect(screen.getByRole('button', { name: 'Fit Selection' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: 'Fit Layer' })).not.toBeNull();

    const selection = rasterizeRectangle(
      { x: 100, y: 80, w: 120, h: 60 },
      { antialias: false, height: 1000, width: 1600 },
    );
    act(() => useEditorStore.setState({ document: { ...document, selection } }));

    await user.click(screen.getByRole('button', { name: 'Fit Selection' }));
    expect(useEditorStore.getState().viewport).toEqual(
      navigatorFitRectViewport(selection.bounds as NonNullable<typeof selection.bounds>, 1600, 1000, 800, 500),
    );

    act(() => useEditorStore.setState({ viewport: { panX: 0, panY: 0, zoom: 1 } }));
    await user.click(screen.getByRole('button', { name: 'Fit Layer' }));
    expect(useEditorStore.getState().viewport).toEqual(
      navigatorFitRectViewport({ x: 400, y: 200, w: 200, h: 100 }, 1600, 1000, 800, 500),
    );
  });

  describe('disabled fit buttons', () => {
    function setup(patch: Record<string, unknown>, selected = false) {
      const base = createBlankDocument(1600, 1000, 'Fit reasons');
      const layer = { ...base.layers[0], offset: { x: 0, y: 0 }, size: { h: 100, w: 200 }, ...patch };
      const selection = selected ? rasterizeRectangle({ x: 1, y: 1, w: 10, h: 10 }, { antialias: false, height: 1000, width: 1600 }) : null;
      useEditorStore.setState({
        canvasSize: { dpr: 1, height: 500, width: 800 },
        document: { ...base, layers: [layer], selection } as never,
        resourceBridge: null,
        viewport: { panX: 0, panY: 0, zoom: 1 },
      });
      render(<NavigatorPanel />);
    }
    function reasonOf(name: string) {
      const button = screen.getByRole('button', { name });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      const id = button.getAttribute('aria-describedby');
      expect(id).toBeTruthy();
      return (document.getElementById(id as string)?.textContent ?? '');
    }

    it('says there is no selection, keeping the name', () => {
      setup({});
      expect(reasonOf('Fit Selection')).toBe('Make a selection first.');
    });

    it('prints the whole name on each button, like the View menu', () => {
      setup({});
      expect(screen.getByRole('button', { name: 'Fit Selection' }).textContent).toContain('Fit Selection');
      expect(screen.getByRole('button', { name: 'Fit Layer' }).textContent).toBe('Fit Layer');
    });

    it('says there is no layer', () => {
      const base = createBlankDocument(1600, 1000, 'No layer');
      useEditorStore.setState({ document: { ...base, layers: [] } as never, resourceBridge: null });
      render(<NavigatorPanel />);
      expect(reasonOf('Fit Layer')).toBe('Select a layer first.');
    });

    it('explains a group', () => {
      setup({ type: 'group' }, true);
      expect(reasonOf('Fit Layer')).toBe('Select a layer inside this group.');
    });

    it('explains an empty layer', () => {
      setup({ size: { h: 0, w: 0 } }, true);
      expect(reasonOf('Fit Layer')).toBe('This layer is empty.');
    });

    it('keeps focus on Fit Selection when the selection clears, and ignores clicks while unavailable', async () => {
      setup({}, true);
      const button = screen.getByRole('button', { name: 'Fit Selection' });
      expect(button.getAttribute('aria-disabled')).toBeNull();
      act(() => button.focus());
      expect(document.activeElement).toBe(button);
      const state = useEditorStore.getState();
      act(() => useEditorStore.setState({ document: { ...state.document, selection: null } as never }));
      expect(document.activeElement).toBe(button);
      expect(button.isConnected).toBe(true);
      expect(reasonOf('Fit Selection')).toBe('Make a selection first.');
      fireEvent.click(button);
      expect(useEditorStore.getState().viewport).toEqual({ panX: 0, panY: 0, zoom: 1 });
    });

    it('keeps focus on Fit Layer when the active layer becomes a group', () => {
      setup({}, true);
      const button = screen.getByRole('button', { name: 'Fit Layer' });
      act(() => button.focus());
      const state = useEditorStore.getState();
      const doc = state.document as NonNullable<typeof state.document>;
      act(() => useEditorStore.setState({ document: { ...doc, layers: [{ ...doc.layers[0], type: 'group' }] } as never }));
      expect(document.activeElement).toBe(button);
      expect(reasonOf('Fit Layer')).toBe('Select a layer inside this group.');
    });
  });

  /** The workspace state in which Navigator may remember a view. */
  function openNavigator() {
    act(() => {
      const { collapsedPanels } = useEditorStore.getState();
      useEditorStore.setState({
        collapsedPanels: { ...collapsedPanels, navigator: false }, experienceMode: 'pro', hubOpen: false,
      } as never);
    });
  }

  it('offers one button until a view is remembered', () => {
    installDocument();
    const { container } = render(<NavigatorPanel />);
    expect(container.innerHTML).not.toContain('bg-input');
    expect(container.innerHTML).not.toContain('border-border');
    expect(screen.getByRole('button', { name: 'Remember View' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Return to View' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forget View' })).toBeNull();
  });

  it('keeps focus through Remember, and hands it back when Forget goes away', () => {
    installDocument();
    render(<NavigatorPanel />);
    openNavigator();
    const remember = screen.getByRole('button', { name: 'Remember View' });
    act(() => remember.focus());
    fireEvent.click(remember);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Replace remembered view' }));
    const forget = screen.getByRole('button', { name: 'Forget View' });
    expect(forget.className).toContain('h-8');
    act(() => forget.focus());
    fireEvent.click(forget);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remember View' }));
  });

  it('announces a remembered view and a clean return without a visible note, and shows one that needs a look', () => {
    installDocument();
    render(<NavigatorPanel />);
    openNavigator();
    fireEvent.click(screen.getByRole('button', { name: 'Remember View' }));
    expect(screen.getByRole('status').textContent).toMatch(/^Remembered view: /);
    expect(screen.getByRole('status').className).toBe('sr-only');
    const { document: doc } = useEditorStore.getState();
    act(() => useEditorStore.setState({ document: { ...doc, width: 800 } as never }));
    expect(screen.getByRole('status').textContent).toMatch(/was cleared/);
    expect(screen.getByRole('status').className).not.toContain('sr-only');
  });

  it('names the Replace button so its accessible name starts with its visible text', () => {
    installDocument();
    render(<NavigatorPanel />);
    act(() => {
      const { collapsedPanels } = useEditorStore.getState();
      useEditorStore.setState({
        collapsedPanels: { ...collapsedPanels, navigator: false }, experienceMode: 'pro', hubOpen: false,
      } as never);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remember View' }));
    const replace = screen.getByRole('button', { name: 'Replace remembered view' });
    const visible = (replace.textContent ?? '').trim();
    expect(visible).toBe('Replace');
    expect((replace.getAttribute('aria-label') ?? '').toLowerCase().startsWith(visible.toLowerCase())).toBe(true);
    expect(screen.queryByRole('button', { name: 'Remember View' })).toBeNull();
  });

  it('returns cleanly to a remembered view the canvas already shows', () => {
    installDocument();
    render(<NavigatorPanel />);
    act(() => {
      const { collapsedPanels } = useEditorStore.getState();
      useEditorStore.setState({
        collapsedPanels: { ...collapsedPanels, navigator: false }, experienceMode: 'pro', hubOpen: false,
      } as never);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remember View' }));
    fireEvent.click(screen.getByRole('button', { name: 'Return to View' }));
    expect(screen.queryByText(/Could not confirm the view changed/)).toBeNull();
    expect(screen.getByText('Returned to the remembered view.')).not.toBeNull();
  });

  it('still says a return was not confirmed when the workspace refuses it', () => {
    installDocument();
    render(<NavigatorPanel />);
    act(() => {
      const { collapsedPanels } = useEditorStore.getState();
      useEditorStore.setState({
        collapsedPanels: { ...collapsedPanels, navigator: false }, experienceMode: 'pro', hubOpen: false,
      } as never);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remember View' }));
    const setViewport = useEditorStore.getState().setViewport;
    useEditorStore.setState({ setViewport: () => { throw new Error('workspace locked'); } });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Return to View' }));
      expect(screen.getByText(/Could not confirm the view changed/)).not.toBeNull();
    } finally {
      useEditorStore.setState({ setViewport });
    }
  });

  it('has no copy-summary button, and keeps the slider, step buttons, Fit and 100%', () => {
    installDocument();
    render(<NavigatorPanel />);

    expect(screen.queryByRole('button', { name: 'Copy Navigator view summary' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Canvas zoom' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fit on screen' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Actual size, 100%' })).toBeTruthy();
  });

  it('shows the zoom percent once (the 100% button) and no "log scale" jargon', () => {
    installDocument({
      canvasHeight: 500,
      canvasWidth: 500,
      documentHeight: 1000,
      documentWidth: 1000,
      panX: 0,
      panY: 0,
      zoom: 1,
    });
    const { container } = render(<NavigatorPanel />);

    const percentNodes = Array.from(container.querySelectorAll('*')).filter((element) =>
      element.children.length === 0
      && element.textContent?.trim() === '100%'
      && !element.closest('.sr-only'));
    expect(percentNodes).toHaveLength(1);
    expect(percentNodes[0]?.closest('button')?.getAttribute('aria-label')).toBe('Actual size, 100%');

    expect(screen.getByRole('slider', { name: 'Canvas zoom' }).getAttribute('data-tooltip')).toBe('Drag to zoom in or out');
    expect(window.document.body.innerHTML).not.toMatch(/log scale/i);
  });

  it('holds the existing thumbnail across transient negative preview revisions and refreshes on commit', () => {
    const { captureCompositeSample, document } = installDocument();
    render(<NavigatorPanel />);
    expect(captureCompositeSample).toHaveBeenCalledTimes(1);
    captureCompositeSample.mockClear();

    act(() => {
      useEditorStore.setState({ document: { ...document, revision: -2 } });
    });
    act(() => {
      useEditorStore.setState({ document: { ...document, revision: -3 } });
    });
    expect(captureCompositeSample).not.toHaveBeenCalled();

    act(() => {
      useEditorStore.setState({ document: { ...document, revision: document.revision + 1 } });
    });
    expect(captureCompositeSample).toHaveBeenCalledTimes(1);
  });

  it('still captures the initial thumbnail when mounted while a transient preview revision is active', () => {
    const { captureCompositeSample, document } = installDocument();
    useEditorStore.setState({ document: { ...document, revision: -5 } });
    render(<NavigatorPanel />);
    expect(captureCompositeSample).toHaveBeenCalledTimes(1);
  });
});

describe('NavigatorPanel direct manipulation', () => {
  const BOX = { bottom: 150, height: 150, left: 0, right: 240, toJSON: () => ({}), top: 0, width: 240, x: 0, y: 0 };

  // Doc 1000x1000, canvas 500x500, zoom 2: the view is 250 doc px, thumb scale 0.15, so the
  // rectangle is 37.5 px square. Pan -500 puts its left/top at doc 250 = minimap (82.5, 37.5).
  function mountZoomedIn() {
    installDocument({ canvasHeight: 500, canvasWidth: 500, documentHeight: 1000, documentWidth: 1000, panX: -500, panY: -500, zoom: 2 });
    render(<NavigatorPanel />);
    const minimap = screen.getByRole('application') as HTMLCanvasElement;
    vi.spyOn(minimap, 'getBoundingClientRect').mockReturnValue(BOX);
    minimap.setPointerCapture = vi.fn();
    minimap.hasPointerCapture = vi.fn(() => true);
    return minimap;
  }

  it('drags the view rectangle by where it was grabbed, without jumping its centre to the pointer', () => {
    const minimap = mountZoomedIn();
    // Grab near the rectangle's top-left corner (centre is at 101.25, 56.25).
    fireEvent.pointerDown(minimap, { button: 0, clientX: 85, clientY: 40, isPrimary: true, pointerId: 1 });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -500, panY: -500, zoom: 2 });
    expect(minimap.style.cursor).toBe('grabbing');

    // 15 minimap px right = 100 doc px = 200 screen px of pan.
    fireEvent.pointerMove(minimap, { clientX: 100, clientY: 40, pointerId: 1 });
    expect(useEditorStore.getState().viewport).toEqual({ panX: -700, panY: -500, zoom: 2 });

    fireEvent.pointerUp(minimap, { pointerId: 1 });
    expect(minimap.style.cursor).toBe('');
  });

  it('centres the view on a click outside the rectangle, then keeps dragging from there', () => {
    const minimap = mountZoomedIn();
    fireEvent.pointerDown(minimap, { button: 0, clientX: 45, clientY: 75, isPrimary: true, pointerId: 1 });
    // Minimap (45, 75) is document (0, 500): the view centres there.
    expect(useEditorStore.getState().viewport).toEqual({ panX: 250 - 0, panY: 250 - 1000, zoom: 2 });
    fireEvent.pointerMove(minimap, { clientX: 60, clientY: 75, pointerId: 1 });
    expect(useEditorStore.getState().viewport).toEqual({ panX: 250 - 200, panY: 250 - 1000, zoom: 2 });
  });

  it('shows an open hand over the rectangle and nothing elsewhere or after the drag ends', () => {
    const minimap = mountZoomedIn();
    fireEvent.pointerMove(minimap, { clientX: 100, clientY: 56, pointerId: 1 });
    expect(minimap.style.cursor).toBe('grab');
    fireEvent.pointerMove(minimap, { clientX: 50, clientY: 10, pointerId: 1 });
    expect(minimap.style.cursor).toBe('');

    fireEvent.pointerDown(minimap, { button: 0, clientX: 100, clientY: 56, isPrimary: true, pointerId: 1 });
    expect(minimap.style.cursor).toBe('grabbing');
    fireEvent.pointerCancel(minimap, { pointerId: 1 });
    expect(minimap.style.cursor).toBe('');
  });

  it('puts the view back when Escape interrupts a drag', () => {
    const minimap = mountZoomedIn();
    const before = useEditorStore.getState().viewport;
    fireEvent.pointerDown(minimap, { button: 0, clientX: 45, clientY: 75, isPrimary: true, pointerId: 1 });
    fireEvent.pointerMove(minimap, { clientX: 60, clientY: 75, pointerId: 1 });
    fireEvent.keyDown(minimap, { key: 'Escape' });
    expect(useEditorStore.getState().viewport).toEqual(before);
    fireEvent.pointerMove(minimap, { clientX: 90, clientY: 75, pointerId: 1 });
    expect(useEditorStore.getState().viewport).toEqual(before);
  });

  it('fits the view on a double-click of the thumbnail', () => {
    const minimap = mountZoomedIn();
    fireEvent.doubleClick(minimap);
    expect(useEditorStore.getState().viewport.zoom).toBeCloseTo(0.388, 3);
  });

  it('steps the zoom with the Zoom in and Zoom out buttons and goes inert at the limits', async () => {
    installDocument({ canvasHeight: 500, canvasWidth: 500, documentHeight: 1000, documentWidth: 1000, panX: 0, panY: 0, zoom: 1 });
    const user = userEvent.setup();
    render(<NavigatorPanel />);

    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(useEditorStore.getState().viewport.zoom).toBe(1.5);
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(useEditorStore.getState().viewport.zoom).toBeLessThan(1);

    act(() => useEditorStore.setState({ viewport: { panX: 0, panY: 0, zoom: 64 } }));
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    expect(zoomIn.getAttribute('aria-disabled')).toBe('true');
    await user.click(zoomIn);
    expect(useEditorStore.getState().viewport.zoom).toBe(64);
    expect(screen.getByRole('button', { name: 'Zoom out' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('types a zoom percentage and commits once on Enter, not per keystroke', async () => {
    installDocument({ canvasHeight: 500, canvasWidth: 500, documentHeight: 1000, documentWidth: 1000, panX: 0, panY: 0, zoom: 1 });
    const user = userEvent.setup();
    render(<NavigatorPanel />);
    const field = screen.getByRole('textbox', { name: 'Zoom percentage' }) as HTMLInputElement;
    expect(field.value).toBe('100');

    let publications = 0;
    const unsubscribe = useEditorStore.subscribe((state, previous) => { if (state.viewport !== previous.viewport) publications += 1; });
    await user.click(field);
    await user.keyboard('250');
    expect(publications).toBe(0);
    await user.keyboard('{Enter}');
    unsubscribe();

    expect(publications).toBe(1);
    expect(useEditorStore.getState().viewport.zoom).toBe(2.5);
    expect((screen.getByRole('textbox', { name: 'Zoom percentage' }) as HTMLInputElement).value).toBe('250');
  });

  it('steps the zoom from the field with ArrowUp and drops a typed draft with Escape', async () => {
    installDocument({ canvasHeight: 500, canvasWidth: 500, documentHeight: 1000, documentWidth: 1000, panX: 0, panY: 0, zoom: 1 });
    const user = userEvent.setup();
    render(<NavigatorPanel />);
    const field = screen.getByRole('textbox', { name: 'Zoom percentage' }) as HTMLInputElement;
    await user.click(field);
    await user.keyboard('{ArrowUp}');
    expect(useEditorStore.getState().viewport.zoom).toBe(1.5);
    await user.keyboard('9{Escape}');
    expect(useEditorStore.getState().viewport.zoom).toBe(1.5);
  });

  it('draws the view rectangle in the on-photo blue ink with a soft shadow', () => {
    installDocument();
    render(<NavigatorPanel />);
    const context = canvasContext as unknown as { strokeStyle: string; shadowBlur: number; shadowColor: string };
    expect(context.strokeStyle).toBe('#54a7ff');
    // The shadow is set for the stroke and cleared after it, so nothing else is blurred.
    expect(context.shadowBlur).toBe(0);
    expect(context.shadowColor).toBe('rgba(0, 0, 0, 0)');
  });

  it('puts a white halo behind the dark ink of the light theme', () => {
    const halos: string[] = [];
    const context = canvasContext as unknown as { shadowColor: string };
    const strokeRect = vi.spyOn(canvasContext as unknown as CanvasRenderingContext2D, 'strokeRect').mockImplementation(() => { halos.push(context.shadowColor); });
    try {
      installDocument();
      render(<NavigatorPanel />);
      expect(halos.at(-1)).toBe('rgba(0, 0, 0, 0.55)');
      cleanup();
      document.documentElement.dataset.theme = 'light';
      render(<NavigatorPanel />);
      expect(halos.at(-1)).toBe('rgba(255,255,255,0.9)');
    } finally {
      delete document.documentElement.dataset.theme;
      strokeRect.mockRestore();
    }
  });

  it('keeps every control at the desktop 32 px kit size', () => {
    installDocument();
    render(<NavigatorPanel />);
    for (const name of ['Zoom in', 'Zoom out', 'Fit on screen']) {
      const className = screen.getByRole('button', { name }).className;
      expect(className, name).toContain('h-8');
    }
    for (const name of ['Remember View', 'Fit Layer']) {
      const className = screen.getByRole('button', { name }).className;
      expect(className, name).toContain('min-h-8');
    }
  });
});
