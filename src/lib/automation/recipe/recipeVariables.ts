/**
 * Recipe parameters: defaults, the variables/variant-queue parsers, and binding.
 */

import type { AutomationRecipe, AutomationRecipeBinding, AutomationRecipeVariables, AutomationRecipeVariableValue, AutomationVariantJob } from './recipeTypes';
import { PARAMETER_ID_PATTERN, cloneAutomationRecipe, validateAutomationRecipe } from './recipeValidation';
import { errorMessage } from '@/lib/platform/errors';
import { isRecord } from '@/lib/guards';

const PARAMETER_TOKEN_PATTERN = /{{\s*([a-z][a-z0-9._-]*)\s*}}/gi;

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

function stringValue(value: AutomationRecipeVariableValue): string {
  return String(value);
}

function collectRecipeTokenIds(value: unknown, ids: Set<string>): void {
  if (typeof value === 'string') {
    for (const match of value.matchAll(PARAMETER_TOKEN_PATTERN)) {
      if (match[1]) {
        ids.add(match[1]);
      }
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => collectRecipeTokenIds(item, ids));
    return;
  }

  if (isRecord(value)) {
    Object.values(value).forEach((item) => collectRecipeTokenIds(item, ids));
  }
}

function recipeTokenIds(recipe: AutomationRecipe): string[] {
  const ids = new Set<string>();

  collectRecipeTokenIds(recipe, ids);

  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

function replaceRecipeTokens(value: unknown, variables: Record<string, string>, missingIds: Set<string>): unknown {
  if (typeof value === 'string') {
    return value.replace(PARAMETER_TOKEN_PATTERN, (_token, id: string) => {
      if (!Object.prototype.hasOwnProperty.call(variables, id)) {
        missingIds.add(id);
        return '';
      }

      return variables[id] ?? '';
    });
  }

  if (Array.isArray(value)) {
    return value.map((item) => replaceRecipeTokens(item, variables, missingIds));
  }

  if (isRecord(value)) {
    const next: Record<string, unknown> = {};

    Object.entries(value).forEach(([key, item]) => {
      next[key] = replaceRecipeTokens(item, variables, missingIds);
    });

    return next;
  }

  return value;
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
  const wordIds = new Set([...automationRecipeParameterIds(clonedRecipe), ...tokenIds]);
  const unknownIds = Object.keys(variables).filter((id) => !wordIds.has(id));

  // Ignoring a misspelt name would put the recipe's old words on every photo, and nobody would notice.
  if (unknownIds.length > 0) {
    throw new Error('This recipe has no word called ' + unknownIds.join(', ') + '. '
      + (wordIds.size > 0 ? 'It has: ' + Array.from(wordIds).sort((a, b) => a.localeCompare(b)).join(', ') + '.' : 'It has no words to fill in.'));
  }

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

  const usedVariables: Record<string, string> = {};

  Array.from(wordIds).sort((a, b) => a.localeCompare(b)).forEach((id) => {
    if (Object.prototype.hasOwnProperty.call(mergedVariables, id)) {
      usedVariables[id] = mergedVariables[id] ?? '';
    }
  });

  const boundRecipe = cloneAutomationRecipe(replaced as AutomationRecipe);
  const declaredIds = automationRecipeParameterIds(clonedRecipe);
  const undeclaredIds = tokenIds.filter((id) => !declaredIds.includes(id));

  // A project run binds the filled-in recipe again with the same words, when a token that was never declared is gone.
  if (undeclaredIds.length > 0) {
    boundRecipe.parameters = [...(boundRecipe.parameters ?? []), ...undeclaredIds.map((id) => ({ id, label: id }))];
  }

  return {
    recipe: boundRecipe,
    variables: usedVariables,
  };
}
