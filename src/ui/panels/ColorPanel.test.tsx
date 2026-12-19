// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const external = vi.hoisted(() => ({
  copyHex: vi.fn<(color: string) => Promise<string>>(),
  copyPalette: vi.fn<(colors: readonly string[]) => Promise<number>>(),
  copyText: vi.fn<(text: string) => Promise<void>>(),
  eyeDropperSupported: vi.fn<() => boolean>(),
  pickScreenColor: vi.fn<() => Promise<string | null>>(),
  readHex: vi.fn<() => Promise<string>>(),
  readPalette: vi.fn<() => Promise<string[]>>(),
}));

vi.mock('@/lib/clipboard/clipboardText', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clipboard/clipboardText')>()),
  copyHexColorToClipboard: external.copyHex,
  copyPaletteToClipboard: external.copyPalette,
  copyTextToClipboard: external.copyText,
  readHexColorFromClipboard: external.readHex,
  readPaletteFromClipboard: external.readPalette,
}));

vi.mock('@/lib/platform/eyeDropper', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/eyeDropper')>()),
  eyeDropperSupported: external.eyeDropperSupported,
  pickScreenColor: external.pickScreenColor,
}));

import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { hexToRgba, hsvToRgb, rgbToHsv, rgbaToHex } from '@/lib/color/color';
import { colorContrastReadoutMeta, colorContrastSummary } from '@/lib/color/colorContrast';
import { colorHarmonySwatches } from '@/lib/color/colorHarmony';
import { hueFromUnit, hueToUnit } from '@/lib/color/colorPickerControls';
import { savedPaletteCssTokensText, SAVED_PALETTE_UNDO_COPY } from '@/lib/shell/savedColors';
import { colorToneSwatches } from '@/lib/color/colorTones';
import { createBlankDocument } from '@/model/Document';
import type { PickedColorReadout } from '@/model/EditorValueTypes';
import {
  DEFAULT_BACKGROUND_COLOR,
  DEFAULT_FOREGROUND_COLOR,
  useEditorStore,
} from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ColorPanel } from './ColorPanel';
import { SampleColorActions } from './color/SampleColorActions';
import { COLOR_PANEL_MORE_COPY } from './color/colorPanelMoreCopy';
import { PALETTE_REVIEW_COPY } from './color/paletteReviewCopy';
import { EXTRACTED_PALETTE_WORKFLOW_COPY as EXTRACTION } from './color/extractedPaletteCopy';
import { EXTRACTED_PALETTE_REVIEW_COPY as EXTRACTED } from './palette-extraction-lazy/extractedPaletteCopy';

interface TestCanvasActions {
  captureImagePalette: ReturnType<typeof vi.fn>;
  showToast: ReturnType<typeof vi.fn>;
}

interface PointerHarness {
  hasPointerCapture: ReturnType<typeof vi.fn<(pointerId: number) => boolean>>;
  releasePointerCapture: ReturnType<typeof vi.fn<(pointerId: number) => void>>;
  setPointerCapture: ReturnType<typeof vi.fn<(pointerId: number) => void>>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

const DEFAULT_TEST_FOREGROUND = '#336699';
const DEFAULT_TEST_BACKGROUND = '#abcdef';

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return <>{children}</>;
}

function renderPanel(): TestCanvasActions {
  const actions: TestCanvasActions = {
    captureImagePalette: vi.fn(async () => {
      const document = useEditorStore.getState().document;
      return document ? { colors: ['#123456', '#abcdef', '#fedcba'], documentId: document.id,
        documentName: document.name, revision: document.revision } : null;
    }),
    showToast: vi.fn(),
  };

  render(
    <CanvasActionsProvider>
      <ActionsRegistrar actions={actions as unknown as CanvasActions}>
        <TooltipProvider>
          <ColorPanel />
        </TooltipProvider>
      </ActionsRegistrar>
    </CanvasActionsProvider>,
  );

  return actions;
}

async function applyPaletteReview(user: ReturnType<typeof userEvent.setup>, incomingCount: number) {
  await waitFor(() => expect(screen.getByText(PALETTE_REVIEW_COPY.ready(incomingCount))).toBeTruthy());
  await user.click(screen.getByRole('button', { name: PALETTE_REVIEW_COPY.apply }));
}

function resetColorState(): void {
  useEditorStore.setState({
    hubOpen: false,
    experienceMode: 'pro',
    zenMode: false,
    showPanels: true,
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, color: false },
    backgroundColor: DEFAULT_TEST_BACKGROUND,
    document: null,
    foregroundColor: DEFAULT_TEST_FOREGROUND,
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: [],
    recentColors: [],
    savedColors: [],
  });
}

function foregroundHsv(color = useEditorStore.getState().foregroundColor) {
  const rgba = hexToRgba(color);
  return rgbToHsv(rgba.r, rgba.g, rgba.b);
}

function expectedSaturationValueKeyColor(
  color: string,
  key: 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'End' | 'Home',
  shiftKey = false,
): string {
  const hsv = foregroundHsv(color);
  const step = shiftKey ? 0.1 : 0.01;
  let saturation = hsv.s;
  let value = hsv.v;

  if (key === 'ArrowLeft') saturation -= step;
  if (key === 'ArrowRight') saturation += step;
  if (key === 'ArrowDown') value -= step;
  if (key === 'ArrowUp') value += step;
  if (key === 'Home') saturation = 0;
  if (key === 'End') saturation = 1;

  return rgbaToHex(hsvToRgb(
    hsv.h,
    Math.min(1, Math.max(0, saturation)),
    Math.min(1, Math.max(0, value)),
  ));
}

function expectedHueKeyColor(
  color: string,
  key: 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'End' | 'Home',
  shiftKey = false,
): string {
  const hsv = foregroundHsv(color);
  const step = shiftKey ? 10 : 1;
  let hue = hsv.h;

  if (key === 'ArrowLeft' || key === 'ArrowDown') hue -= step;
  if (key === 'ArrowRight' || key === 'ArrowUp') hue += step;
  if (key === 'Home') hue = 0;
  if (key === 'End') hue = 359;

  return rgbaToHex(hsvToRgb(hueFromUnit(hueToUnit(hue)), hsv.s, hsv.v));
}

function installPointerHarness(element: HTMLButtonElement, width = 100, height = 100): PointerHarness {
  let capturedPointerId: number | null = null;
  const harness: PointerHarness = {
    hasPointerCapture: vi.fn((pointerId) => capturedPointerId === pointerId),
    releasePointerCapture: vi.fn((pointerId) => {
      if (capturedPointerId === pointerId) capturedPointerId = null;
    }),
    setPointerCapture: vi.fn((pointerId) => {
      capturedPointerId = pointerId;
    }),
  };

  Object.defineProperties(element, {
    hasPointerCapture: { configurable: true, value: harness.hasPointerCapture },
    releasePointerCapture: { configurable: true, value: harness.releasePointerCapture },
    setPointerCapture: { configurable: true, value: harness.setPointerCapture },
  });
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    bottom: height,
    height,
    left: 0,
    right: width,
    toJSON: () => ({}),
    top: 0,
    width,
    x: 0,
    y: 0,
  });

  return harness;
}

function firePointer(
  element: HTMLElement,
  type: 'pointercancel' | 'pointerdown' | 'pointermove' | 'pointerup',
  { clientX, clientY, pointerId, button = 0, isPrimary = true }: {
    clientX: number;
    clientY: number;
    pointerId: number;
    button?: number;
    isPrimary?: boolean;
  },
): boolean {
  const event = new MouseEvent(type, {
    bubbles: true,
    button,
    cancelable: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'isPrimary', { value: isPrimary });
  return fireEvent(element, event);
}

function recordPickedColor(readout: PickedColorReadout): void {
  act(() => {
    useEditorStore.getState().recordPickedColor(readout);
  });
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden], [inert]') ? [new DOMRect(0, 0, 288, 600)] : []) as unknown as DOMRectList;
  });
  external.copyHex.mockReset().mockImplementation(async (color) => color.toUpperCase());
  external.copyPalette.mockReset().mockImplementation(async (colors) => colors.length);
  external.copyText.mockReset().mockResolvedValue(undefined);
  external.eyeDropperSupported.mockReset().mockReturnValue(true);
  external.pickScreenColor.mockReset().mockResolvedValue(null);
  external.readHex.mockReset().mockResolvedValue('#abcdef');
  external.readPalette.mockReset().mockResolvedValue(['#abcdef']);
  resetColorState();
});

afterEach(() => {
  cleanup();
  resetColorState();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const swatchTip = () => [...document.querySelectorAll('[data-gimpshop-tooltip]')].find((el) => el.getAttribute('data-state') !== 'closed' && /^Foreground color/.test(el.textContent ?? '')) ?? null;

describe('picker sample copy lifetime', () => {
  it('does not publish a copied result after the displayed sample changes', async () => {
    const pending = deferred<string>();
    external.copyHex.mockReturnValueOnce(pending.promise);
    const onReview = vi.fn();
    const view = render(<SampleColorActions context="Merged image" hex="#123456" name="Picker sample" onReview={onReview} />);

    fireEvent.click(screen.getByRole('button', { name: PALETTE_REVIEW_COPY.sampleCopyLabel('Picker sample', '#123456') }));
    view.rerender(<SampleColorActions context="Merged image" hex="#abcdef" name="New sample" onReview={onReview} />);
    await act(async () => { pending.resolve('#123456'); await pending.promise; });

    expect(external.copyHex).toHaveBeenCalledOnce();
    expect(external.copyHex).toHaveBeenCalledWith('#123456');
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('');
    expect(onReview).not.toHaveBeenCalled();
  });
});

describe('ColorPanel color editing', () => {
  it('keeps the foreground swatch tooltip shut while its picker is open and after it closes', () => {
    vi.useFakeTimers();
    try {
      renderPanel();
      const swatch = document.querySelector<HTMLElement>('button[data-color-swatch][aria-label^="Foreground color"]')!;
      fireEvent.click(swatch);
      fireEvent.pointerMove(swatch, { pointerType: 'mouse' });
      act(() => { vi.advanceTimersByTime(600); });
      expect(swatchTip()).toBeNull();
      fireEvent.click(swatch);
      // Closing hands focus back to the swatch (a keyboard tooltip is fine); once the pointer and focus leave, nothing is stuck.
      act(() => { vi.advanceTimersByTime(600); });
      fireEvent.pointerLeave(swatch, { pointerType: 'mouse' });
      fireEvent.focusOut(swatch);
      act(() => { vi.advanceTimersByTime(600); });
      expect(swatchTip()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('routes native inputs, target buttons, swatches, swap, and reset into the correct store colors', async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(document.querySelector('input[type="color"]')).toBeNull();
    const backgroundSwatch = document.querySelector<HTMLElement>('button[data-color-swatch][aria-label^="Background color"]')!;
    const foregroundSwatch = document.querySelector<HTMLElement>('button[data-color-swatch][aria-label^="Foreground color"]')!;
    // Opens the in-app picker, types a hex and closes it again.
    const pickHex = (swatch: HTMLElement, value: string) => {
      const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
      fireEvent.change(hex, { target: { value } });
      fireEvent.keyDown(hex, { key: 'Enter' });
      fireEvent.click(swatch);
    };

    fireEvent.click(backgroundSwatch);
    expect(screen.getByRole('button', { name: /^Select background color target/ }).getAttribute('aria-pressed')).toBe('true');
    pickHex(backgroundSwatch, '#123456');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');

    await user.click(screen.getByRole('button', { name: 'Use palette color #EF4444 for background' }));
    expect(useEditorStore.getState().backgroundColor).toBe('#ef4444');

    fireEvent.click(foregroundSwatch);
    pickHex(foregroundSwatch, '#fedcba');
    expect(useEditorStore.getState().foregroundColor).toBe('#fedcba');

    await user.click(screen.getByRole('button', { name: /^Select background color target/ }));
    await user.click(screen.getByRole('button', { name: 'Use palette color #3B82F6 for background' }));
    expect(useEditorStore.getState().backgroundColor).toBe('#3b82f6');

    await user.click(screen.getByRole('button', { name: /^Select foreground color target/ }));
    await user.click(screen.getByRole('button', { name: 'Use palette color #22C55E for foreground' }));
    expect(useEditorStore.getState().foregroundColor).toBe('#22c55e');

    await user.click(screen.getByRole('button', { name: /^Swap foreground and background colors/ }));
    expect(useEditorStore.getState()).toMatchObject({
      backgroundColor: '#22c55e',
      foregroundColor: '#3b82f6',
    });

    await user.click(screen.getByRole('button', { name: /^Reset foreground and background colors/ }));
    expect(useEditorStore.getState()).toMatchObject({
      backgroundColor: DEFAULT_BACKGROUND_COLOR,
      foregroundColor: DEFAULT_FOREGROUND_COLOR,
    });
  });

  it('commits normalized HEX on Enter, retains invalid blur input for correction, and restores a valid draft on Escape', async () => {
    const user = userEvent.setup();
    renderPanel();
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: /^Foreground HEX color/ });

    await user.clear(input);
    await user.type(input, '#AbC');
    expect(useEditorStore.getState().foregroundColor).toBe(DEFAULT_TEST_FOREGROUND);
    await user.keyboard('{Enter}');
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(input.value).toBe('#aabbcc');

    await user.clear(input);
    await user.type(input, 'not-a-color');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Invalid foreground HEX. Use #RGB or #RRGGBB.')).toBeTruthy();
    await user.tab();
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(input.value).toBe('not-a-color');
    expect(input.getAttribute('aria-invalid')).toBe('true');

    await user.click(input);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('not-a-color');
    await user.clear(input);
    await user.type(input, '#123456');
    await user.keyboard('{Escape}');
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(input.value).toBe('#aabbcc');
  });

  it('clamps and rounds every RGB channel before updating the active store color', () => {
    useEditorStore.setState({ foregroundColor: '#112233', recentColors: [] });
    renderPanel();

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground red channel' }), { target: { value: '999' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#ff2233');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground green channel' }), { target: { value: '-20' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#ff0033');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground blue channel' }), { target: { value: '127.6' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#ff0080');
  });

  it('updates and clamps every HSV channel before converting it back into the active store color', () => {
    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: [] });
    renderPanel();

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground hue angle' }), { target: { value: '120' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#00ff00');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground saturation' }), { target: { value: '50' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#80ff80');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground value' }), { target: { value: '25' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#204020');

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground hue angle' }), { target: { value: '999' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#402020');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground saturation' }), { target: { value: '-10' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#404040');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Foreground value' }), { target: { value: '101' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#ffffff');
  });

  it('renders every numeric entry field ahead of the palette grids', () => {
    useEditorStore.setState({ foregroundColor: '#112233', recentColors: [] });
    renderPanel();

    const hexInput = document.querySelector<HTMLInputElement>('#color-panel-active-hex');
    if (!hexInput) throw new Error('Expected the active HEX input to render');
    const redInput = screen.getByRole('spinbutton', { name: 'Foreground red channel' });
    const valueInput = screen.getByRole('spinbutton', { name: 'Foreground value' });
    const swatchesLabel = screen.getByText('Swatches');

    // The palettes are browse-and-click surfaces; everything that SETS the
    // active color has to reach the first screen of a 288px dock column.
    for (const entryField of [hexInput, redInput, valueInput]) {
      expect(entryField.compareDocumentPosition(swatchesLabel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
    }
  });
});

describe('ColorPanel spectrum interaction', () => {
  it('leaves color and capture untouched for secondary-button and nonprimary starts', () => {
    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: [] });
    renderPanel();

    for (const control of [
      screen.getByRole<HTMLButtonElement>('button', { name: /^Set saturation and value\./ }),
      screen.getByRole<HTMLButtonElement>('slider', { name: /^Set hue\./ }),
    ]) {
      const pointer = installPointerHarness(control);
      expect(firePointer(control, 'pointerdown', { clientX: 50, clientY: 50, pointerId: 1, button: 2 })).toBe(true);
      expect(firePointer(control, 'pointerdown', { clientX: 50, clientY: 50, pointerId: 2, isPrimary: false })).toBe(true);
      expect(pointer.setPointerCapture).not.toHaveBeenCalled();
      expect(useEditorStore.getState().foregroundColor).toBe('#ff0000');
      expect(useEditorStore.getState().recentColors).toEqual([]);
    }
  });

  it('maps saturation/value pointer capture, captured moves, and release into store colors', () => {
    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: [] });
    renderPanel();
    const control = screen.getByRole<HTMLButtonElement>('button', { name: /^Set saturation and value\./ });
    const pointer = installPointerHarness(control);

    firePointer(control, 'pointermove', { clientX: 0, clientY: 0, pointerId: 7 });
    expect(useEditorStore.getState().foregroundColor).toBe('#ff0000');

    expect(firePointer(control, 'pointerdown', { clientX: 0, clientY: 0, pointerId: 7 })).toBe(false);
    expect(pointer.setPointerCapture).toHaveBeenCalledWith(7);
    expect(useEditorStore.getState().foregroundColor).toBe('#ffffff');

    firePointer(control, 'pointermove', { clientX: 100, clientY: 100, pointerId: 7 });
    expect(useEditorStore.getState().foregroundColor).toBe('#000000');
    firePointer(control, 'pointerup', { clientX: 100, clientY: 100, pointerId: 7 });
    expect(pointer.releasePointerCapture).toHaveBeenCalledWith(7);
  });

  it('implements every saturation/value key path, both step sizes, and ignores unrelated keys', () => {
    renderPanel();
    const cases: Array<{
      key: 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'End' | 'Home';
      shiftKey?: boolean;
    }> = [
      { key: 'ArrowLeft' },
      { key: 'ArrowRight', shiftKey: true },
      { key: 'ArrowDown' },
      { key: 'ArrowUp', shiftKey: true },
      { key: 'Home' },
      { key: 'End' },
    ];

    for (const { key, shiftKey = false } of cases) {
      const before = '#804020';
      act(() => useEditorStore.setState({ foregroundColor: before, recentColors: [] }));
      const control = screen.getByRole('button', { name: /^Set saturation and value\./ });
      expect(fireEvent.keyDown(control, { key, shiftKey })).toBe(false);
      expect(useEditorStore.getState().foregroundColor).toBe(expectedSaturationValueKeyColor(before, key, shiftKey));
    }

    const beforeUnhandled = useEditorStore.getState().foregroundColor;
    const control = screen.getByRole('button', { name: /^Set saturation and value\./ });
    expect(fireEvent.keyDown(control, { key: 'PageUp' })).toBe(true);
    expect(useEditorStore.getState().foregroundColor).toBe(beforeUnhandled);
  });

  it('maps hue pointer capture and captured movement into the store', () => {
    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: [] });
    renderPanel();
    const slider = screen.getByRole<HTMLButtonElement>('slider', { name: /^Set hue\./ });
    const pointer = installPointerHarness(slider);

    firePointer(slider, 'pointermove', { clientX: 25, clientY: 0, pointerId: 11 });
    expect(useEditorStore.getState().foregroundColor).toBe('#ff0000');

    expect(firePointer(slider, 'pointerdown', { clientX: 50, clientY: 0, pointerId: 11 })).toBe(false);
    expect(pointer.setPointerCapture).toHaveBeenCalledWith(11);
    expect(useEditorStore.getState().foregroundColor).toBe(rgbaToHex(hsvToRgb(hueFromUnit(0.5), 1, 1)));

    firePointer(slider, 'pointermove', { clientX: 75, clientY: 0, pointerId: 11 });
    expect(useEditorStore.getState().foregroundColor).toBe(rgbaToHex(hsvToRgb(hueFromUnit(0.75), 1, 1)));
    firePointer(slider, 'pointerup', { clientX: 75, clientY: 0, pointerId: 11 });
    expect(pointer.releasePointerCapture).toHaveBeenCalledWith(11);
  });

  it('implements every hue key path, both step sizes, and ignores unrelated keys', () => {
    renderPanel();
    const cases: Array<{
      key: 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'End' | 'Home';
      shiftKey?: boolean;
    }> = [
      { key: 'ArrowLeft' },
      { key: 'ArrowRight', shiftKey: true },
      { key: 'ArrowDown' },
      { key: 'ArrowUp' },
      { key: 'Home' },
      { key: 'End' },
    ];

    for (const { key, shiftKey = false } of cases) {
      const before = '#20a0a0';
      act(() => useEditorStore.setState({ foregroundColor: before, recentColors: [] }));
      const slider = screen.getByRole('slider', { name: /^Set hue\./ });
      expect(fireEvent.keyDown(slider, { key, shiftKey })).toBe(false);
      expect(useEditorStore.getState().foregroundColor).toBe(expectedHueKeyColor(before, key, shiftKey));
    }

    const beforeUnhandled = useEditorStore.getState().foregroundColor;
    const slider = screen.getByRole('slider', { name: /^Set hue\./ });
    expect(fireEvent.keyDown(slider, { key: 'PageUp' })).toBe(true);
    expect(useEditorStore.getState().foregroundColor).toBe(beforeUnhandled);
  });

  it('keeps a captured foreground transaction bound through a second pointer and target switch', () => {
    const foregroundStart = '#ff0000';
    const backgroundStart = '#00ff00';
    useEditorStore.setState({
      backgroundColor: backgroundStart,
      foregroundColor: foregroundStart,
      recentColors: [],
    });
    renderPanel();
    const control = screen.getByRole<HTMLButtonElement>('button', { name: /^Set saturation and value\./ });
    const pointer = installPointerHarness(control);

    firePointer(control, 'pointerdown', { clientX: 25, clientY: 25, pointerId: 7 });
    const afterStart = useEditorStore.getState().foregroundColor;
    expect(afterStart).toBe('#bf8f8f');

    // A second pointer cannot steal the first transaction or its capture.
    firePointer(control, 'pointerdown', { clientX: 100, clientY: 100, pointerId: 8 });
    firePointer(control, 'pointermove', { clientX: 0, clientY: 0, pointerId: 8 });
    expect(useEditorStore.getState().foregroundColor).toBe(afterStart);
    expect(pointer.setPointerCapture).toHaveBeenCalledTimes(1);

    // Switching the visible target must not change the captured transaction's target or hue.
    fireEvent.click(screen.getByRole('button', { name: /^Select background color target/ }));
    firePointer(control, 'pointermove', { clientX: 75, clientY: 25, pointerId: 7 });
    expect(useEditorStore.getState()).toMatchObject({
      backgroundColor: backgroundStart,
      foregroundColor: rgbaToHex(hsvToRgb(0, 0.75, 0.75)),
    });

    firePointer(control, 'pointerup', { clientX: 75, clientY: 25, pointerId: 7 });
    expect(pointer.releasePointerCapture).toHaveBeenCalledWith(7);
    expect(useEditorStore.getState().recentColors).toEqual([rgbaToHex(hsvToRgb(0, 0.75, 0.75))]);
  });

  it('cancels only the bound pointer transaction and restores its original target without a recent color', () => {
    const foregroundStart = '#ff0000';
    const backgroundStart = '#00ff00';
    useEditorStore.setState({
      backgroundColor: backgroundStart,
      foregroundColor: foregroundStart,
      recentColors: ['#112233'],
    });
    renderPanel();
    const control = screen.getByRole<HTMLButtonElement>('button', { name: /^Set saturation and value\./ });
    const pointer = installPointerHarness(control);

    firePointer(control, 'pointerdown', { clientX: 25, clientY: 25, pointerId: 19 });
    firePointer(control, 'pointerdown', { clientX: 100, clientY: 100, pointerId: 20 });
    fireEvent.click(screen.getByRole('button', { name: /^Select background color target/ }));
    firePointer(control, 'pointercancel', { clientX: 100, clientY: 100, pointerId: 20 });
    expect(useEditorStore.getState().foregroundColor).toBe('#bf8f8f');

    firePointer(control, 'pointercancel', { clientX: 25, clientY: 25, pointerId: 19 });
    expect(pointer.releasePointerCapture).toHaveBeenCalledWith(19);
    expect(useEditorStore.getState()).toMatchObject({
      backgroundColor: backgroundStart,
      foregroundColor: foregroundStart,
      recentColors: ['#112233'],
    });
  });
});

describe('ColorPanel numeric and HEX transactions', () => {
  it('previews RGB and HSV changes live, then publishes one recent color on commit', () => {
    useEditorStore.setState({ foregroundColor: '#112233', recentColors: ['#010203'] });
    renderPanel();

    const red = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Foreground red channel' });
    fireEvent.focus(red);
    fireEvent.change(red, { target: { value: '64' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#402233');
    expect(useEditorStore.getState().recentColors).toEqual(['#010203']);
    fireEvent.blur(red);
    expect(useEditorStore.getState().recentColors).toEqual(['#402233', '#010203']);

    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: ['#010203'] });
    const hue = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Foreground hue angle' });
    fireEvent.focus(hue);
    fireEvent.change(hue, { target: { value: '120' } });
    expect(useEditorStore.getState().foregroundColor).toBe('#00ff00');
    expect(useEditorStore.getState().recentColors).toEqual(['#010203']);
    fireEvent.keyDown(hue, { key: 'Enter' });
    expect(useEditorStore.getState().recentColors).toEqual(['#00ff00', '#010203']);
  });

  it('restores an escaped numeric edit through a real blur without publishing a recent color', () => {
    useEditorStore.setState({ foregroundColor: '#112233', recentColors: ['#010203'] });
    renderPanel();

    const saturation = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Foreground saturation' });
    fireEvent.focus(saturation);
    fireEvent.change(saturation, { target: { value: '90' } });
    expect(useEditorStore.getState().foregroundColor).not.toBe('#112233');
    fireEvent.keyDown(saturation, { key: 'Escape' });
    fireEvent.blur(saturation);

    expect(useEditorStore.getState().foregroundColor).toBe('#112233');
    expect(useEditorStore.getState().recentColors).toEqual(['#010203']);
  });

  it('does not stale-commit an escaped HEX draft when the field really blurs', async () => {
    useEditorStore.setState({ foregroundColor: '#112233', recentColors: ['#010203'] });
    renderPanel();
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: /^Foreground HEX color/ });
    const user = userEvent.setup();

    await user.clear(hex);
    await user.type(hex, '#abcdef');
    expect(useEditorStore.getState().foregroundColor).toBe('#112233');
    fireEvent.keyDown(hex, { key: 'Escape' });
    fireEvent.blur(hex);

    expect(useEditorStore.getState().foregroundColor).toBe('#112233');
    expect(useEditorStore.getState().recentColors).toEqual(['#010203']);
    expect(hex.value).toBe('#112233');
  });
});

/** The Saved row keeps Add swatch in view and folds the other actions into one menu; open it, pick the item. */
async function choosePaletteAction(user: ReturnType<typeof userEvent.setup>, name: string | RegExp) {
  await user.click(screen.getByRole('button', { name: 'More palette actions' }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

describe('ColorPanel saved palette transactions', () => {
  it('reports the exact 24-color bulk eviction and restores it through the mounted Undo action', async () => {
    const initial = Array.from({ length: 24 }, (_, index) => '#' + (index + 1).toString(16).padStart(6, '0'));
    useEditorStore.setState({ foregroundColor: '#abcdef', recentColors: [], savedColors: initial });
    external.readPalette.mockResolvedValue(['#abcdef', '#fedcba']);
    const user = userEvent.setup();
    const actions = renderPanel();

    await choosePaletteAction(user, 'Paste HEX/CSS palette from clipboard');
    await applyPaletteReview(user, 2);
    await waitFor(() => expect(useEditorStore.getState().savedColors).toEqual(['#abcdef', '#fedcba', ...initial.slice(0, 22)]));
    expect(useEditorStore.getState().savedPaletteUndo).toEqual(initial);
    expect(actions.showToast).toHaveBeenCalledWith('Saved 2 colors; replaced #000017, #000018; 24 saved colors now.', 'success');

    await user.click(screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label }));
    expect(useEditorStore.getState().savedColors).toEqual(initial);
    expect(useEditorStore.getState().savedPaletteUndo).toBeNull();
    expect(JSON.parse(localStorage.getItem('gimpshop.savedColors.v1') ?? 'null')).toEqual(initial);

    const unavailableUndo = screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label });
    expect(unavailableUndo.getAttribute('aria-disabled')).toBe('true');
    unavailableUndo.focus();
    expect(document.activeElement).toBe(unavailableUndo);
    await user.keyboard('{Enter}');
    expect(useEditorStore.getState().savedColors).toEqual(initial);
  });

  it('restores a palette in memory when Undo persistence rejects its write', async () => {
    const initial = Array.from({ length: 24 }, (_, index) => '#' + (index + 1).toString(16).padStart(6, '0'));
    useEditorStore.setState({ foregroundColor: '#abcdef', recentColors: [], savedColors: initial });
    external.readPalette.mockResolvedValue(['#abcdef', '#fedcba']);
    renderPanel();
    const user = userEvent.setup();
    await choosePaletteAction(user, 'Paste HEX/CSS palette from clipboard');
    await applyPaletteReview(user, 2);
    await waitFor(() => expect(useEditorStore.getState().savedPaletteUndo).toEqual(initial));

    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage full');
    });
    try {
      expect(() => fireEvent.click(screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label }))).not.toThrow();
      expect(useEditorStore.getState().savedColors).toEqual(initial);
      expect(useEditorStore.getState().savedPaletteUndo).toBeNull();
    } finally {
      setItem.mockRestore();
    }
  });
});

describe('ColorPanel contrast and external color actions', () => {
  it('copies both contrast formats, saves the exact pair, and applies the readable foreground suggestion', async () => {
    useEditorStore.setState({
      backgroundColor: '#ffffff',
      foregroundColor: '#777777',
      recentColors: [],
      savedColors: [],
    });
    const user = userEvent.setup();
    const actions = renderPanel();

    await user.click(screen.getByRole('button', { name: /^Copy contrast summary for foreground/ }));
    await user.click(screen.getByRole('button', { name: /^Copy CSS color tokens for foreground/ }));
    await waitFor(() => expect(external.copyText).toHaveBeenCalledTimes(2));
    expect(external.copyText.mock.calls[0]?.[0]).toContain('FG #777777 on BG #FFFFFF');
    expect(external.copyText.mock.calls[1]?.[0]).toContain('--gimpshop-fg: #777777;');

    await user.click(screen.getByRole('button', { name: /^Save contrast pair foreground/ }));
    await applyPaletteReview(user, 2);
    expect(useEditorStore.getState().savedColors).toEqual(['#777777', '#ffffff']);
    expect(actions.showToast).toHaveBeenCalledWith('Saved 2 colors; 2 saved colors now.', 'success');

    await user.click(screen.getByRole('button', { name: /^Set foreground to readable #000000/ }));
    expect(useEditorStore.getState().foregroundColor).toBe('#000000');
  });

  it('copies, pastes, and picks the active color through the external ports while preserving store wiring', async () => {
    external.readHex.mockResolvedValue('#abcdef');
    external.pickScreenColor.mockResolvedValue('#12AB34');
    const user = userEvent.setup();
    const actions = renderPanel();

    await user.click(screen.getByRole('button', { name: /^Copy foreground HEX/ }));
    await waitFor(() => expect(external.copyHex).toHaveBeenCalledWith(DEFAULT_TEST_FOREGROUND));
    expect(actions.showToast).toHaveBeenCalledWith('Copied #336699', 'success');

    expect(screen.queryByRole('button', { name: /^Copy foreground CSS token/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Paste HEX/CSS color to foreground' }));
    await waitFor(() => expect(useEditorStore.getState().foregroundColor).toBe('#abcdef'));
    expect(actions.showToast).toHaveBeenCalledWith('Pasted #ABCDEF to foreground', 'success');

    await user.click(screen.getByRole('button', { name: 'Pick foreground color from screen' }));
    await waitFor(() => expect(useEditorStore.getState().foregroundColor).toBe('#12ab34'));
    expect(actions.showToast).toHaveBeenCalledWith('Picked #12ab34', 'success');
  });

  it('ignores a delayed Pick after the target switches away and back', async () => {
    const pending = deferred<string | null>();
    external.pickScreenColor.mockReturnValueOnce(pending.promise);
    const actions = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Pick foreground color from screen' }));
    expect(external.pickScreenColor).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /^Select background color target/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Select foreground color target/ }));
    await act(async () => { pending.resolve('#12ab34'); await pending.promise; });

    expect(useEditorStore.getState().foregroundColor).toBe(DEFAULT_TEST_FOREGROUND);
    expect(useEditorStore.getState().recentColors).toEqual([]);
    expect(actions.showToast).not.toHaveBeenCalled();
  });

  it('lets a newer Paste win over an older result, and preserves a later HEX draft', async () => {
    const old = deferred<string>();
    const later = deferred<string>();
    external.readHex.mockReturnValueOnce(old.promise).mockReturnValueOnce(later.promise);
    const actions = renderPanel();
    const paste = screen.getByRole('button', { name: 'Paste HEX/CSS color to foreground' });

    fireEvent.click(paste);
    fireEvent.click(paste);
    await act(async () => { later.resolve('#123456'); await later.promise; });
    expect(useEditorStore.getState().foregroundColor).toBe('#123456');
    expect(useEditorStore.getState().recentColors).toContain('#123456');

    await act(async () => { old.resolve('#abcdef'); await old.promise; });
    expect(useEditorStore.getState().foregroundColor).toBe('#123456');
    expect(actions.showToast).toHaveBeenCalledTimes(1);

    const latest = deferred<string>();
    external.readHex.mockReturnValueOnce(latest.promise);
    fireEvent.click(paste);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: /^Foreground HEX color/ });
    fireEvent.change(input, { target: { value: '#ffeeaa' } });
    await act(async () => { latest.resolve('#fedcba'); await latest.promise; });
    expect(input.value).toBe('#ffeeaa');
    expect(useEditorStore.getState().foregroundColor).toBe('#123456');
    expect(actions.showToast).toHaveBeenCalledTimes(1);
  });

  it('keeps cancellation silent and reports real eyedropper or clipboard failures without mutating the color', async () => {
    const abort = new Error('cancelled');
    abort.name = 'AbortError';
    const denied = new Error('Clipboard denied');
    denied.name = 'NotAllowedError';
    external.copyHex.mockRejectedValueOnce(denied);
    external.pickScreenColor
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(abort)
      .mockRejectedValueOnce(new Error('Picker unavailable'));
    const user = userEvent.setup();
    const actions = renderPanel();

    await user.click(screen.getByRole('button', { name: /^Copy foreground HEX/ }));
    await waitFor(() => expect(actions.showToast).toHaveBeenCalledWith(expect.stringContaining(CLIPBOARD_COPY.permission), 'error'));
    expect(actions.showToast).not.toHaveBeenCalledWith(expect.stringContaining(denied.message), 'error');
    const toastCount = actions.showToast.mock.calls.length;

    const picker = screen.getByRole('button', { name: 'Pick foreground color from screen' });
    await user.click(picker);
    await waitFor(() => expect(external.pickScreenColor).toHaveBeenCalledTimes(1));
    expect(useEditorStore.getState().foregroundColor).toBe(DEFAULT_TEST_FOREGROUND);
    expect(actions.showToast).toHaveBeenCalledTimes(toastCount);

    await user.click(picker);
    await waitFor(() => expect(external.pickScreenColor).toHaveBeenCalledTimes(2));
    expect(actions.showToast).toHaveBeenCalledTimes(toastCount);

    await user.click(picker);
    await waitFor(() => expect(actions.showToast).toHaveBeenCalledWith('Could not pick a screen color.', 'error'));
    expect(useEditorStore.getState().foregroundColor).toBe(DEFAULT_TEST_FOREGROUND);
  });
});

describe('ColorPanel saved, recent, and generated palettes', () => {
  it('runs every saved-palette action and preserves the exact store results', async () => {
    useEditorStore.setState({
      document: createBlankDocument(8, 8, 'Palette source'),
      recentColors: [],
      savedColors: ['#0000ff', '#ff0000', '#00ff00'],
    });
    external.readPalette.mockResolvedValue(['#abcdef', '#fedcba']);
    const user = userEvent.setup();
    const actions = renderPanel();

    await choosePaletteAction(user, EXTRACTION.launch + '\u2026');
    await screen.findByText(EXTRACTION.ready);
    expect(actions.captureImagePalette).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().savedColors).toEqual(['#0000ff', '#ff0000', '#00ff00']);
    await user.click(screen.getByRole('button', { name: EXTRACTION.cancel }));

    await choosePaletteAction(user, 'Copy 3 saved colors');
    await choosePaletteAction(user, 'Copy 3 saved colors as CSS tokens');
    await waitFor(() => expect(external.copyPalette).toHaveBeenCalledWith(['#0000ff', '#ff0000', '#00ff00']));
    expect(external.copyText).toHaveBeenCalledWith(savedPaletteCssTokensText(['#0000ff', '#ff0000', '#00ff00']));

    await choosePaletteAction(user, 'Sort 3 saved colors by hue');
    expect(useEditorStore.getState().savedColors).toEqual(['#ff0000', '#00ff00', '#0000ff']);

    await user.click(screen.getByRole('button', { name: 'Save active color #336699' }));
    expect(useEditorStore.getState().savedColors[0]).toBe(DEFAULT_TEST_FOREGROUND);

    // A saved swatch is a toggle in both states: an unselected one says so
    // rather than presenting as a plain button until it happens to be active.
    expect(
      screen.getByRole('button', { name: 'Use saved color #FF0000 for foreground' }).getAttribute('aria-pressed'),
    ).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Use saved color #FF0000 for foreground' }));
    expect(useEditorStore.getState().foregroundColor).toBe('#ff0000');
    expect(
      screen.getByRole('button', { name: 'Use saved color #FF0000 for foreground' }).getAttribute('aria-pressed'),
    ).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Remove saved color #0000FF' }));
    expect(useEditorStore.getState().savedColors).not.toContain('#0000ff');

    await choosePaletteAction(user, 'Paste HEX/CSS palette from clipboard');
    await applyPaletteReview(user, 2);
    await waitFor(() => expect(useEditorStore.getState().savedColors.slice(0, 2)).toEqual(['#abcdef', '#fedcba']));

    await choosePaletteAction(user, /^Clear \d+ saved colors…$/);
    expect(screen.getByRole('alertdialog', { name: 'Clear Saved Palette' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear Palette' }));
    await waitFor(() => expect(useEditorStore.getState().savedColors).toEqual([]));
  });

  it('marks the Clear saved colors menu item as destructive and no other palette action', async () => {
    useEditorStore.setState({ foregroundColor: '#abcdef', recentColors: [], savedColors: ['#112233', '#445566'] });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'More palette actions' }));
    const clear = await screen.findByRole('menuitem', { name: /^Clear \d+ saved colors…$/ });
    expect(clear.getAttribute('data-tone')).toBe('danger');
    expect(clear.className).toContain('data-[highlighted]:bg-danger-surface');
    const others = screen.getAllByRole('menuitem').filter((item) => item !== clear);
    expect(others.length).toBeGreaterThan(0);
    for (const item of others) expect(item.hasAttribute('data-tone')).toBe(false);
  });

  it('keeps the remove badge reachable on a device with no hover, without stealing the select tap', async () => {
    useEditorStore.setState({
      document: createBlankDocument(8, 8, 'Palette source'),
      recentColors: [],
      savedColors: ['#0000ff', '#ff0000'],
    });
    const user = userEvent.setup();
    renderPanel();

    const remove = screen.getByRole('button', { name: 'Remove saved color #0000FF' });

    // `opacity-0` with a hover/self-focus reveal is invisible on touch, and the
    // focus reveal lands only after the tap meant to hit it. The coarse-pointer
    // clause is the only thing that makes the control exist on a tablet.
    expect(remove.className).toContain('[@media(pointer:coarse)]:opacity-100');
    // Keyboard arrival at the swatch reveals its remove action too, matching the
    // Projects surfaces.
    expect(remove.className).toContain('group-focus-within:opacity-100');
    // The badge now clears the 24px floor on a coarse pointer — but only there,
    // and only because the grid grew with it (the next case pins that half).
    expect(remove.className).toContain('[@media(pointer:coarse)]:h-6');
    expect(remove.className).toContain('[@media(pointer:coarse)]:w-6');
    // The fine-pointer path is deliberately unchanged: a 14px hover badge in an
    // eight-column grid is the desktop density this panel was designed at.
    expect(remove.className).toContain('h-3.5');

    // An ordinary press on the swatch still selects; the always-visible badge
    // sits beside the select target rather than in front of it.
    await user.click(screen.getByRole('button', { name: 'Use saved color #0000FF for foreground' }));
    expect(useEditorStore.getState().foregroundColor).toBe('#0000ff');
    expect(useEditorStore.getState().savedColors).toContain('#0000ff');
  });

  it('gives the saved palette a coarse-pointer grid that can hold a 24px badge', () => {
    // A 24px badge on a ~21px cell would cover its own swatch and the next one
    // along, so the grid has to grow with the badge or neither may grow. jsdom
    // does no layout: this is a class pin, and the geometry it stands for is
    // the arithmetic recorded beside the badge in ColorPanel.tsx — cell ~43px
    // at the 240px dock, 4px of clearance, gap-driven and width-independent.
    useEditorStore.setState({
      document: createBlankDocument(8, 8, 'Palette source'),
      recentColors: [],
      savedColors: ['#0000ff', '#ff0000'],
    });
    renderPanel();

    const swatch = screen.getByRole('button', { name: 'Use saved color #0000FF for foreground' });
    const grid = swatch.closest('.group')?.parentElement;

    expect(grid?.className).toContain('grid-cols-8');
    expect(grid?.className).toContain('gap-1');
    expect(grid?.className).toContain('[@media(pointer:coarse)]:grid-cols-4');
    expect(grid?.className).toContain('[@media(pointer:coarse)]:gap-2');
    expect(swatch.className).toContain('[@media(pointer:coarse)]:h-11');
    // The fine-pointer swatch height is untouched.
    expect(swatch.className).toContain('h-6');
  });

  it('gives the hue rail a coarse-pointer height without moving the desktop one', () => {
    // The rail is the ONLY way to change hue on a touch device with no keyboard, and it shipped
    // 161x12 on the 1024 tablet — the same 44px floor the delete badge above was raised to never
    // reached it. Same shape as that case: jsdom does no layout, so this is a class pin.
    useEditorStore.setState({ foregroundColor: '#336699', recentColors: [] });
    renderPanel();

    const rail = screen.getByRole('slider', { name: /^Set hue\./ });
    const band = rail.querySelector('span');
    const thumb = rail.querySelectorAll('span')[1];

    expect(band?.className).toContain('[@media(pointer:coarse)]:h-6');
    // A 24px rail under a 16px thumb is a target that cannot be seen to move.
    expect(thumb?.className).toContain('[@media(pointer:coarse)]:h-7');
    expect(thumb?.className).toContain('[@media(pointer:coarse)]:w-2');
    // UX9 G4 class 6: the rail's own box is the target, and 12px failed the 24px floor on a fine
    // pointer. The button takes the floor; the band inside it keeps 12px, which in a 288px dock is
    // the desktop density the picker above it was designed at. Coarse renders as it shipped: a
    // 24px box whose band fills it.
    expect(rail.className).toContain('h-6');
    expect(rail.className).not.toContain('h-3 ');
    expect(band?.className).toContain('h-3');
    expect(thumb?.className).toContain('h-4');
    expect(thumb?.className).toContain('w-1.5');
  });

  it('selects, copies, saves, clears, and restores recent colors through the store', async () => {
    useEditorStore.setState({
      foregroundColor: '#abcdef',
      recentColors: ['#112233', '#445566'],
      savedColors: [],
    });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Copy 2 recent colors' }));
    await user.click(screen.getByRole('button', { name: 'Copy 2 recent colors as CSS tokens' }));
    await waitFor(() => expect(external.copyPalette).toHaveBeenCalledWith(['#112233', '#445566']));
    expect(external.copyText).toHaveBeenCalledWith(savedPaletteCssTokensText(['#112233', '#445566']));

    await user.click(screen.getByRole('button', { name: 'Save 2 recent colors' }));
    await applyPaletteReview(user, 2);
    expect(useEditorStore.getState().savedColors).toEqual(['#112233', '#445566']);

    await user.click(screen.getByRole('button', { name: 'Use most recent color #112233 for foreground' }));
    expect(useEditorStore.getState().foregroundColor).toBe('#112233');
    await user.click(screen.getByRole('button', { name: 'Clear 2 recent colors' }));
    expect(useEditorStore.getState().recentColors).toEqual([]);

    act(() => useEditorStore.getState().clearSavedColors());
    await user.click(screen.getByRole('button', {
      name: 'Save current foreground color #112233 to saved colors',
    }));
    expect(useEditorStore.getState().savedColors).toEqual(['#112233']);
  });

  it('copies, saves, and selects both generated palette families', async () => {
    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: [], savedColors: [] });
    const harmony = colorHarmonySwatches('#ff0000');
    const tones = colorToneSwatches('#ff0000');
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Copy 5 colors from harmony' }));
    await user.click(screen.getByRole('button', { name: 'Copy 5 colors from harmony as CSS tokens' }));
    await user.click(screen.getByRole('button', { name: 'Save 5 colors from harmony' }));
    await applyPaletteReview(user, 5);
    await waitFor(() => expect(external.copyPalette).toHaveBeenCalledWith(harmony.map((swatch) => swatch.color)));
    expect(external.copyText).toHaveBeenCalledWith(savedPaletteCssTokensText(harmony.map((swatch) => swatch.color)));
    expect(harmony.every((swatch) => useEditorStore.getState().savedColors.includes(swatch.color))).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Copy 6 colors from tints and shades' }));
    await user.click(screen.getByRole('button', { name: 'Copy 6 colors from tints and shades as CSS tokens' }));
    await user.click(screen.getByRole('button', { name: 'Save 6 colors from tints and shades' }));
    await applyPaletteReview(user, 6);
    await waitFor(() => expect(external.copyPalette).toHaveBeenCalledWith(tones.map((swatch) => swatch.color)));
    expect(external.copyText).toHaveBeenCalledWith(savedPaletteCssTokensText(tones.map((swatch) => swatch.color)));
    expect(tones.every((swatch) => useEditorStore.getState().savedColors.includes(swatch.color))).toBe(true);

    const complement = harmony[0];
    expect(complement).toBeDefined();
    await user.click(screen.getByRole('button', {
      name: 'Use Complement color ' + complement!.color.toUpperCase() + ' for foreground',
    }));
    expect(useEditorStore.getState().foregroundColor).toBe(complement!.color);

    const tint = colorToneSwatches(complement!.color)[0];
    expect(tint).toBeDefined();
    await user.click(screen.getByRole('button', {
      name: 'Use Tint 75 color ' + tint!.color.toUpperCase() + ' for foreground',
    }));
    expect(useEditorStore.getState().foregroundColor).toBe(tint!.color);
  });
});

describe('ColorPanel saved picks', () => {
  const firstPick: PickedColorReadout = {
    hex: '#123456',
    sampleSize: 3,
    source: 'merged',
    target: 'foreground',
    x: 12,
    y: 34,
  };

  it('saves, renames by Enter, restores by Escape or blank blur, updates, and deletes a pick', async () => {
    recordPickedColor(firstPick);
    const user = userEvent.setup();
    const actions = renderPanel();

    await user.click(screen.getByRole('button', { name: 'Save the last pick' }));
    expect(useEditorStore.getState().pinnedColorSamplers).toHaveLength(1);
    expect(useEditorStore.getState().pinnedColorSamplers[0]).toMatchObject({
      hex: '#123456',
      name: 'Saved pick 1',
      sampleSize: 3,
      source: 'merged',
    });

    let rename = screen.getByRole<HTMLInputElement>('textbox', { name: 'Rename saved pick Saved pick 1' });
    await user.clear(rename);
    await user.type(rename, 'Sky tone');
    await user.keyboard('{Enter}');
    expect(useEditorStore.getState().pinnedColorSamplers[0]?.name).toBe('Sky tone');

    rename = screen.getByRole('textbox', { name: 'Rename saved pick Sky tone' });
    await user.click(rename);
    await user.clear(rename);
    await user.type(rename, 'Temporary');
    // As above, this proves the keyboard reset independently of the source-owned
    // blur ordering bug that otherwise commits the stale non-empty name draft.
    const escapeBlur = vi.spyOn(rename, 'blur').mockImplementation(() => undefined);
    await user.keyboard('{Escape}');
    expect(useEditorStore.getState().pinnedColorSamplers[0]?.name).toBe('Sky tone');
    expect(rename.value).toBe('Sky tone');
    expect(escapeBlur).toHaveBeenCalledOnce();
    escapeBlur.mockRestore();

    await user.click(rename);
    await user.clear(rename);
    await user.tab();
    expect(useEditorStore.getState().pinnedColorSamplers[0]?.name).toBe('Sky tone');
    expect(rename.value).toBe('Sky tone');

    recordPickedColor({
      hex: '#fedcba',
      sampleSize: 1,
      source: 'layer',
      target: 'background',
      x: 56,
      y: 78,
    });
    await user.click(screen.getByRole('button', { name: 'Update Sky tone from the last pick' }));
    expect(useEditorStore.getState().pinnedColorSamplers[0]).toMatchObject({
      hex: '#fedcba',
      sampleSize: 1,
      source: 'layer',
      target: 'background',
      x: 56,
      y: 78,
    });

    await user.click(screen.getByRole('button', { name: 'Delete saved pick Sky tone' }));
    expect(useEditorStore.getState().pinnedColorSamplers).toEqual([]);
    expect(actions.showToast).toHaveBeenCalledWith('Removed saved pick', 'success');
  });

  it('saves twice from the one Save control and clears every saved pick only after confirmation', async () => {
    recordPickedColor(firstPick);
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Save the last pick' }));
    recordPickedColor({ ...firstPick, hex: '#abcdef', x: 90 });
    await user.click(screen.getByRole('button', { name: 'Save the last pick' }));
    expect(useEditorStore.getState().pinnedColorSamplers).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Clear all saved picks' }));
    expect(screen.getByRole('alertdialog', { name: 'Clear Saved Picks' })).toBeTruthy();
    expect(screen.getByText('2 saved picks removed')).toBeTruthy();
    expect(screen.getByText('Canvas and current colors stay')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear Saved Picks' }));
    await waitFor(() => expect(useEditorStore.getState().pinnedColorSamplers).toEqual([]));
  });

  /** Every string a person sees or hears in the section: text, names, and each control's tooltip. */
  async function savedPicksStrings(): Promise<string[]> {
    const section = document.getElementById('color-panel-pinned-readouts-heading')!.closest('section')!;
    const strings = [section.textContent ?? ''];
    for (const element of Array.from(section.querySelectorAll('[aria-label], [title], [placeholder]'))) {
      for (const attribute of ['aria-label', 'title', 'placeholder']) {
        const value = element.getAttribute(attribute);
        if (value) strings.push(value);
      }
    }
    // Radix marks each tooltip trigger with data-state; the copy and review buttons carry no tooltip.
    for (const control of Array.from(section.querySelectorAll<HTMLElement>('[role="button"][data-state], button[data-state]'))) {
      act(() => control.focus());
      const tooltip = await screen.findByRole('tooltip');
      strings.push(tooltip.textContent ?? '');
      act(() => control.blur());
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    }
    return strings;
  }

  it('names the section and every control with one noun and offers one Save control', async () => {
    recordPickedColor(firstPick);
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole('button', { name: 'Save the last pick' }));

    const section = document.getElementById('color-panel-pinned-readouts-heading')!.closest('section')!;
    expect(within(section).getAllByRole('button', { name: /save the last pick/i })).toHaveLength(1);
    expect(within(section).queryByRole('button', { name: /^pin\b/i })).toBeNull();
    expect(document.getElementById('color-panel-pinned-readouts-heading')!.textContent).toBe('Saved picks');

    // With a last pick: every control enabled.
    const enabled = await savedPicksStrings();
    expect(enabled).toContain('Save the last pick');
    expect(enabled).toContain('Clear all saved picks');
    expect(enabled).toContain('Update from the last pick');
    expect(enabled).toContain('Delete saved pick');
    // Without one: Save and Update disabled, with their own tooltips.
    act(() => useEditorStore.setState({ lastPickedColor: null, lastPickedColorContext: null }));
    const disabled = await savedPicksStrings();
    for (const text of [...enabled, ...disabled]) expect(text).not.toMatch(/readout|snapshot/i);
  });

  it('says saved pick in the toasts, the clear dialog and the empty line', async () => {
    recordPickedColor(firstPick);
    const user = userEvent.setup();
    const actions = renderPanel();
    await user.click(screen.getByRole('button', { name: 'Save the last pick' }));
    expect(actions.showToast).toHaveBeenCalledWith('Saved pick #123456', 'success');
    await user.click(screen.getByRole('button', { name: 'Clear all saved picks' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Clear Saved Picks' });
    expect(dialog.textContent).not.toMatch(/readout|snapshot|pinned/i);
    expect(COLOR_PANEL_MORE_COPY.pinnedEmpty).toBe('Use the Color Picker on the canvas, then save the pick here.');
    expect(Object.values(COLOR_PANEL_MORE_COPY).join(' ')).not.toMatch(/readout|snapshot|pinned/i);
  });
});

/**
 * ARIA 1.2 maps a roleless div/span/p/pre to role=generic, where naming is
 * PROHIBITED: the browser discards the label and exposes the element unnamed.
 * jsdom does not implement the prohibition, so a `getByLabelText` passes on
 * exactly the markup that fails in a browser — the guard has to be structural.
 *
 * Narrowed to those four tags on purpose. A blanket `[aria-label]:not([role])`
 * would report every icon button in this panel, which is correct markup: a
 * `<button>` has a native role that permits naming, it just has no `role`
 * ATTRIBUTE. `scripts/check-ui-contract.ts` rule 11 enforces the same thing
 * statically across the whole tree; this one proves it survives render, where
 * Radix's Tooltip clones its child.
 */
const PROHIBITED_NAMING_HOSTS =
  'div[aria-label]:not([role]), span[aria-label]:not([role]), '
  + 'p[aria-label]:not([role]), pre[aria-label]:not([role])';

describe('ColorPanel accessible names', () => {
  it('lands every readout sentence on a host a browser will honour', async () => {
    useEditorStore.setState({ backgroundColor: '#ffffff', foregroundColor: '#777777' });
    recordPickedColor({ hex: '#123456', sampleSize: 3, source: 'merged', target: 'foreground', x: 12, y: 34 });
    const user = userEvent.setup();
    renderPanel();

    // Save one pick so the saved-pick row swatch and the count badge both render.
    await user.click(screen.getByRole('button', { name: 'Save the last pick' }));

    expect(Array.from(document.body.querySelectorAll(PROHIBITED_NAMING_HOSTS))).toEqual([]);

    // The contrast readout's name is the sentence docs/manual/accessibility.md
    // documents, and it now reaches the browser because the host takes a role.
    const contrast = screen.getByRole('group', { name: /^Foreground #777777 on background #FFFFFF contrast/ });
    expect(contrast.getAttribute('role')).toBe('group');

    // The row wraps its four actions onto a second line, which changes the order a screen reader
    // walks its children in. The NAME is what carries the whole sentence, so it has to be
    // byte-identical across that move — built from the meta helper, never retyped here.
    const summary = colorContrastSummary('#777777', '#ffffff');
    const readout = colorContrastReadoutMeta('#777777', '#ffffff', summary.ratioText, summary.rating);
    expect(contrast.getAttribute('aria-label')).toBe(readout.ariaLabel);

    // The count sentence survives as content rather than as a dropped label.
    expect(screen.getByText('1 saved pick').className).toContain('sr-only');
  });
});


describe('ColorPanel extracted palette review', () => {
  it('adds only the selected captured subset after an explicit gesture and restores the exact palette through Undo', async () => {
    const original = ['#0000ff', '#00ff00'];
    const source = createBlankDocument(8, 8, 'Palette source');
    useEditorStore.setState({ document: source, savedColors: original, savedPaletteUndo: null });
    const user = userEvent.setup();
    const actions = renderPanel();
    await choosePaletteAction(user, EXTRACTION.launch + '\u2026');
    await screen.findByText(EXTRACTION.ready);
    expect(useEditorStore.getState().savedColors).toBe(original);
    await user.click(screen.getByRole('button', { name: EXTRACTED.clearSelection }));
    const add = screen.getByRole('button', { name: EXTRACTION.add });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    await user.click(add);
    expect(useEditorStore.getState().savedColors).toBe(original);
    await user.click(screen.getByRole('checkbox', { name: EXTRACTED.select('#abcdef', 1) }));
    expect(screen.getByText(EXTRACTED.selected(1))).toBeTruthy();
    expect(add.getAttribute('aria-disabled')).toBeNull();
    await user.click(add);
    expect(useEditorStore.getState().savedColors).toEqual(['#abcdef', ...original]);
    expect(actions.captureImagePalette).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: EXTRACTION.close }));
    await user.click(screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label }));
    expect(useEditorStore.getState().savedColors).toEqual(original);
  });

  it('folds the Saved actions into one menu and hands focus back to its trigger when Clear or Extract closes', async () => {
    const source = createBlankDocument(8, 8, 'Palette source');
    useEditorStore.setState({ document: source, savedColors: ['#0000ff', '#00ff00'], savedPaletteUndo: null });
    const user = userEvent.setup();
    renderPanel();
    // Closed: only Add swatch and the menu trigger are in the row.
    expect(screen.queryByRole('button', { name: EXTRACTION.launch + '\u2026' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Clear \d+ saved colors…$/ })).toBeNull();
    const trigger = screen.getByRole('button', { name: 'More palette actions' });

    await choosePaletteAction(user, EXTRACTION.launch + '\u2026');
    await screen.findByText(EXTRACTION.ready);
    await user.click(screen.getByRole('button', { name: EXTRACTION.cancel }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    await choosePaletteAction(user, /^Clear \d+ saved colors…$/);
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(useEditorStore.getState().savedColors).toEqual(['#0000ff', '#00ff00']);
  });

  it('requires explicit recalculation after Saved changes and keeps detached colors through later image edits', async () => {
    const source = createBlankDocument(8, 8, 'Palette source');
    useEditorStore.setState({ document: source, savedColors: ['#0000ff'], savedPaletteUndo: null });
    const user = userEvent.setup();
    const actions = renderPanel();
    await choosePaletteAction(user, EXTRACTION.launch + '\u2026');
    await screen.findByText(EXTRACTION.ready);
    await user.click(screen.getByRole('checkbox', { name: EXTRACTED.select('#123456', 0) }));
    act(() => useEditorStore.setState({ document: { ...source, revision: source.revision + 1 }, savedColors: ['#00ff00'] }));
    expect(screen.getByText(EXTRACTION.stale)).toBeTruthy();
    const add = screen.getByRole('button', { name: EXTRACTION.add });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    await user.click(add);
    expect(useEditorStore.getState().savedColors).toEqual(['#00ff00']);
    await user.click(screen.getByRole('button', { name: EXTRACTION.recalculate }));
    expect((screen.getByRole('checkbox', { name: EXTRACTED.select('#123456', 0) }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(EXTRACTED.source({ colors: [], documentId: source.id, documentName: source.name, revision: source.revision }))).toBeTruthy();
    await user.click(add);
    expect(useEditorStore.getState().savedColors).toEqual(['#abcdef', '#fedcba', '#00ff00']);
    expect(actions.captureImagePalette).toHaveBeenCalledOnce();
  });

  it('rejects a delayed capture after cancellation without changing Saved or creating palette Undo', async () => {
    const source = createBlankDocument(8, 8, 'Palette source');
    const original = ['#0000ff'];
    useEditorStore.setState({ document: source, savedColors: original, savedPaletteUndo: null });
    const user = userEvent.setup();
    const actions = renderPanel();
    const pending = deferred<Awaited<ReturnType<NonNullable<CanvasActions['captureImagePalette']>>>>();
    actions.captureImagePalette.mockReturnValueOnce(pending.promise);
    await choosePaletteAction(user, EXTRACTION.launch + '\u2026');
    await waitFor(() => expect(actions.captureImagePalette).toHaveBeenCalledOnce());
    const options = actions.captureImagePalette.mock.calls[0][0] as { isCurrent: () => boolean };
    expect(options.isCurrent()).toBe(true);
    await user.click(screen.getByRole('button', { name: EXTRACTION.cancel }));
    expect(options.isCurrent()).toBe(false);
    await act(async () => { pending.resolve({ colors: ['#123456'], documentId: source.id,
      documentName: source.name, revision: source.revision }); await pending.promise; });
    expect(screen.queryByRole('dialog', { name: EXTRACTION.title })).toBeNull();
    expect(useEditorStore.getState().savedColors).toBe(original);
    expect(useEditorStore.getState().savedPaletteUndo).toBeNull();
  });
});

describe('ColorPanel swatch grid roving keyboard navigation', () => {
  const tenColors = Array.from({ length: 10 }, (_, index) => `#${(index + 1).toString(16).padStart(2, '0')}2244`);

  it('keeps one Tab stop across Recent color swatches and moves across 8-column rows with Arrows, Home, and End', async () => {
    useEditorStore.setState({ foregroundColor: '#abcdef', recentColors: tenColors, savedColors: [] });
    renderPanel();

    const swatches = tenColors.map((color, index) => screen.getByRole('button', {
      name: index === 0
        ? `Use most recent color ${color.toUpperCase()} for foreground`
        : `Use recent color ${index + 1} ${color.toUpperCase()} for foreground`,
    }));
    expect(swatches.filter((button) => button.tabIndex === 0)).toEqual([swatches[0]]);

    const user = userEvent.setup();
    swatches[0]!.focus();

    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(swatches[1]);
    expect(swatches.filter((button) => button.tabIndex === 0)).toEqual([swatches[1]]);

    // 8 columns on desktop: index 1 -> index 9.
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(swatches[9]);

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(swatches[1]);

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(swatches[9]);

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(swatches[0]);
  });

  it('keeps one roving swatch stop in Saved colors, navigates with Arrows/Home/End, and deletes with Delete/Backspace', async () => {
    useEditorStore.setState({ foregroundColor: '#abcdef', recentColors: [], savedColors: tenColors });
    renderPanel();

    const swatchOf = (color: string) => screen.getByRole('button', {
      name: `Use saved color ${color.toUpperCase()} for foreground`,
    });
    const removeOf = (color: string) => screen.getByRole('button', {
      name: `Remove saved color ${color.toUpperCase()}`,
    });

    const initialSwatches = tenColors.map(swatchOf);
    const initialRemoves = tenColors.map(removeOf);
    expect(initialSwatches.filter((button) => button.tabIndex === 0)).toEqual([initialSwatches[0]]);
    expect(initialRemoves.filter((button) => button.tabIndex === 0)).toEqual([initialRemoves[0]]);

    const user = userEvent.setup();
    initialSwatches[0]!.focus();

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(swatchOf(tenColors[8]!));
    expect(removeOf(tenColors[8]!).tabIndex).toBe(0);
    expect(removeOf(tenColors[0]!).tabIndex).toBe(-1);

    await user.keyboard('{Home}{ArrowRight}');
    expect(document.activeElement).toBe(swatchOf(tenColors[1]!));

    // Delete removes the focused saved swatch and hands focus to the surviving neighbor swatch.
    await user.keyboard('{Delete}');
    expect(useEditorStore.getState().savedColors).not.toContain(tenColors[1]);
    expect(document.activeElement).toBe(swatchOf(tenColors[2]!));
    expect(swatchOf(tenColors[2]!).tabIndex).toBe(0);

    // Backspace also removes the focused saved swatch.
    await user.keyboard('{Backspace}');
    expect(useEditorStore.getState().savedColors).not.toContain(tenColors[2]);
    expect(document.activeElement).toBe(swatchOf(tenColors[3]!));
  });
});
