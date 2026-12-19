// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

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
  it('moves focus to the new swatch after Save from the empty state', async () => {
    useEditorStore.setState({ foregroundColor: '#abcdef' });
    const user = userEvent.setup();
    renderPanel();

    screen.getByRole('button', { name: 'Save #ABCDEF' }).focus();
    await user.keyboard('{Enter}');

    expect(useEditorStore.getState().savedColors).toContain('#abcdef');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.tagName).toBe('BUTTON');
    expect(document.activeElement?.getAttribute('aria-label') ?? '').toMatch(/#abcdef/i);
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
});
