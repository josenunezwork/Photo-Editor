// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HistoryRecipeRecorderDialog } from './HistoryRecipeRecorderDialog';
import { bindHistoryRecipeMintWitnessPlanV1, consumeHistoryRecipeMintWitnessV1, createExactHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { createBlankDocument } from '@/model/Document';
import { loadCustomAutomationRecipes } from '@/lib/automation/recipe/recipeStorage';
import type { Command } from '@/state/history';
import { TooltipProvider } from '@/ui/primitives';

class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function command(label: string, step?: unknown): Command {
  const value: Command = { label, do: () => undefined, undo: () => undefined };
  if (step) {
    const before = createBlankDocument(2, 2);
    const witness = createExactHistoryRecipeMintWitnessV1(step as never, { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-resize-canvas', stepIndex: null }, before);
    const resize = step as { width: number; height: number };
    const after = { ...before, revision: before.revision + 1, width: resize.width, height: resize.height };
    bindHistoryRecipeMintWitnessPlanV1(witness, before, after);
    value.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, after, value) ?? undefined;
  }
  return value;
}

describe('HistoryRecipeRecorderDialog', () => {
  it('previews and explicitly saves an exact selected history range into the local custom library', () => {
    const onSaved: string[] = [];
    render(<TooltipProvider><HistoryRecipeRecorderDialog
      commands={[
        command('Paint Stroke'),
        command('Resize', { type: 'resize-canvas', width: 1200, height: 628, anchor: 'center' }),
      ]}
      onOpenChange={() => undefined}
      onSaved={(name) => onSaved.push(name)}
      open
    /></TooltipProvider>);

    fireEvent.change(screen.getByLabelText('From history step'), { target: { value: '1' } });
    expect(screen.getByText(/resize canvas/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save Recipe' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save Recipe' }));

    expect(onSaved).toEqual(['Recorded History Recipe']);
    expect(loadCustomAutomationRecipes()).toMatchObject([{ name: 'Recorded History Recipe', steps: [{ type: 'resize-canvas', width: 1200, height: 628 }] }]);
  });

  it('names the unsupported command and refuses to save a partial range', () => {
    render(<TooltipProvider><HistoryRecipeRecorderDialog
      commands={[command('Paint Stroke')]}
      onOpenChange={() => undefined}
      onSaved={() => undefined}
      open
    /></TooltipProvider>);

    expect(screen.getByText('Commands Not Included')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Commands Not Included' })).getByText('Paint Stroke')).toBeTruthy();
    expect(screen.getByText(/Adjustments, effects, and layer visibility, opacity, or blend mode can be recorded/)).toBeTruthy();
    expect(screen.getByText(/Layer-scoped steps replay on the active layer of each batch target/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save Recipe' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
