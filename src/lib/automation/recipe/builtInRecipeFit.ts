/** Sizes the text, layer style and square crop of a built-in recipe to the photo it runs on. */

import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
import { automationRecipeStepLabel } from './recipeStats';
import type { AutomationRecipe, AutomationRecipeStep, AutomationTextLayerStep } from './recipeTypes';
import { MAX_AUTOMATION_TEXT_FONT_SIZE, MIN_AUTOMATION_TEXT_FONT_SIZE } from './recipeValidation';

/** Built-in text sizes and positions are written for a photo whose shorter side is this long. */
const BUILT_IN_FRAME_PX = 1000;
/** Generous width of one bold character in em, so a long line shrinks before it reaches the edge. */
const BOLD_CHARACTER_EM = 0.62;

function fitText(text: AutomationTextLayerStep, photo: Readonly<{ width: number; height: number }>): AutomationTextLayerStep {
  const { fontSize, position } = text;
  if (fontSize === undefined || position === undefined) return text;
  const scale = Math.min(photo.width, photo.height) / BUILT_IN_FRAME_PX;
  const x = Math.round(position.x * scale);
  const longestLine = Math.max(1, ...text.content.split('\n').map((line) => [...line].length));
  const widest = (photo.width - 2 * x) / (longestLine * BOLD_CHARACTER_EM);
  return {
    ...text,
    fontSize: Math.max(MIN_AUTOMATION_TEXT_FONT_SIZE, Math.min(MAX_AUTOMATION_TEXT_FONT_SIZE, Math.round(Math.min(fontSize * scale, widest)))),
    position: { x, y: Math.round(position.y * scale) },
  };
}

const builtInFor = (id: string) => BUILT_IN_AUTOMATION_RECIPES.find((candidate) => candidate.id === id);

/**
 * The built-in's own step of the same kind, whatever its place: a job started before a starter gained a step still
 * runs the steps it was approved with. Each starter has at most one text, one style and one crop.
 */
function ownStep<Type extends AutomationRecipeStep['type']>(recipe: Pick<AutomationRecipe, 'id'>, type: Type) {
  return builtInFor(recipe.id)?.steps.find((step): step is Extract<AutomationRecipeStep, { type: Type }> => step.type === type);
}

function sameText(text: AutomationTextLayerStep, own: AutomationTextLayerStep): boolean {
  return text.fontSize === own.fontSize && text.position?.x === own.position?.x && text.position?.y === own.position?.y;
}

/** The starters' square crop: a centered square canvas. */
function isOwnSquare(recipe: Pick<AutomationRecipe, 'id'>, step: AutomationRecipeStep): step is Extract<AutomationRecipeStep, { type: 'resize-canvas' }> {
  const own = ownStep(recipe, 'resize-canvas');
  return step.type === 'resize-canvas' && own !== undefined && own.width === own.height
    && step.width === own.width && step.height === own.height && step.anchor === own.anchor;
}

/**
 * A recipe states sizes in photo pixels, which suits the one photo it was made on. A built-in recipe runs on any photo,
 * so its own steps are scaled: the square crop is the photo's shorter side, and the text is a share of it. A person's
 * recipe, and a built-in step whose size or position was changed, keep their exact pixels.
 */
export function fitBuiltInRecipe(
  recipe: AutomationRecipe,
  photo: Readonly<{ width: number; height: number }> | null | undefined,
): AutomationRecipe {
  if (!builtInFor(recipe.id) || !photo || photo.width <= 0 || photo.height <= 0) return recipe;
  const ownText = ownStep(recipe, 'add-text-layer')?.text;
  let canvas = { width: photo.width, height: photo.height };
  return {
    ...recipe,
    steps: recipe.steps.map((step) => {
      if (step.type === 'resize-canvas') {
        const side = Math.min(canvas.width, canvas.height);
        const fitted = isOwnSquare(recipe, step) ? { ...step, width: side, height: side } : step;
        canvas = { width: fitted.width, height: fitted.height };
        return fitted;
      }
      return step.type === 'add-text-layer' && ownText && sameText(step.text, ownText) ? { ...step, text: fitText(step.text, canvas) } : step;
    }),
  };
}

/**
 * How much larger than its preset a starter's own layer style is drawn: as much as the text it outlines, so the
 * Sticker casing is the same share of the letters on every photo. 1 for anything a person made or changed.
 */
export function builtInStyleScale(recipe: AutomationRecipe, fitted: AutomationRecipe): number {
  const style = recipe.steps.find((step) => step.type === 'apply-layer-style-preset');
  const text = recipe.steps.find((step) => step.type === 'add-text-layer');
  const fittedText = fitted.steps.find((step) => step.type === 'add-text-layer');
  const own = ownStep(recipe, 'add-text-layer')?.text;
  if (style?.type !== 'apply-layer-style-preset' || text?.type !== 'add-text-layer' || fittedText?.type !== 'add-text-layer') return 1;
  if (!own?.fontSize || !sameText(text.text, own) || style.presetId !== ownStep(recipe, 'apply-layer-style-preset')?.presetId) return 1;
  return (fittedText.text.fontSize ?? own.fontSize) / own.fontSize;
}

/** A step as listed before a run: a starter's square crop has no pixel size until it meets a photo. */
export function builtInRecipeStepLabel(recipe: Pick<AutomationRecipe, 'id'>, step: AutomationRecipeStep, labelOf = automationRecipeStepLabel): string {
  return isOwnSquare(recipe, step) ? 'Crop to a centered square' : labelOf(step);
}
