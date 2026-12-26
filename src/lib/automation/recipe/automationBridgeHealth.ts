import { type AutomationBridgeHealthInput, type AutomationBridgeHealth, AUTOMATION_BROWSER_API_METHODS, AUTOMATION_EVENT_COMMANDS, type AutomationBridgeHealthCheck, type AutomationBridgeHealthStatus, type AutomationSurfaceMismatch } from '@/lib/automation/recipe/bridge';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { APP_SHORT_NAME } from '@/lib/brand';

export const AUTOMATION_BRIDGE_SELF_TEST_RECIPE: AutomationRecipe = {
  id: 'bridge-self-test',
  name: 'Bridge Self-Test',
  description: `Validates the ${APP_SHORT_NAME} automation recipe contract without editing the document.`,
  loop: 'proofing-handoff',
  tags: ['automation', 'self-test'],
  steps: [
    { type: 'operator-note', note: 'Automation bridge contract is reachable.' },
  ],
};

/**
 * Compares two surfaces by membership rather than by length. A count check
 * cannot tell a renamed command from a correct one; this can.
 */
export function automationSurfaceMismatch(declared: readonly string[], observed: readonly string[]): AutomationSurfaceMismatch {
  const observedMembers = new Set(observed);
  const declaredMembers = new Set(declared);

  return {
    missing: declared.filter((member) => !observedMembers.has(member)),
    unexpected: observed.filter((member) => !declaredMembers.has(member)),
  };
}

export function surfaceDetail(noun: string, observed: readonly string[], mismatch: AutomationSurfaceMismatch): string {
  const problems: string[] = [];

  if (mismatch.missing.length > 0) {
    problems.push('missing ' + mismatch.missing.join(', '));
  }

  if (mismatch.unexpected.length > 0) {
    problems.push('undeclared ' + mismatch.unexpected.join(', '));
  }

  return problems.length === 0
    ? observed.length.toString() + ' ' + noun
    : observed.length.toString() + ' ' + noun + ' (' + problems.join('; ') + ')';
}

export function automationBridgeHealth(input: AutomationBridgeHealthInput): AutomationBridgeHealth {
  // Identity, not length: a surface that swapped one command for another has the
  // same count and must still fail the check.
  const apiMismatch = automationSurfaceMismatch(AUTOMATION_BROWSER_API_METHODS, input.apiMethods);
  const eventMismatch = automationSurfaceMismatch(AUTOMATION_EVENT_COMMANDS, input.eventCommands);
  const checks: AutomationBridgeHealthCheck[] = [
    {
      detail: input.builtInRecipeCount.toString() + ' built-ins, ' + input.customRecipeCount.toString() + ' custom',
      id: 'recipes',
      label: 'Recipe library',
      ok: input.builtInRecipeCount >= 5,
      required: true,
    },
    {
      detail: surfaceDetail('browser methods', input.apiMethods, apiMismatch),
      id: 'api',
      label: 'Window API',
      ok: apiMismatch.missing.length === 0 && apiMismatch.unexpected.length === 0,
      required: true,
    },
    {
      detail: surfaceDetail('DOM commands', input.eventCommands, eventMismatch),
      id: 'events',
      label: 'Event gateway',
      ok: eventMismatch.missing.length === 0 && eventMismatch.unexpected.length === 0,
      required: true,
    },
    {
      detail: input.hasCanvasActions ? 'Runtime actions registered' : 'Canvas actions are still mounting',
      id: 'canvas-actions',
      label: 'Runtime',
      ok: input.hasCanvasActions,
      required: true,
    },
    {
      detail: input.hasDocument ? 'Active document can run recipes' : 'Open or create a document to run edit/export steps',
      id: 'document',
      label: 'Document',
      ok: input.hasDocument,
      required: false,
    },
  ];
  const requiredReady = checks.every((check) => !check.required || check.ok);
  const status: AutomationBridgeHealthStatus = requiredReady
    ? input.hasDocument ? 'ready' : 'ready-no-document'
    : 'offline';

  return {
    checks,
    status,
    summary: status === 'ready'
      ? 'Bridge ready for agents and runnable recipes.'
      : status === 'ready-no-document'
        ? 'Bridge ready for agents; open a document before running recipes.'
        : 'Bridge not ready yet.',
  };
}
