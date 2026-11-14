// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPalette';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { TooltipProvider } from '@/ui/primitives';

const load = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@/lib/command/commandPaletteRequestProbe', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/command/commandPaletteRequestProbe')>();
  return { ...original, loadCommandPaletteRequestProbe: () => { load.calls += 1; return original.loadCommandPaletteRequestProbe(); } };
});

import { CommandPalette } from './CommandPalette';

/** MAGIC2 P1: the planner rides in the Agent chunk, so an ordinary command search must never fetch it. */
describe('Search Commands loads the on-device planner only for words that could be a request', () => {
  afterEach(cleanup);

  it('fetches nothing for searches that name commands, and the planner once for a request', async () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    const commands: PaletteCommand[] = [
      { id: 'filter.gaussian-blur', title: 'Gaussian Blur…', group: 'Filter', enabled: true, run: vi.fn() },
      { id: 'image.levels', title: 'Levels…', group: 'Image', enabled: true, run: vi.fn() },
      { id: 'editor.window.agent-run', title: ASK_ENTRY_COPY.label, group: 'Window', enabled: true, run: vi.fn() },
    ];
    render(<TooltipProvider><CommandPalette commands={commands} contextualSuggestions={[]} experienceMode="pro"
      hasDocument isFreshBlankCanvas={false} onOpenChange={vi.fn()} open /></TooltipProvider>);
    const input = screen.getByRole('combobox');
    for (const query of ['blur', 'gaussian bl', 'levels', 'lev']) fireEvent.change(input, { target: { value: query } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(load.calls).toBe(0);

    fireEvent.change(input, { target: { value: 'make it warmer' } });
    await waitFor(() => expect(document.querySelector('[data-command-palette-ask-served="true"]')).not.toBeNull());
    fireEvent.change(input, { target: { value: 'brighter' } });
    await waitFor(() => expect(document.querySelector('[data-command-palette-ask-served="true"]')?.textContent).toContain('Brighter'));
    expect(load.calls).toBe(1);
  });
});
