// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPalette';
import { RECENT_COMMANDS_STORAGE_KEY } from '@/lib/recent/recentCommands';
import { shortcutGlyphLabel } from '@/lib/shell/keymap';
import { TooltipProvider } from '@/ui/primitives';

import { CommandPalette } from './CommandPalette';

const command = (overrides: Partial<PaletteCommand> & Pick<PaletteCommand, 'id' | 'title' | 'group'>): PaletteCommand => ({ enabled: true, run: vi.fn(), ...overrides });
const blur = command({ id: 'filter.gaussian-blur', title: 'Gaussian Blur', group: 'Filter' });
const box = command({ id: 'filter.box-blur', title: 'Box Blur', group: 'Filter' });

function renderPalette(commands: PaletteCommand[], extra: Partial<React.ComponentProps<typeof CommandPalette>> = {}) {
  const onOpenChange = vi.fn();
  render(<TooltipProvider><CommandPalette commands={commands} contextualSuggestions={[]} experienceMode="pro" hasDocument
    isFreshBlankCanvas={false} onOpenChange={onOpenChange} open {...extra} /></TooltipProvider>);
  return { onOpenChange };
}
const input = () => screen.getByRole('combobox');
const type = (value: string) => fireEvent.change(input(), { target: { value } });

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(cleanup);

describe('CommandPalette search', () => {
  it('says which words it searched when it corrects a slip, and says nothing for a search that matched', () => {
    renderPalette([blur, box]);
    type('gausian');
    expect(screen.getByText('Showing results for “gaussian”')).toBeTruthy();
    expect(screen.getByRole('option').getAttribute('aria-label')).toContain('Gaussian Blur');
    expect((input() as HTMLInputElement).value).toBe('gausian');

    type('blur');
    expect(document.querySelector('[data-command-palette-corrected]')).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });

  it('spells a recent chip\'s shortcut as its row does', () => {
    const save = command({ id: 'file.save', title: 'Save Project File', group: 'File', shortcut: 'Cmd+S' });
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([save.id]));
    renderPalette([save]);
    expect(document.querySelector('[data-command-palette-recent-command]')!.lastElementChild!.textContent).toBe(shortcutGlyphLabel('Cmd+S'));
  });

  it('lets a focused chip keep the palette keys: typing goes to the search field and Cmd+K closes', async () => {
    const user = userEvent.setup();
    localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify([blur.id]));
    const { onOpenChange } = renderPalette([blur, box]);
    const chip = document.querySelector<HTMLElement>('[data-command-palette-recent-command]')!;
    act(() => chip.focus());
    await user.keyboard('box');
    expect(document.activeElement).toBe(input());
    expect((input() as HTMLInputElement).value).toBe('box');
    expect(blur.run).not.toHaveBeenCalled();

    type('');
    const again = document.querySelector<HTMLElement>('[data-command-palette-recent-command]')!;
    act(() => again.focus());
    expect(fireEvent.keyDown(again, { key: 'k', metaKey: true })).toBe(false);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('walks the Essentials suggestions with the arrow keys and returns to the search field from the first', () => {
    renderPalette([blur, box], { experienceMode: 'essentials', contextualSuggestions: [
      { command: blur, rationale: 'Soften the photo.' }, { command: box, rationale: 'Soften it evenly.' },
    ] });
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-contextual-command]'));
    act(() => input().focus());
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cards[0]);
    fireEvent.keyDown(cards[0]!, { key: 'ArrowRight' });
    fireEvent.keyDown(cards[1]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cards[1]);
    fireEvent.keyDown(cards[1]!, { key: 'ArrowLeft' });
    fireEvent.keyDown(cards[0]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(input());
  });

  it('heads the Essentials suggestions with one title and says each reason once', () => {
    renderPalette([blur], { experienceMode: 'essentials', contextualSuggestions: [{ command: blur, rationale: 'Soften the photo.' }] });
    const section = screen.getByRole('region', { name: 'Suggested next actions' });
    expect(section.textContent).toBe('Suggested nextGaussian BlurSoften the photo.Filter');
    expect(section.querySelector('[title]')).toBeNull();
  });

  it('shows the Enter key in the footer only when Enter runs the active row', () => {
    const dead = command({ id: 'layer.dead', title: 'Dead Command', group: 'Layer', enabled: false, disabledReason: 'Select a layer first' });
    renderPalette([blur, dead]);
    const footerIcon = () => document.querySelector('.bg-dialog-footer svg.lucide-corner-down-left');
    type('blur');
    expect(footerIcon()).not.toBeNull();
    type('dead');
    expect(document.querySelector('.bg-dialog-footer')!.textContent).toContain('Select a layer first');
    expect(footerIcon()).toBeNull();
  });

  it('names each menu once over its rows with nothing typed, and leaves the star rail the same gap', () => {
    const open = command({ id: 'file.open', title: 'Open', group: 'File' });
    const dead = command({ id: 'layer.dead', title: 'Dead Command', group: 'Layer', enabled: false, disabledReason: 'Select a layer first' });
    renderPalette([blur, open, box, dead]);
    const headings = () => Array.from(document.querySelectorAll('[data-command-palette-heading]'), (heading) => heading.textContent);
    expect(headings()).toEqual(['Filter', 'File', 'Unavailable']);
    const rows = screen.getAllByRole('option');
    expect(rows.map((row) => row.textContent)).toEqual(['Gaussian Blur', 'Box Blur', 'Open', 'Dead CommandSelect a layer firstLayer']);
    expect(rows[0]!.getAttribute('aria-label')).toContain('Filter');
    const listed = Array.from(document.querySelector('[role="listbox"]')!.children, (child) => child.getAttribute('role') === 'option');
    const rail = Array.from(screen.getByRole('group', { name: 'Pin controls' }).children, (child) => child.tagName === 'BUTTON');
    expect(rail).toEqual(listed);

    type('blur');
    expect(headings()).toEqual([]);
  });

  it('drops the menu name from the rows once a menu chip is chosen', () => {
    const motion = command({ id: 'filter.motion-blur', title: 'Motion Blur', group: 'Filter' });
    renderPalette([motion, box, ...['One Blur', 'Two Blur'].map((title) => command({ id: title, title, group: 'Image' }))]);
    type('blur');
    expect(screen.getAllByRole('option')[0]!.textContent).toContain('Filter');
    fireEvent.click(document.querySelector('[data-command-palette-filter-chip="Filter"]')!);
    expect(screen.getAllByRole('option').map((row) => row.textContent)).toEqual(expect.arrayContaining(['Motion Blur', 'Box Blur']));
  });

  it('says briefly that the highlighted command went away, and Enter then runs nothing', () => {
    const view = (commands: PaletteCommand[]) => (
      <TooltipProvider><CommandPalette commands={commands} contextualSuggestions={[]} experienceMode="pro" hasDocument
        isFreshBlankCanvas={false} onOpenChange={vi.fn()} open /></TooltipProvider>
    );
    const { rerender } = render(view([blur, box]));
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    rerender(view([blur]));
    expect(screen.getByText('The highlighted command is no longer in these results. Choose another.')).toBeTruthy();
    expect(document.querySelector('.bg-dialog-footer')!.textContent).toContain('Arrow keys to choose a result');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(blur.run).not.toHaveBeenCalled();
  });
});
