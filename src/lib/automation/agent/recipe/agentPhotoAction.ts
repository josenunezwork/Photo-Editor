import { AUTOMATION_PHOTO_ACTIONS, type AutomationPhotoActionId, type AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';

export interface AgentPhotoActionV1 {
  readonly action: AutomationPhotoActionId;
  /** A locally constructed recipe; it never retains provider-owned objects. */
  readonly recipe: AutomationRecipe;
}

function ownEnumerableData(value: object, key: string): unknown | null {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && descriptor.enumerable && 'value' in descriptor ? descriptor.value : null;
}

function ownDataRecord(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return null;
  const actualKeys = Object.keys(value);
  if (actualKeys.length !== keys.length || !keys.every((key) => actualKeys.includes(key)) || Object.getOwnPropertySymbols(value).length !== 0) return null;
  const output = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    const item = ownEnumerableData(value, key);
    if (item === null) return null;
    output[key] = item;
  }
  return output;
}

function ownSingleStep(value: unknown): string | null {
  if (!Array.isArray(value) || value.length !== 1 || Object.keys(value).length !== 1 || Object.getOwnPropertySymbols(value).length !== 0) return null;
  const descriptor = Object.getOwnPropertyDescriptor(value, '0');
  if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return null;
  const step = ownDataRecord(descriptor.value, ['type', 'action']);
  return step?.type === 'apply-photo-action' && typeof step.action === 'string' ? step.action : null;
}

function localRecipe(action: (typeof AUTOMATION_PHOTO_ACTIONS)[number]): AutomationRecipe {
  const step = Object.freeze(Object.assign(Object.create(null), { action: action.id, type: 'apply-photo-action' as const }));
  const recipe = Object.assign(Object.create(null), {
    description: 'Apply one locally authorized Agent Run photo action.',
    id: 'agent-run-photo-action-' + action.id,
    loop: 'product-cleanup' as const,
    name: 'Agent Run ' + action.label,
    steps: Object.freeze([step]),
    tags: Object.freeze(['agent-run', 'photo-action', action.id]),
  });
  return Object.freeze(recipe) as AutomationRecipe;
}

/**
 * Extracts the only Agent Run pixel mutation from protocol-validated args.
 * Reads never invoke inherited values/getters, and the returned recipe is
 * rebuilt from the closed local action catalog rather than provider data.
 */
export function extractAgentPhotoActionV1(value: unknown): AgentPhotoActionV1 | null {
  const args = ownDataRecord(value, ['steps']);
  const actionId = args ? ownSingleStep(args.steps) : null;
  const action = actionId ? AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === actionId) : null;
  if (!action) return null;
  return Object.freeze(Object.assign(Object.create(null), { action: action.id, recipe: localRecipe(action) })) as AgentPhotoActionV1;
}

/** Reads the Agent Run tool envelope without consulting inherited properties. */
export function extractAgentPhotoActionFromArgumentsV1(value: unknown): AgentPhotoActionV1 | null {
  const args = ownDataRecord(value, ['recipe']);
  return args ? extractAgentPhotoActionV1(args.recipe) : null;
}
