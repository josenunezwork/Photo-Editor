// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BRAND_KITS_STORAGE_KEY } from '@/lib/library/brandKitColors';
import { saveBrandKit } from '@/lib/library/brandKitStore';
import { SAVED_PALETTE_UNDO_COPY } from '@/lib/shell/savedPaletteCopy';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { ColorSwatch, TooltipProvider } from '@/ui/primitives';

import { ColorPanel } from './ColorPanel';
import { colorEntryClampNotice } from './color/colorEntryModel';

function seed(): void {
  useEditorStore.setState({
    backgroundColor: '#ffffff',
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, color: false },
    document: null,
    experienceMode: 'pro',
    foregroundColor: '#112233',
    hubOpen: false,
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: [],
    recentColors: [],
    savedColors: [],
    showPanels: true,
    zenMode: false,
  });
}

function renderPanel(): void {
  render(<CanvasActionsProvider><TooltipProvider><ColorPanel /></TooltipProvider></CanvasActionsProvider>);
}

const status = () => document.getElementById('color-panel-entry-status');

beforeEach(seed);
afterEach(() => { cleanup(); vi.useRealTimers(); seed(); });

describe('colorEntryClampNotice', () => {
  it('names the range only when the typed number was pulled into it', () => {
    expect(colorEntryClampNotice('300', 'r')).toBe('Red is 0–255; set to 255.');
    expect(colorEntryClampNotice('-4', 'g')).toBe('Green is 0–255; set to 0.');
    expect(colorEntryClampNotice('400', 'h')).toBe('Hue is 0–360; set to 360.');
    expect(colorEntryClampNotice('101', 's')).toBe('Saturation is 0–100; set to 100.');
    expect(colorEntryClampNotice('255', 'r')).toBeNull();
    expect(colorEntryClampNotice('2.4', 'b')).toBeNull();
    expect(colorEntryClampNotice('255.4', 'b')).toBeNull();
    expect(colorEntryClampNotice('abc', 'r')).toBeNull();
  });
});

describe('ColorPanel entry feel', () => {
  it('keeps focus on Save while the first color fills the empty palette, and hands it on when Undo empties it', async () => {
    useEditorStore.setState({ foregroundColor: '#abcdef' });
    const user = userEvent.setup();
    renderPanel();

    const save = screen.getByRole('button', { name: /^Save active color #ABCDEF/i });
    save.focus();
    await user.keyboard('{Enter}');

    expect(useEditorStore.getState().savedColors).toContain('#abcdef');
    expect(document.activeElement).toBe(save);

    screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label }).focus();
    await user.keyboard('{Enter}');
    expect(useEditorStore.getState().savedColors).toEqual([]);
    expect(screen.queryByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More palette actions' }));
  });

  it('steps a channel by ten with Shift', () => {
    renderPanel();
    const red = screen.getAllByRole<HTMLInputElement>('spinbutton')[0]!;
    fireEvent.focus(red);
    const start = Number(red.value);
    fireEvent.keyDown(red, { key: 'ArrowUp', shiftKey: true });
    expect(Number(red.value)).toBe(start + 10);
  });

  it('says when a channel value was clamped, and clears it on the next edit', () => {
    renderPanel();
    const red = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Foreground red channel' });

    fireEvent.focus(red);
    fireEvent.change(red, { target: { value: '300' } });
    fireEvent.keyDown(red, { key: 'Enter' });

    expect(useEditorStore.getState().foregroundColor).toBe('#ff2233');
    expect(status()?.textContent).toContain('255');
    expect(red.getAttribute('aria-invalid')).toBeNull();

    fireEvent.focus(red);
    fireEvent.change(red, { target: { value: '12' } });
    expect(status()?.textContent ?? '').toBe('');
  });

  it('does not flood Recent from a run of hue arrow keys, and publishes once on blur', () => {
    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: ['#010203'] });
    renderPanel();
    const slider = screen.getByRole<HTMLButtonElement>('slider', { name: /^Set hue\./ });
    slider.focus();

    for (let index = 0; index < 3; index++) {
      fireEvent.keyDown(slider, { key: 'ArrowRight' });
      fireEvent.keyUp(slider, { key: 'ArrowRight' });
    }

    const moved = useEditorStore.getState().foregroundColor;
    expect(moved).not.toBe('#ff0000');
    expect(useEditorStore.getState().recentColors.length).toBeLessThanOrEqual(2);
    expect(useEditorStore.getState().recentColors).toContain('#010203');

    fireEvent.blur(slider);
    expect(useEditorStore.getState().recentColors).toEqual([moved, '#010203']);
  });

  it('publishes one Recent entry once a key run goes idle', () => {
    vi.useFakeTimers();
    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: ['#010203'] });
    renderPanel();
    const control = screen.getByRole<HTMLButtonElement>('slider', { name: /^Set saturation and value\./ });

    for (let index = 0; index < 4; index++) {
      fireEvent.keyDown(control, { key: 'ArrowDown' });
      fireEvent.keyUp(control, { key: 'ArrowDown' });
    }
    expect(useEditorStore.getState().recentColors).toEqual(['#010203']);

    act(() => { vi.advanceTimersByTime(2000); });
    const moved = useEditorStore.getState().foregroundColor;
    expect(moved).not.toBe('#ff0000');
    expect(useEditorStore.getState().recentColors).toEqual([moved, '#010203']);
  });

  it('shares Recent colours between editorStore and ColorSwatch popovers in both directions', () => {
    useEditorStore.getState().setForegroundColor('#f4f1ea', true);
    function StandaloneSwatch() {
      const [value, setValue] = useState('#336699');
      return <ColorSwatch label="Backdrop colour" onChange={setValue} value={value} />;
    }
    render(<TooltipProvider><StandaloneSwatch /></TooltipProvider>);
    const swatch = screen.getByRole('button', { name: 'Backdrop colour' });
    fireEvent.click(swatch);

    // Colour set via Eyedropper / setForegroundColor appears immediately in the popover's Recent row.
    expect(screen.getByRole('button', { name: 'Use #f4f1ea' })).toBeTruthy();

    // Committing a colour in the popover publishes it back to editorStore.recentColors.
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#12ab34' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    fireEvent.click(swatch);
    expect(useEditorStore.getState().recentColors.slice(0, 2)).toEqual(['#12ab34', '#f4f1ea']);
  });

  it('does not flood Recent while dragging inside a ColorSwatch popover and commits once on close', () => {
    useEditorStore.setState({ foregroundColor: '#ff0000', recentColors: ['#010203', '#040506'] });
    function PreviewSwatch() {
      const value = useEditorStore((state) => state.foregroundColor);
      return <ColorSwatch label="Foreground color" onChange={(color) => useEditorStore.getState().setForegroundColor(color, false)} onClose={(color) => useEditorStore.getState().setForegroundColor(color, true)} value={value} />;
    }
    render(<TooltipProvider><PreviewSwatch /></TooltipProvider>);
    const foregroundSwatch = screen.getByRole('button', { name: 'Foreground color' });
    fireEvent.click(foregroundSwatch);

    const hue = screen.getByRole('slider', { name: 'Hue' });
    let recentUpdates = 0;
    const unsubscribe = useEditorStore.subscribe((next, prev) => {
      if (next.recentColors !== prev.recentColors) recentUpdates += 1;
    });
    try {
      for (let i = 0; i < 6; i += 1) {
        fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true });
      }
      const previewed = useEditorStore.getState().foregroundColor;
      expect(previewed).not.toBe('#ff0000');
      expect(recentUpdates).toBe(0);
      expect(useEditorStore.getState().recentColors).toEqual(['#010203', '#040506']);

      fireEvent.click(foregroundSwatch);
      expect(recentUpdates).toBe(1);
      expect(useEditorStore.getState().recentColors).toEqual([previewed, '#010203', '#040506']);
    } finally {
      unsubscribe();
    }
  });

  it('does not flash an error while typing a partial hex, flags Enter on an unfinished draft, and reverts on blur', () => {
    useEditorStore.setState({ foregroundColor: '#112233' });
    renderPanel();
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: /^Foreground HEX color/ });

    for (const partial of ['#', '#f', '#f4', '#f4f', '#f4f1', '#f4f1e']) {
      fireEvent.change(hex, { target: { value: partial } });
      expect(hex.getAttribute('aria-invalid')).toBeNull();
      expect(document.getElementById('color-panel-active-hex-error')).toBeNull();
    }

    // Pressing Enter on an unfinished draft shows the error; typing the next character clears it.
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(hex.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById('color-panel-active-hex-error')).toBeTruthy();
    fireEvent.change(hex, { target: { value: '#f4f1ea' } });
    expect(hex.getAttribute('aria-invalid')).toBeNull();
    expect(document.getElementById('color-panel-active-hex-error')).toBeNull();
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(useEditorStore.getState().foregroundColor).toBe('#f4f1ea');

    // Blurring an invalid draft cleanly reverts to the active colour.
    fireEvent.change(hex, { target: { value: '#f4' } });
    fireEvent.blur(hex);
    expect(hex.value).toBe('#f4f1ea');
    expect(hex.getAttribute('aria-invalid')).toBeNull();
    expect(useEditorStore.getState().foregroundColor).toBe('#f4f1ea');
  });

  it('accepts pasted bare hex, rgb(), and CSS variable tokens in the ColorPanel HEX input', () => {
    useEditorStore.setState({ foregroundColor: '#112233' });
    renderPanel();
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: /^Foreground HEX color/ });
    const paste = (text: string) => {
      const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
      event.clipboardData = { getData: () => text };
      fireEvent(hex, event);
      return event;
    };

    expect(paste('F4F3EF').defaultPrevented).toBe(true);
    expect(useEditorStore.getState().foregroundColor).toBe('#f4f3ef');
    expect(hex.value).toBe('#f4f3ef');

    expect(paste('rgb(244, 241, 234)').defaultPrevented).toBe(true);
    expect(useEditorStore.getState().foregroundColor).toBe('#f4f1ea');
    expect(hex.value).toBe('#f4f1ea');

    expect(paste('--bg: #abc;').defaultPrevented).toBe(true);
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(hex.value).toBe('#aabbcc');
  });

  it('round-trips hex and RGB numeric channels cleanly without losing saved swatches', () => {
    useEditorStore.setState({ foregroundColor: '#112233', savedColors: ['#f4f1ea', '#223344'], recentColors: ['#998877'] });
    renderPanel();
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: /^Foreground HEX color/ });
    const red = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Foreground red channel' });
    const green = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Foreground green channel' });
    const blue = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Foreground blue channel' });

    const paste = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    paste.clipboardData = { getData: () => 'rgb(244, 241, 234)' };
    fireEvent.focus(hex);
    fireEvent(hex, paste);
    expect(useEditorStore.getState().foregroundColor).toBe('#f4f1ea');
    expect([red.value, green.value, blue.value]).toEqual(['244', '241', '234']);

    // Blurring right after paste does not emit a redundant recentColors update.
    let recentUpdates = 0;
    const unsubscribe = useEditorStore.subscribe((next, prev) => {
      if (next.recentColors !== prev.recentColors) recentUpdates += 1;
    });
    try {
      fireEvent.blur(hex);
      expect(recentUpdates).toBe(0);
    } finally {
      unsubscribe();
    }

    // Numeric edit round-trips back into the HEX field and leaves saved swatches intact.
    fireEvent.focus(red);
    fireEvent.change(red, { target: { value: '200' } });
    fireEvent.blur(red);
    expect(useEditorStore.getState().foregroundColor).toBe('#c8f1ea');
    expect(hex.value).toBe('#c8f1ea');
    expect(useEditorStore.getState().savedColors).toEqual(['#f4f1ea', '#223344']);
  });
});

describe('Saved palette order', () => {
  const saved = (color: string) => screen.getByRole('button', { name: 'Use saved color ' + color.toUpperCase() + ' for foreground' });
  const colors = ['#111111', '#222222', '#333333'];

  it('moves a swatch with Shift and an arrow key, keeps focus on it, and Undo Palette Change restores the order', () => {
    seed();
    useEditorStore.setState({ savedColors: colors, savedPaletteUndo: null });
    renderPanel();
    act(() => saved('#111111').focus());
    fireEvent.keyDown(saved('#111111'), { key: 'ArrowRight', shiftKey: true });
    expect(useEditorStore.getState().savedColors).toEqual(['#222222', '#111111', '#333333']);
    expect(document.activeElement).toBe(saved('#111111'));
    expect(screen.getByText('#111111 moved to 2 of 3')).toBeTruthy();
    fireEvent.keyDown(saved('#222222'), { key: 'ArrowLeft', shiftKey: true });
    expect(useEditorStore.getState().savedColors).toEqual(['#222222', '#111111', '#333333']);
    fireEvent.click(screen.getByRole('button', { name: SAVED_PALETTE_UNDO_COPY.label }));
    expect(useEditorStore.getState().savedColors).toEqual(colors);
  });

  it('puts a dragged swatch where it is dropped', () => {
    seed();
    useEditorStore.setState({ savedColors: colors, savedPaletteUndo: null });
    renderPanel();
    const cell = (color: string) => document.querySelector('[data-saved-swatch="' + color + '"]')!;
    const dataTransfer = { dropEffect: 'none', effectAllowed: 'all', setData: vi.fn() };
    fireEvent.drop(cell('#111111'), { dataTransfer });
    expect(useEditorStore.getState().savedColors).toEqual(colors);
    fireEvent.dragStart(cell('#333333'), { dataTransfer });
    fireEvent.dragOver(cell('#111111'), { dataTransfer });
    fireEvent.drop(cell('#111111'), { dataTransfer });
    expect(useEditorStore.getState().savedColors).toEqual(['#333333', '#111111', '#222222']);
  });
});

describe('Brand kit colors', () => {
  it('sit under the swatches when this device has a kit, and set the active color', async () => {
    const lookText = JSON.stringify({ schema: 'general-image-method-v6' });
    expect(saveBrandKit({ name: 'Harbor', swatches: ['#445566'], lookName: 'Look', lookText }).status).toBe('saved');
    try {
      renderPanel();
      fireEvent.click(await screen.findByRole('button', { name: 'Use Harbor color #445566 for foreground' }));
      expect(useEditorStore.getState().foregroundColor).toBe('#445566');
    } finally {
      localStorage.removeItem(BRAND_KITS_STORAGE_KEY);
    }
  });
});
