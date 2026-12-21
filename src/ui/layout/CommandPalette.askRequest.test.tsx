// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPalette';
import { COMMAND_PALETTE_EFFECT_COPY } from '@/lib/command/commandPaletteCopy';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { TooltipProvider } from '@/ui/primitives';
import { CommandPalette } from './CommandPalette';

/**
 * MAGIC2 P1 with the real on-device planner (loaded through the palette's own lazy import): words the device
 * serves are the first result, carry the planner's reply line, and are sent to Ask on Enter; words it cannot
 * serve keep the draft-only "Continue in Ask" row, last, and are drafted. Nothing in either path runs a command.
 */
function paletteCommands() {
  const openAsk = vi.fn();
  const commands: PaletteCommand[] = [
    { id: 'filter.gaussian-blur', title: 'Gaussian Blur…', group: 'Filter', enabled: true, run: vi.fn() },
    { id: 'image.auto-contrast', title: 'Auto Contrast', group: 'Image', enabled: true, run: vi.fn(),
      automation: { id: 'image.auto-contrast', requiresConfirmation: false, requiresInput: false, sideEffect: 'reversible-edit', sideEffectSource: 'declared' } },
    { id: 'select.background', title: 'Background', group: 'Select', keywords: 'select the background behind backdrop remove the background', enabled: true, run: vi.fn() },
    { id: 'select.subject', title: 'Subject', group: 'Select', keywords: 'select the subject remove the background', enabled: true, run: vi.fn() },
    { id: 'editor.window.agent-run', title: ASK_ENTRY_COPY.label, group: 'Window', enabled: true, run: openAsk },
  ];
  return { commands, openAsk };
}

function renderPalette(commands: PaletteCommand[]) {
  const onOpenChange = vi.fn();
  render(<TooltipProvider><CommandPalette commands={commands} contextualSuggestions={[]} experienceMode="pro"
    hasDocument isFreshBlankCanvas={false} onOpenChange={onOpenChange} open /></TooltipProvider>);
  return { onOpenChange };
}
const input = () => screen.getByRole('combobox');
function typeQuery(value: string) { fireEvent.change(input(), { target: { value } }); }
const offerRow = () => document.querySelector<HTMLElement>('[data-command-palette-agent-offer="true"]');
const servedRow = () => document.querySelector<HTMLElement>('[data-command-palette-ask-served="true"]');

beforeEach(() => {
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false, nextSequence: 1 });
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Search Commands understands requests the device serves', () => {
  it('puts a served request first with its reply line and sends it to Ask on Enter', async () => {
    const { commands, openAsk } = paletteCommands();
    renderPalette(commands);
    typeQuery('make it warmer');
    await waitFor(() => expect(servedRow()).not.toBeNull());

    const options = screen.getAllByRole('option');
    expect(options[0]).toBe(servedRow());
    expect(servedRow()!.getAttribute('data-active')).toBe('true');
    expect(servedRow()!.textContent).toContain('Warmer, +48 %');
    expect(servedRow()!.textContent).toContain('“make it warmer”');
    expect(servedRow()!.textContent).toContain(COMMAND_PALETTE_EFFECT_COPY.draft);
    expect(servedRow()!.textContent).not.toContain(ASK_ENTRY_COPY.offer);
    expect(screen.getByText(COMMAND_PALETTE_EFFECT_COPY.servedHint)).toBeTruthy();

    vi.useFakeTimers();
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(useAskWorkspaceDraftStore.getState().pending).toMatchObject({ text: 'make it warmer', intent: 'send' });
    vi.runAllTimers();
    expect(openAsk).toHaveBeenCalledOnce();
    expect(commands.filter((command) => command !== commands[4]).every((command) => vi.mocked(command.run).mock.calls.length === 0)).toBe(true);
  });

  it('offers a served single word, but leaves a single word that names a command an ordinary search', async () => {
    renderPalette(paletteCommands().commands);
    typeQuery('brighter');
    await waitFor(() => expect(servedRow()).not.toBeNull());
    expect(screen.getAllByRole('option')[0]).toBe(servedRow());
    expect(servedRow()!.textContent).toContain('Brighter, a little');

    // "blur" is a request the planner serves, and also Gaussian Blur's title: the search stays a search.
    typeQuery('blur');
    expect(offerRow()).toBeNull();
    expect(screen.getAllByRole('option')[0].getAttribute('aria-label')).toContain('Gaussian Blur');
  });

  it('keeps an unserved request draft-only, after the commands that name it, and drafts it on choice', async () => {
    const { commands, openAsk } = paletteCommands();
    renderPalette(commands);
    typeQuery('make it warmer');
    await waitFor(() => expect(servedRow()).not.toBeNull());

    typeQuery('remove the background');
    expect(servedRow()).toBeNull();
    const row = offerRow()!;
    expect(row.textContent).toContain(ASK_ENTRY_COPY.offer);
    // The title already says it only fills Ask's box: no "Draft only" chip, and no chip at all.
    expect(row.textContent).not.toContain('Draft');
    expect(row.textContent).toContain('Ask');
    expect(row.getAttribute('data-command-palette-ask-served')).toBeNull();
    expect(row.querySelector('[data-command-palette-row-effect]')).toBeNull();
    const options = screen.getAllByRole('option');
    expect(options.slice(0, 2).map((option) => option.getAttribute('aria-label')!.split(',')[0]).sort()).toEqual(['Background', 'Subject']);
    expect(options[options.length - 1]).toBe(row);
    expect(options[0].getAttribute('data-active')).toBe('true');

    vi.useFakeTimers();
    fireEvent.click(row);
    expect(useAskWorkspaceDraftStore.getState().pending).toMatchObject({ text: 'remove the background', intent: 'draft' });
    vi.runAllTimers();
    expect(openAsk).toHaveBeenCalledOnce();
  });

  it('marks a row that changes the document at once, and no other', () => {
    renderPalette(paletteCommands().commands);
    typeQuery('auto contrast');
    const autoContrast = screen.getAllByRole('option')[0];
    expect(autoContrast.querySelector('[data-command-palette-row-effect="applies"]')?.textContent).toBe(COMMAND_PALETTE_EFFECT_COPY.applies);
    typeQuery('gaussian');
    expect(screen.getAllByRole('option')[0].querySelector('[data-command-palette-row-effect]')).toBeNull();
  });

  it('seats a served row second after a command that names the words, keeping the star rail aligned', async () => {
    const { commands } = paletteCommands();
    commands.unshift(
      { id: 'image.exposure', title: 'Exposure', group: 'Image', keywords: 'brighter lighter', enabled: true, run: vi.fn() },
      { id: 'image.shadows', title: 'Shadows-Highlights', group: 'Image', keywords: 'brighter shadows', enabled: true, run: vi.fn() },
    );
    renderPalette(commands);
    typeQuery('brighter');
    await waitFor(() => expect(servedRow()).not.toBeNull());
    const options = screen.getAllByRole('option');
    expect(options.indexOf(servedRow()!)).toBe(1);
    expect(options[0].getAttribute('aria-label')).toContain('Exposure');
    const rail = screen.getByRole('group', { name: 'Command result favorite controls' });
    expect(rail.children).toHaveLength(options.length);
    expect(rail.children[1].tagName).toBe('DIV');
    expect(rail.children[0].getAttribute('data-command-palette-favorite-toggle')).toBe('image.exposure');
    expect(rail.children[2].getAttribute('data-command-palette-favorite-toggle')).toBe('image.shadows');

    // Arrow navigation walks the rows in their shown order, through the served row.
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(servedRow()!.getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(options[2].getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(input(), { key: 'End', metaKey: true });
    expect(options[2].getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(input(), { key: 'Home', metaKey: true });
    expect(options[0].getAttribute('data-active')).toBe('true');
  });
});
