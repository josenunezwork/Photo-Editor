import { describe, expect, it } from 'vitest';

import { AUTOMATION_MINTED_RECIPE_TAG } from './recipes';
import { HISTORY_RECIPE_MINT_TAG, mintHistoryRecipeV1 } from './historyRecipeRecorder';
import { consumeHistoryRecipeMintWitnessV1, createExactHistoryRecipeMintWitnessV1 } from './historyRecipeMintWitness';
import { createBlankDocument } from '@/model/Document';
import type { Command } from '@/state/history';

function command(label: string, step?: unknown): Command {
  const command: Command = {
    label,
    do: () => undefined,
    undo: () => undefined,
  };
  if (step !== undefined) {
    const before = createBlankDocument(2, 2);
    const producer = (step as { type?: string }).type === 'minted-adjustment-add' ? 'agent-add-adjustment' : (step as { type?: string }).type === 'minted-layer-property' ? 'agent-layer-properties' : (step as { type?: string }).type === 'minted-effect-add' ? 'agent-add-effect' : 'agent-resize-canvas';
    const witness = createExactHistoryRecipeMintWitnessV1(step as never, { parentRecipeDigest: null, parentRecipeId: null, producer, stepIndex: null }, before);
    command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, { ...before, revision: before.revision + 1 }, command) ?? undefined;
  }
  return command;
}

describe('mintHistoryRecipeV1', () => {
  it('preserves exact local step order and applies both required local provenance tags', () => {
    const result = mintHistoryRecipeV1([
      command('Warmth', { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'layer', params: { brightness: 0.1 } }),
      command('Opacity', { type: 'minted-layer-property', opacityBps: 8200 }),
    ], { startIndex: 0, endIndex: 1 }, { name: 'Warm Product', description: 'Approved local sequence.' });

    expect(result.blockers).toEqual([]);
    expect(result.stepCount).toBe(2);
    expect(result.recipe).toMatchObject({
      name: 'Warm Product',
      steps: [
        { type: 'minted-adjustment-add', op: 'brightness-contrast' },
        { type: 'minted-layer-property', opacityBps: 8200 },
      ],
    });
    expect(result.recipe?.tags).toEqual(expect.arrayContaining([HISTORY_RECIPE_MINT_TAG, AUTOMATION_MINTED_RECIPE_TAG]));
  });

  it('names every unmappable command and never silently produces a partial recipe', () => {
    const result = mintHistoryRecipeV1([
      command('Add Exact Adjustment', { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'layer' }),
      command('Paint Stroke'),
      command('Broken Effect', { type: 'minted-effect-add', scope: 'layer' }),
    ], { startIndex: 0, endIndex: 2 }, { name: 'Should not save', description: '' });

    expect(result.recipe).toBeNull();
    expect(result.stepCount).toBe(1);
    expect(result.blockers).toEqual([
      { historyIndex: 1, label: 'Paint Stroke', reason: 'missing-exact-step' },
      { historyIndex: 2, label: 'Broken Effect', reason: 'invalid-exact-step' },
    ]);
  });

  it('supports an exact selected subrange rather than inferring from labels', () => {
    const result = mintHistoryRecipeV1([
      command('Paint Stroke'),
      command('Resize', { type: 'resize-canvas', width: 1200, height: 628, anchor: 'center' }),
    ], { startIndex: 1, endIndex: 1 }, { name: 'Social Size', description: '' });

    expect(result.recipe?.steps).toEqual([{ type: 'resize-canvas', width: 1200, height: 628, anchor: 'center' }]);
  });
});
