/**
 * Recipe parameters: defaults, the variables/variant-queue parsers, and binding.
 */

import type { AutomationRecipe, AutomationRecipeBinding, AutomationRecipeVariables, AutomationVariantJob } from './recipeTypes';
import { PARAMETER_ID_PATTERN, cloneAutomationRecipe, recipeTokenIds, replaceRecipeTokens, stringValue, validateAutomationRecipe } from './recipeValidation';
import { errorMessage } from '@/lib/platform/errors';
import { isRecord } from '@/lib/guards';

export function automationRecipeDefaultVariables(recipe: Pick<AutomationRecipe, 'parameters'>): AutomationRecipeVariables {
  const variables: AutomationRecipeVariables = {};

  recipe.parameters?.forEach((parameter) => {
    if (parameter.defaultValue !== undefined) {
      variables[parameter.id] = parameter.defaultValue;
    }
  });

  return variables;
}

/**
 * The recipe-variables parser the task-pack and job-sheet readers share: an
 * absent value is `undefined`, a non-object pushes `<path> must be an object.`
 * and yields `undefined`, a non-scalar entry is reported by key. The error
 * strings are pinned by both readers' tests.
 */
export function automationVariablesFromUnknown(value: unknown, path: string, errors: string[]): AutomationRecipeVariables | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!isRecord(value)) {
    errors.push(path + ' must be an object.');
    return undefined;
  }

  const variables: AutomationRecipeVariables = {};

  Object.entries(value).forEach(([key, item]) => {
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      variables[key] = item;
      return;
    }

    errors.push(path + '.' + key + ' must be a string, number, or boolean.');
  });

  return variables;
}

export function automationRecipeParameterIds(recipe: Pick<AutomationRecipe, 'parameters'>): string[] {
  return recipe.parameters?.map((parameter) => parameter.id) ?? [];
}

export function parseAutomationVariablesJson(text: string): { errors: string[]; variables: AutomationRecipeVariables } {
  if (text.trim().length === 0) {
    return { errors: [], variables: {} };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      errors: [errorMessage(error, 'Parameter JSON could not be parsed.')],
      variables: {},
    };
  }

  if (!isRecord(parsed)) {
    return { errors: ['Parameters must be a JSON object.'], variables: {} };
  }

  const variables: AutomationRecipeVariables = {};
  const errors: string[] = [];

  Object.entries(parsed).forEach(([key, value]) => {
    if (!PARAMETER_ID_PATTERN.test(key)) {
      errors.push('Parameter key "' + key + '" is not supported.');
      return;
    }

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      variables[key] = value;
      return;
    }

    errors.push('Parameter "' + key + '" must be a string, number, or boolean.');
  });

  return { errors, variables: errors.length === 0 ? variables : {} };
}

function automationVariablesFromRecord(record: Record<string, unknown>, path: string, errors: string[]): AutomationRecipeVariables {
  const variables: AutomationRecipeVariables = {};

  Object.entries(record).forEach(([key, value]) => {
    if (!PARAMETER_ID_PATTERN.test(key)) {
      errors.push(path + '.' + key + ' is not a supported parameter key.');
      return;
    }

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      variables[key] = value;
      return;
    }

    errors.push(path + '.' + key + ' must be a string, number, or boolean.');
  });

  return variables;
}

export function parseAutomationVariantQueueJson(text: string): { errors: string[]; jobs: AutomationVariantJob[] } {
  if (text.trim().length === 0) {
    return { errors: [], jobs: [] };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      errors: [errorMessage(error, 'Variant queue JSON could not be parsed.')],
      jobs: [],
    };
  }

  if (!Array.isArray(parsed)) {
    return { errors: ['Variant queue must be a JSON array.'], jobs: [] };
  }

  const errors: string[] = [];
  const jobs = parsed.map((item, index): AutomationVariantJob | null => {
    const path = 'variants[' + index.toString() + ']';

    if (!isRecord(item)) {
      errors.push(path + ' must be an object.');
      return null;
    }

    if (Object.prototype.hasOwnProperty.call(item, 'variables')) {
      if (!isRecord(item.variables)) {
        errors.push(path + '.variables must be an object.');
        return null;
      }

      if (item.name !== undefined && typeof item.name !== 'string') {
        errors.push(path + '.name must be a string.');
      }

      return {
        name: typeof item.name === 'string' && item.name.trim().length > 0 ? item.name.trim() : undefined,
        variables: automationVariablesFromRecord(item.variables, path + '.variables', errors),
      };
    }

    return {
      variables: automationVariablesFromRecord(item, path, errors),
    };
  }).filter((job): job is AutomationVariantJob => job !== null);

  return { errors, jobs: errors.length === 0 ? jobs : [] };
}

export function bindAutomationRecipeParameters(
  recipe: AutomationRecipe,
  variables: AutomationRecipeVariables = {},
): AutomationRecipeBinding {
  const clonedRecipe = cloneAutomationRecipe(recipe);
  const mergedVariables: Record<string, string> = {};

  clonedRecipe.parameters?.forEach((parameter) => {
    if (parameter.defaultValue !== undefined) {
      mergedVariables[parameter.id] = parameter.defaultValue;
    }
  });

  Object.entries(variables).forEach(([key, value]) => {
    mergedVariables[key] = stringValue(value);
  });

  const tokenIds = recipeTokenIds(clonedRecipe);
  const missingIds = new Set<string>();

  clonedRecipe.parameters?.forEach((parameter) => {
    if (parameter.required && (!Object.prototype.hasOwnProperty.call(mergedVariables, parameter.id) || mergedVariables[parameter.id].trim().length === 0)) {
      missingIds.add(parameter.id);
    }
  });
  tokenIds.forEach((id) => {
    if (!Object.prototype.hasOwnProperty.call(mergedVariables, id) || mergedVariables[id].trim().length === 0) {
      missingIds.add(id);
    }
  });

  if (missingIds.size > 0) {
    throw new Error('Missing automation parameters: ' + Array.from(missingIds).sort((a, b) => a.localeCompare(b)).join(', '));
  }

  const replaced = replaceRecipeTokens(clonedRecipe, mergedVariables, missingIds);

  if (missingIds.size > 0) {
    throw new Error('Missing automation parameters: ' + Array.from(missingIds).sort((a, b) => a.localeCompare(b)).join(', '));
  }

  const validation = validateAutomationRecipe(replaced);

  if (!validation.ok) {
    throw new Error('Resolved automation recipe is invalid:\n' + validation.errors.join('\n'));
  }

  const usedVariableIds = new Set([...automationRecipeParameterIds(clonedRecipe), ...tokenIds]);
  const usedVariables: Record<string, string> = {};

  Array.from(usedVariableIds).sort((a, b) => a.localeCompare(b)).forEach((id) => {
    if (Object.prototype.hasOwnProperty.call(mergedVariables, id)) {
      usedVariables[id] = mergedVariables[id] ?? '';
    }
  });

  return {
    recipe: cloneAutomationRecipe(replaced as AutomationRecipe),
    variables: usedVariables,
  };
}
