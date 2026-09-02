import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson } from '@/lib/automation/core';
import { historyRecipeDigestV1 } from './historyRecipeDigest';
import { historyRecipeDigestV1 as legacyHistoryRecipeDigestV1 } from './historyRecipeRecorder';
import type { AutomationRecipe } from './recipeTypes';

const recipe: Pick<AutomationRecipe, 'description' | 'id' | 'loop' | 'name' | 'parameters' | 'steps' | 'tags'> = {
  id: 'operator-history-minted-recipe',
  name: 'Exact history recipe',
  description: 'A stable local replay identity.',
  loop: 'product-cleanup',
  parameters: [{ id: 'amount', label: 'Amount', defaultValue: '2' }],
  tags: ['operator-history-recipe-mint-v1'],
  steps: [{ type: 'resize-canvas', width: 1200, height: 628, anchor: 'center' }],
};

describe('historyRecipeDigestV1 eager boundary', () => {
  it('keeps the canonical digest byte-for-byte compatible with the recorder export', async () => {
    const expected = await digestCanonicalJson(recipe, AUTOMATION_CORE_BUDGETS.parser, { domain: 'gimpshop:history-recipe:v1' });
    await expect(historyRecipeDigestV1(recipe)).resolves.toBe(expected);
    await expect(legacyHistoryRecipeDigestV1(recipe)).resolves.toBe(expected);
  });

  it('leaves runtime dependent only on the small digest primitive, not recorder traversal or persistence', () => {
    const runtimeSource = readFileSync(fileURLToPath(new URL('./runtime.ts', import.meta.url)), 'utf8');
    const digestSource = readFileSync(fileURLToPath(new URL('./historyRecipeDigest.ts', import.meta.url)), 'utf8');

    expect(runtimeSource).toContain("from './historyRecipeDigest'");
    expect(runtimeSource).not.toContain("from './historyRecipeRecorder'");
    expect(digestSource).not.toContain('historyRecipeRecorder');
    expect(digestSource).not.toContain('historyRecipeMintWitness');
    expect(digestSource).not.toContain('localStorage');
    expect(digestSource).not.toContain('mintHistoryRecipe');
    expect(digestSource).not.toContain('readHistoryRecipe');
  });
});
