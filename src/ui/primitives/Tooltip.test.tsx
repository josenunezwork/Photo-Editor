// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

import { TOOLTIP_DELAY_MS, TOOLTIP_GROUP_WINDOW_MS, Tooltip, TooltipProvider } from './Tooltip';
import { splitTooltipShortcut } from './tooltipShortcut';

afterEach(cleanup);
const CONTENT = 'Tooltip detail';

function Host({ expanded = false, menu = true, open }: { expanded?: boolean; menu?: boolean; open?: boolean }) {
  return <TooltipProvider><Tooltip content={CONTENT} open={open}>
    <button aria-expanded={expanded} aria-haspopup={menu ? 'menu' : undefined} type="button">Trigger</button>
  </Tooltip></TooltipProvider>;
}

describe('Tooltip hit testing and menu ownership', () => {
  it('makes the whole tooltip pointer-transparent while its trigger still accepts clicks', () => {
    const click = vi.fn();
    render(<TooltipProvider><Tooltip content={CONTENT} open><button onClick={click} type="button">Trigger</button></Tooltip></TooltipProvider>);
    const content = screen.getByRole('tooltip').closest<HTMLElement>('[data-side]');
    expect(content?.style.pointerEvents).toBe('none');
    expect(content?.classList.contains('pointer-events-none')).toBe(true);
    // A long sentence wraps, and no opaque arrow hangs off the translucent bubble.
    expect(content?.classList.contains('max-w-[280px]')).toBe(true);
    expect(content?.querySelector('svg')).toBeNull();
    const trigger = screen.getByRole('button');
    expect(trigger.style.pointerEvents).not.toBe('none');
    fireEvent.click(trigger);
    expect(click).toHaveBeenCalledOnce();
  });

  it('suppresses even a controlled tooltip while its real menu trigger is expanded', async () => {
    const view = render(<Host open />);
    expect(screen.getByRole('tooltip')).not.toBeNull();
    view.rerender(<Host expanded open />);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    view.rerender(<Host open />);
    await waitFor(() => expect(screen.getByRole('tooltip')).not.toBeNull());
  });

  it('stays out of the way of an open select list', () => {
    render(<TooltipProvider><Tooltip content={CONTENT} open><button aria-expanded role="combobox" type="button">Blend</button></Tooltip></TooltipProvider>);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('retires delayed hover intent when a menu opens and permits a later fresh focus', async () => {
    const view = render(<Host />);
    act(() => screen.getByRole('button').focus());
    expect(screen.getByRole('tooltip')).not.toBeNull();
    view.rerender(<Host expanded />);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    view.rerender(<Host />);
    await act(async () => {});
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.blur(screen.getByRole('button'));
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).not.toBeNull();
  });

  it('stays shut when a right-click lands before the hover delay ends, until the pointer leaves', () => {
    vi.useFakeTimers();
    try {
      render(<Host menu={false} />);
      const trigger = screen.getByRole('button');
      fireEvent.pointerMove(trigger, { pointerType: 'mouse' });
      fireEvent.contextMenu(trigger);
      act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 50); });
      expect(screen.queryByRole('tooltip')).toBeNull();
      fireEvent.pointerLeave(trigger);
      fireEvent.pointerMove(trigger, { pointerType: 'mouse' });
      act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 50); });
      expect(screen.getByRole('tooltip')).not.toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('preserves controlled caller vetoes and does not treat ordinary expanded controls as menus', () => {
    const view = render(<Host expanded menu={false} open />);
    expect(screen.getByRole('tooltip')).not.toBeNull();
    view.rerender(<Host expanded menu={false} open={false} />);
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('Tooltip without an app provider', () => {
  it('still opens on focus, so a surface mounted outside the root never throws', async () => {
    render(<Tooltip content={CONTENT}><button type="button">Trigger</button></Tooltip>);
    fireEvent.focus(screen.getByRole('button'));
    expect((await screen.findByRole('tooltip')).textContent).toBe(CONTENT);
  });
});

describe('Tooltip delay grouping, focus and shortcut chip', () => {
  function Pair() {
    return <TooltipProvider>
      <Tooltip content="First tip"><button type="button">One</button></Tooltip>
      <Tooltip content="Second tip"><button type="button">Two</button></Tooltip>
    </TooltipProvider>;
  }

  it('opens a neighbour instantly within the grouping window, and waits again after it', () => {
    vi.useFakeTimers();
    try {
      render(<Pair />);
      const [one, two] = screen.getAllByRole('button');
      fireEvent.pointerMove(one, { pointerType: 'mouse' });
      expect(screen.queryByRole('tooltip')).toBeNull();
      act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS - 10); });
      expect(screen.queryByRole('tooltip')).toBeNull();
      act(() => { vi.advanceTimersByTime(20); });
      expect(screen.getByRole('tooltip').textContent).toBe('First tip');
      fireEvent.keyDown(document.body, { key: 'Escape' });
      act(() => { vi.advanceTimersByTime(400); });
      fireEvent.pointerMove(two, { pointerType: 'mouse' });
      // No delay timer elapsed: the neighbour is already open.
      expect(screen.getAllByText('Second tip').length).toBeGreaterThan(0);
      // It takes over in place: only the first tooltip of a group grows in.
      expect(document.querySelector('[data-gimpshop-tooltip][data-state="instant-open"]')?.className).not.toContain('instant-open');
      fireEvent.keyDown(document.body, { key: 'Escape' });
      act(() => { vi.advanceTimersByTime(TOOLTIP_GROUP_WINDOW_MS + 100); });
      fireEvent.pointerMove(one, { pointerType: 'mouse' });
      expect(screen.queryAllByText('First tip')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says nothing for focus the app hands back after Escape, and still answers a walk with Tab', () => {
    render(<TooltipProvider><Tooltip content={CONTENT}><button type="button">Opener</button></Tooltip><input aria-label="In the panel" /></TooltipProvider>);
    const opener = screen.getByRole('button');
    const inPanel = screen.getByRole('textbox');
    act(() => { inPanel.focus(); });
    fireEvent.keyDown(inPanel, { key: 'Escape' });
    act(() => { opener.focus(); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => { opener.blur(); });
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => { opener.focus(); });
    expect(screen.getByRole('tooltip')).not.toBeNull();
  });

  it('shows a keyboard-focus tooltip with no delay', () => {
    vi.useFakeTimers();
    try {
      render(<Pair />);
      act(() => { screen.getAllByRole('button')[0].focus(); });
      expect(screen.getAllByText('First tip').length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders the shortcut as a kbd chip beside the text', () => {
    render(<TooltipProvider><Tooltip content="Undo" open shortcut="Ctrl+Z"><button type="button">Trigger</button></Tooltip></TooltipProvider>);
    const chip = document.querySelector('kbd[data-tooltip-shortcut]');
    expect(chip?.textContent).toBe('Ctrl+Z');
    expect(screen.getByRole('tooltip').textContent).toContain('Undo');
    cleanup();
    render(<TooltipProvider><Tooltip content="Undo" open><button type="button">Trigger</button></Tooltip></TooltipProvider>);
    expect(document.querySelector('kbd')).toBeNull();
  });

  it('spells a shortcut passed as words the way the platform does', () => {
    render(<TooltipProvider><Tooltip content="Quick Mask" open shortcut="Shift+Q"><button type="button">Trigger</button></Tooltip></TooltipProvider>);
    expect(document.querySelector('kbd[data-tooltip-shortcut]')?.textContent).toBe(shortcutGlyphLabel('Shift+Q'));
  });

  it('turns a key written at the end of the text into the same chip and still says the whole sentence', () => {
    render(<TooltipProvider><Tooltip content="Apply crop (Enter)" open><button type="button">Trigger</button></Tooltip></TooltipProvider>);
    const bubble = document.querySelector('[data-gimpshop-tooltip]');
    expect(bubble?.querySelector('kbd[data-tooltip-shortcut]')?.textContent).toBe('Enter');
    expect(bubble?.querySelector('span')?.firstElementChild?.textContent).toBe('Apply crop');
    expect(screen.getByRole('tooltip').textContent).toBe('Apply crop (Enter)');
  });

  it('reads a one-letter key only where the caller says so, never out of a layer name', () => {
    expect(splitTooltipShortcut('Delete layer Shirt (M)')).toBeNull();
    expect(splitTooltipShortcut('Keep (K)', true)).toEqual({ text: 'Keep', shortcut: 'K' });
    expect(splitTooltipShortcut('Keep (K or Enter)', true)).toEqual({ text: 'Keep', shortcut: 'K or Enter' });
    expect(splitTooltipShortcut('Ideas (3)', true)).toBeNull();
    expect(splitTooltipShortcut('Zoom in (Cmd++)')).toEqual({ text: 'Zoom in', shortcut: 'Cmd++' });
    expect(splitTooltipShortcut('Next (⇧⌘])')).toEqual({ text: 'Next', shortcut: '⇧⌘]' });
    expect(splitTooltipShortcut('Hide layer (Option-click: show only this layer)')).toBeNull();
  });

  it('opens nothing when there is nothing to say', () => {
    render(<TooltipProvider><Tooltip content={null}><button type="button">Rename</button></Tooltip></TooltipProvider>);
    act(() => { screen.getByRole('button').focus(); });
    expect(document.querySelector('[data-gimpshop-tooltip]')).toBeNull();
    expect(screen.getByRole('button').hasAttribute('aria-describedby')).toBe(false);
  });
});
