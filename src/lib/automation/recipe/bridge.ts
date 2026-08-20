import {
  AUTOMATION_MANIFEST_BROWSER_API_METHODS,
  AUTOMATION_MANIFEST_BROWSER_API_METHOD_NAMES,
  AUTOMATION_MANIFEST_EVENT_COMMANDS,
  automationBrowserApiMethodName,
  type AutomationBrowserApiMethod,
  type AutomationEventCommand,
} from './commandManifest';
import type { AutomationRecipe } from './recipeTypes';

export const AUTOMATION_BROWSER_GLOBAL = 'window.gimpshopAutomation';
export const AUTOMATION_COMMAND_EVENT = 'gimpshop:automation-command';
export const OPENAI_AUTOMATION_BROWSER_RUN_EVENT = 'gimpshop:openai-automation-run';
export const AUTOMATION_RESULT_EVENT = 'gimpshop:automation-result';
export const AUTOMATION_REPORT_EVENT = 'gimpshop:automation-report';
export const AUTOMATION_MANIFEST_ELEMENT_ID = 'gimpshop-automation-manifest';
export const AUTOMATION_READY_ATTRIBUTE = 'data-gimpshop-automation';

/**
 * Derived from `AUTOMATION_COMMAND_MANIFEST` — never hand-edit. Add a manifest
 * entry carrying the `window-api` transport instead. The export name and the
 * element type (a closed union of method signature literals) are part of the
 * contract other modules and lanes compile against.
 */
export const AUTOMATION_BROWSER_API_METHODS: readonly AutomationBrowserApiMethod[] = AUTOMATION_MANIFEST_BROWSER_API_METHODS;

/**
 * Derived from `AUTOMATION_COMMAND_MANIFEST` — never hand-edit. Add a manifest
 * entry carrying the `dom-event` transport instead.
 */
export const AUTOMATION_EVENT_COMMANDS: readonly AutomationEventCommand[] = AUTOMATION_MANIFEST_EVENT_COMMANDS;

export const AUTOMATION_BRIDGE_SELF_TEST_RECIPE: AutomationRecipe = {
  id: 'bridge-self-test',
  name: 'Bridge Self-Test',
  description: 'Validates the GIMPshop automation recipe contract without editing the document.',
  loop: 'proofing-handoff',
  tags: ['automation', 'self-test'],
  steps: [
    { type: 'operator-note', note: 'Automation bridge contract is reachable.' },
  ],
};

export type AutomationBridgeHealthStatus = 'ready' | 'ready-no-document' | 'offline';

export interface AutomationBridgeHealthInput {
  /** Window API method signatures actually reachable, compared by identity to the manifest. */
  apiMethods: readonly string[];
  builtInRecipeCount: number;
  customRecipeCount: number;
  /** DOM `CustomEvent` command names actually accepted, compared by identity to the manifest. */
  eventCommands: readonly string[];
  hasCanvasActions: boolean;
  hasDocument: boolean;
}

export interface AutomationSurfaceMismatch {
  /** Declared by the manifest but absent from the observed surface. */
  missing: string[];
  /** Present on the observed surface but not declared by the manifest. */
  unexpected: string[];
}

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

function surfaceDetail(noun: string, observed: readonly string[], mismatch: AutomationSurfaceMismatch): string {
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

/**
 * Maps an installed `window.gimpshopAutomation` object onto manifest method
 * signatures. Declared-and-present methods report their signature; any other
 * callable property reports its bare name so the identity check can flag it as
 * undeclared surface rather than silently tolerating drift.
 */
export function automationInstalledBrowserApiMethods(api: unknown): string[] {
  if (api === null || typeof api !== 'object') {
    return [];
  }

  const record = api as Record<string, unknown>;
  const signatureByName = new Map(
    AUTOMATION_BROWSER_API_METHODS.map((method) => [automationBrowserApiMethodName(method), method] as const),
  );

  return Object.keys(record)
    .filter((key) => typeof record[key] === 'function')
    .map((key) => signatureByName.get(key) ?? key);
}

export { AUTOMATION_MANIFEST_BROWSER_API_METHOD_NAMES as AUTOMATION_BROWSER_API_METHOD_NAMES };

export interface AutomationBridgeHealthCheck {
  detail: string;
  id: 'recipes' | 'api' | 'events' | 'canvas-actions' | 'document';
  label: string;
  ok: boolean;
  required: boolean;
}

export interface AutomationBridgeHealth {
  checks: AutomationBridgeHealthCheck[];
  status: AutomationBridgeHealthStatus;
  summary: string;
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
