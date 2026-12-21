// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consumeAskWorkspaceDraft, publishAskWorkspaceDraft, setAskWorkspaceComposerOccupied, useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { consumeAgentWorkspaceGoalDraft, publishAgentWorkspaceGoalDraft, useAgentWorkspaceGoalDraftStore } from '@/lib/shell/agentWorkspaceGoalDraft';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { RECENT_COMMANDS_STORAGE_KEY } from '@/lib/recent/recentCommands';
import { TooltipProvider } from '@/ui/primitives';
import { CommandPalette } from './CommandPalette';

// These cases pin the draft-only offer as it stands without the on-device planner (its load failed, or has not
// landed yet). Served requests — the MAGIC2 P1 row — are covered with the real planner in
// `CommandPalette.askRequest.test.tsx`.
vi.mock('@/lib/command/commandPaletteRequestProbe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/command/commandPaletteRequestProbe')>()),
  loadCommandPaletteRequestProbe: async () => null,
}));

const OUTCOME_QUERY = 'brighten the photo a little';

function paletteCommands(overrides: Partial<PaletteCommand> = {}) {
  const openAsk = vi.fn();
  const runGaussian = vi.fn();
  const commands: PaletteCommand[] = [
    { id: 'filter.gaussian-blur', title: 'Gaussian Blur…', group: 'Filter', enabled: true, run: runGaussian },
    { id: 'editor.window.agent-run', title: ASK_ENTRY_COPY.label, group: 'Window', enabled: true, run: openAsk, ...overrides },
  ];
  return { commands, openAsk, runGaussian };
}

function renderPalette(commands: PaletteCommand[]) {
  const onOpenChange = vi.fn();
  render(<TooltipProvider><CommandPalette commands={commands} contextualSuggestions={[]} experienceMode="pro"
    hasDocument isFreshBlankCanvas={false} onOpenChange={onOpenChange} open /></TooltipProvider>);
  return { onOpenChange };
}
function typeQuery(value: string) { fireEvent.change(screen.getByRole('combobox'), { target: { value } }); }
function offerRow() { return document.querySelector<HTMLElement>('[data-command-palette-agent-offer="true"]'); }
// The palette now carries two status regions: the always-present result
// announcement, and this draft-failure sentence. Select the failure one.
function draftFailureStatus() {
  return screen.getAllByRole('status').find((node) => !node.hasAttribute('data-command-palette-announcement'));
}

beforeEach(() => {
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false, nextSequence: 1 });
  useAgentWorkspaceGoalDraftStore.setState({ pending: null, composerOccupied: false });
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(cleanup);

describe('CommandPalette Ask draft offer', () => {
  it('names the search dialog and input while retaining its nested focus-owner marker', () => {
    renderPalette(paletteCommands().commands);
    expect(screen.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle }).getAttribute('data-gimpshop-focus-layer')).toBe('true');
    expect(screen.getByRole('combobox', { name: ASK_ENTRY_COPY.searchTitle })).toBe(document.activeElement);
  });

  it('appends natural requests as drafts without claiming executable support', () => {
    renderPalette(paletteCommands().commands);
    typeQuery('paint a mural on the wall');
    const row = offerRow()!;
    expect(row.textContent).toContain(ASK_ENTRY_COPY.offer);
    expect(row.textContent).toContain('“paint a mural on the wall”');
    // The title already says it only fills Ask's box: no "Draft only" chip, and no chip at all.
    expect(row.textContent).not.toContain('Draft');
    expect(row.textContent).toContain('Ask');
    expect(screen.getByText(ASK_ENTRY_COPY.draftKeyboardHint)).toBeTruthy();
    const options = screen.getAllByRole('option');
    expect(options[options.length - 1]).toBe(row);
  });

  it('reaches the synthetic draft offer with Arrow navigation without making End skip the corpus', async () => {
    const { commands, openAsk } = paletteCommands();
    commands.unshift({
      id: 'filter.brighten-highlights',
      title: 'Brighten Highlights',
      group: 'Filter',
      keywords: OUTCOME_QUERY,
      enabled: true,
      run: vi.fn(),
    });
    renderPalette(commands);
    typeQuery(OUTCOME_QUERY);
    const input = screen.getByRole('combobox');

    fireEvent.keyDown(input, { key: 'End', metaKey: true });
    expect(screen.getByRole('option', { name: /Brighten Highlights/ }).getAttribute('data-active')).toBe('true');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(offerRow()?.getAttribute('data-active')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe('command-option-1');
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(openAsk).toHaveBeenCalledOnce());
  });

  it('keeps exact and prefix command matches ahead of drafting', () => {
    renderPalette(paletteCommands().commands);
    typeQuery('gaussian bl');
    expect(offerRow()).toBeNull();
    expect(screen.getAllByRole('option')[0].textContent).toContain('Gaussian Blur…');
  });

  it.each(['disabled', 'absent'] as const)('respects an %s Ask command in the current artifact or surface', variant => {
    const { commands } = paletteCommands({ enabled: variant !== 'disabled' });
    renderPalette(variant === 'absent' ? commands.slice(0, 1) : commands);
    typeQuery(OUTCOME_QUERY);
    expect(offerRow()).toBeNull();
  });

  it('publishes only to Ask and defers opening until the palette closes', async () => {
    publishAgentWorkspaceGoalDraft('a legacy reviewed brief');
    const { commands, openAsk, runGaussian } = paletteCommands();
    const { onOpenChange } = renderPalette(commands);
    typeQuery(OUTCOME_QUERY);
    fireEvent.click(offerRow()!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(openAsk).toHaveBeenCalledOnce());
    const pending = useAskWorkspaceDraftStore.getState().pending!;
    expect(consumeAskWorkspaceDraft(pending.sequence)).toBe(OUTCOME_QUERY);
    expect(consumeAgentWorkspaceGoalDraft()).toBe('a legacy reviewed brief');
    expect(runGaussian).not.toHaveBeenCalled();
    expect(localStorage.getItem(RECENT_COMMANDS_STORAGE_KEY) ?? '').not.toContain('agent-goal-offer');
  });

  it.each(['occupied', 'pending'] as const)('retains both the query and existing %s draft on a conflict', conflict => {
    if (conflict === 'occupied') setAskWorkspaceComposerOccupied(true);
    else publishAskWorkspaceDraft('first request');
    const before = useAskWorkspaceDraftStore.getState().pending;
    const { commands, openAsk } = paletteCommands();
    const { onOpenChange } = renderPalette(commands);
    typeQuery(OUTCOME_QUERY);
    fireEvent.click(offerRow()!);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(openAsk).not.toHaveBeenCalled();
    expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe(OUTCOME_QUERY);
    expect(draftFailureStatus()?.textContent).toBe(conflict === 'occupied' ? ASK_ENTRY_COPY.draftOccupied : ASK_ENTRY_COPY.draftPending);
    expect(useAskWorkspaceDraftStore.getState().pending).toEqual(before);
  });
});
