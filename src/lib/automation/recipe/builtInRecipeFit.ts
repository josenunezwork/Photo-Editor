/** Sizes the text of a built-in recipe to the photo it runs on. */

import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
import type { AutomationRecipe, AutomationTextLayerStep } from './recipeTypes';

/** Built-in text sizes and positions are written for a photo whose shorter side is this long. */
const BUILT_IN_FRAME_PX = 1000;
/** Generous width of one bold character in em, so a long line shrinks before it reaches the edge. */
const BOLD_CHARACTER_EM = 0.62;
/** The recipe schema's own `fontSize` range. */
const MIN_FONT_PX = 6;
const MAX_FONT_PX = 400;

function fitText(text: AutomationTextLayerStep, photo: Readonly<{ width: number; height: number }>): AutomationTextLayerStep {
  const { fontSize, position } = text;
  if (fontSize === undefined || position === undefined) return text;
  const scale = Math.min(photo.width, photo.height) / BUILT_IN_FRAME_PX;
  const x = Math.round(position.x * scale);
  const longestLine = Math.max(1, ...text.content.split('\n').map((line) => [...line].length));
  const widest = (photo.width - 2 * x) / (longestLine * BOLD_CHARACTER_EM);
  return {
    ...text,
    fontSize: Math.max(MIN_FONT_PX, Math.min(MAX_FONT_PX, Math.round(Math.min(fontSize * scale, widest)))),
    position: { x, y: Math.round(position.y * scale) },
  };
}

/**
 * A recipe states text in photo pixels, which suits the one photo it was made on. A built-in recipe runs on any photo,
 * so its own text steps are scaled. A person's recipe, and a built-in step whose size or position was changed, keep
 * their exact pixels.
 */
export function fitBuiltInRecipeText(
  recipe: AutomationRecipe,
  photo: Readonly<{ width: number; height: number }> | null | undefined,
): AutomationRecipe {
  const builtIn = BUILT_IN_AUTOMATION_RECIPES.find((candidate) => candidate.id === recipe.id);
  if (!builtIn || !photo || photo.width <= 0 || photo.height <= 0) return recipe;
  return {
    ...recipe,
    steps: recipe.steps.map((step, index) => {
      const own = builtIn.steps[index];
      if (step.type !== 'add-text-layer' || own?.type !== 'add-text-layer') return step;
      const unchanged = step.text.fontSize === own.text.fontSize
        && step.text.position?.x === own.text.position?.x && step.text.position?.y === own.text.position?.y;
      return unchanged ? { ...step, text: fitText(step.text, photo) } : step;
    }),
  };
}
