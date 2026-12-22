import { describe, expect, it } from 'vitest';

import { getLayerStylePreset, scaleLayerStylePreset } from '@/engine/layerStylePresets';
import { builtInRecipeStepLabel, builtInStyleScale, fitBuiltInRecipe } from './builtInRecipeFit';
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
      const across = recipe.steps.some((step) => step.type === 'resize-canvas') ? side : width;
      const text = textOf(fitBuiltInRecipe(bound, { width, height }));
      expect(text.fontSize! / side).toBeCloseTo(textOf(recipe).fontSize! / 1000, 2);
      expect(text.position!.x / side).toBeGreaterThanOrEqual(0.04);
      expect(text.position!.y / side).toBeGreaterThanOrEqual(0.04);
      expect(text.position!.x * 2 + text.fontSize! * 0.62 * text.content.length).toBeLessThanOrEqual(across + text.fontSize!);
    }
  });

  it('shrinks a long line until it fits', () => {
    const recipe = bindAutomationRecipeParameters(withText[0]!, { headline: 'A much longer headline than the starter was drawn for' }).recipe;
    const text = textOf(fitBuiltInRecipe(recipe, { width: 1000, height: 1000 }));
    expect(text.fontSize).toBeLessThan(textOf(recipe).fontSize!);
    expect(text.position!.x * 2 + text.fontSize! * 0.62 * text.content.length).toBeLessThanOrEqual(1000 + 32);
  });

  it('leaves a person’s own recipe and an edited built-in step at their exact pixels', () => {
    const own = { ...withText[0]!, id: 'my-steps' };
    expect(fitBuiltInRecipe(own, { width: 4000, height: 4000 })).toBe(own);
    const edited = { ...withText[0]!, steps: withText[0]!.steps.map((step) => step.type === 'add-text-layer' ? { ...step, text: { ...step.text, fontSize: 50 } } : step) };
    expect(textOf(fitBuiltInRecipe(edited, { width: 4000, height: 4000 })).fontSize).toBe(50);
    expect(fitBuiltInRecipe(withText[0]!, null)).toBe(withText[0]);
  });
});

describe('the Social Pack square and the starters’ layer styles', () => {
  const social = bindAutomationRecipeParameters(BUILT_IN_AUTOMATION_RECIPES.find((recipe) => recipe.id === 'social-pack-starter')!).recipe;
  const crop = (recipe: AutomationRecipe) => recipe.steps.find((step) => step.type === 'resize-canvas');

  it.each([[4000, 3000, 3000], [900, 1600, 900], [500, 500, 500]])('crops a %i × %i photo to a centered %i px square before anything is drawn', (width, height, side) => {
    const fitted = fitBuiltInRecipe(social, { width, height });
    expect(fitted.steps[0]).toEqual({ type: 'resize-canvas', width: side, height: side, anchor: 'center' });
  });

  it('keeps a canvas size a person changed, and a person’s own square', () => {
    const edited = { ...social, steps: social.steps.map((step) => step.type === 'resize-canvas' ? { ...step, width: 1080, height: 1080 } : step) };
    expect(crop(fitBuiltInRecipe(edited, { width: 4000, height: 3000 }))).toMatchObject({ width: 1080, height: 1080 });
    expect(builtInRecipeStepLabel(edited, edited.steps[0]!)).toContain('1080');
    expect(builtInRecipeStepLabel(social, social.steps[0]!)).toBe('Crop to a centered square');
    expect(crop(fitBuiltInRecipe({ ...social, id: 'mine' }, { width: 4000, height: 3000 }))).toMatchObject({ width: 1000 });
  });

  it('draws the outline at the same share of the letters on every photo', () => {
    for (const [width, height] of [[300, 300], [1000, 1000], [4000, 3000]] as const) {
      const fitted = fitBuiltInRecipe(social, { width, height });
      expect(builtInStyleScale(social, fitted)).toBeCloseTo(textOf(fitted).fontSize! / 68, 6);
    }
    expect(builtInStyleScale({ ...social, id: 'mine' }, { ...social, id: 'mine' })).toBe(1);
    const restyled = { ...social, steps: social.steps.map((step) => step.type === 'apply-layer-style-preset' ? { ...step, presetId: 'neon' } : step) };
    expect(builtInStyleScale(restyled, fitBuiltInRecipe(restyled, { width: 4000, height: 4000 }))).toBe(1);
  });

  it('scales only a preset’s pixel sizes', () => {
    const sticker = getLayerStylePreset('sticker')!;
    expect(scaleLayerStylePreset(sticker, 1)).toBe(sticker);
    const [stroke, shadow] = scaleLayerStylePreset(sticker, 3).styles;
    expect(stroke!.params).toEqual({ color: '#ffffff', opacity: 1, width: 30, placement: 'outside' });
    expect(shadow!.params).toEqual({ color: '#000000', opacity: 0.4, distance: 24, angle: 135, size: 36 });
    expect(scaleLayerStylePreset(sticker, 0.01).styles[0]!.params.width).toBe(1);
  });
});
