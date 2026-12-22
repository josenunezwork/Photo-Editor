import { describe, expect, it } from 'vitest';

import { fitBuiltInRecipeText } from './builtInRecipeFit';
import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
import type { AutomationRecipe, AutomationTextLayerStep } from './recipeTypes';
import { bindAutomationRecipeParameters } from './recipeVariables';

const textOf = (recipe: AutomationRecipe): AutomationTextLayerStep => {
  const step = recipe.steps.find((candidate) => candidate.type === 'add-text-layer');
  if (step?.type !== 'add-text-layer') throw new Error('no text step');
  return step.text;
};
const withText = BUILT_IN_AUTOMATION_RECIPES.filter((recipe) => recipe.steps.some((step) => step.type === 'add-text-layer'));

describe('built-in recipe text', () => {
  it.each(withText.map((recipe) => [recipe.name, recipe] as const))('%s keeps the same share of any photo, inside its margins', (_name, recipe) => {
    const bound = bindAutomationRecipeParameters(recipe).recipe;
    for (const [width, height] of [[300, 300], [1000, 1000], [4000, 3000], [3000, 4000], [6000, 2000]] as const) {
      const side = Math.min(width, height);
      const text = textOf(fitBuiltInRecipeText(bound, { width, height }));
      expect(text.fontSize! / side).toBeCloseTo(textOf(recipe).fontSize! / 1000, 2);
      expect(text.position!.x / side).toBeGreaterThanOrEqual(0.04);
      expect(text.position!.y / side).toBeGreaterThanOrEqual(0.04);
      expect(text.position!.x * 2 + text.fontSize! * 0.62 * text.content.length).toBeLessThanOrEqual(width + text.fontSize!);
    }
  });

  it('shrinks a long line until it fits', () => {
    const recipe = bindAutomationRecipeParameters(withText[0]!, { headline: 'A much longer headline than the starter was drawn for' }).recipe;
    const text = textOf(fitBuiltInRecipeText(recipe, { width: 1000, height: 1000 }));
    expect(text.fontSize).toBeLessThan(textOf(recipe).fontSize!);
    expect(text.position!.x * 2 + text.fontSize! * 0.62 * text.content.length).toBeLessThanOrEqual(1000 + 32);
  });

  it('leaves a person’s own recipe and an edited built-in step at their exact pixels', () => {
    const own = { ...withText[0]!, id: 'my-steps' };
    expect(fitBuiltInRecipeText(own, { width: 4000, height: 4000 })).toBe(own);
    const edited = { ...withText[0]!, steps: withText[0]!.steps.map((step) => step.type === 'add-text-layer' ? { ...step, text: { ...step.text, fontSize: 50 } } : step) };
    expect(textOf(fitBuiltInRecipeText(edited, { width: 4000, height: 4000 })).fontSize).toBe(50);
    expect(fitBuiltInRecipeText(withText[0]!, null)).toBe(withText[0]);
  });
});
