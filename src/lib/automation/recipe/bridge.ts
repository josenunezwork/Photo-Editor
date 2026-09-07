import {
  AUTOMATION_MANIFEST_BROWSER_API_METHODS,
  AUTOMATION_MANIFEST_BROWSER_API_METHOD_NAMES,
  AUTOMATION_MANIFEST_EVENT_COMMANDS,
  automationBrowserApiMethodName,
  type AutomationBrowserApiMethod,
  type AutomationEventCommand,
} from './commandManifest';
import type { AutomationRecipe } from './recipeTypes';
import { isRecord } from '@/lib/guards';
import type { OpenAiAutomationBrowserRunEventDetail } from '@/lib/automation/provider/openaiBrowser';

export const AUTOMATION_BROWSER_GLOBAL = 'window.gimpshopAutomation';
export const AUTOMATION_COMMAND_EVENT = 'gimpshop:automation-command';
export const OPENAI_AUTOMATION_BROWSER_RUN_EVENT = 'gimpshop:openai-automation-run';
export const AUTOMATION_RESULT_EVENT = 'gimpshop:automation-result';
export const AUTOMATION_REPORT_EVENT = 'gimpshop:automation-report';
export const AUTOMATION_MANIFEST_ELEMENT_ID = 'gimpshop-automation-manifest';
export const AUTOMATION_READY_ATTRIBUTE = 'data-gimpshop-automation';

/**
 * Structural validator for the detail carried on
 * {@link OPENAI_AUTOMATION_BROWSER_RUN_EVENT}.
 *
 * It lives here, beside the event name it validates, rather than in
 * `provider/openaiBrowser.ts` where it was written — that module moved into
 * `agent-provider-lazy/` on 2026-09-05 (north-star §11.38), and this guard has
 * one caller that CANNOT await it: the Automation panel's `window` listener
 * validates the detail before bumping `agentCommandGestureRef`, and that bump
 * has to stay on the synchronous path. Bumping it first and validating after an
 * `await` would invalidate an in-flight run on every unrelated event; validating
 * after the bump would let one through. Neither is acceptable for a token whose
 * job is to stop one feature's provider summary being posted as another's
 * outcome, so the predicate moved to the precached side instead.
 *
 * The predicate's TYPE still lives with the feature and is imported for types
 * only, which the build erases — `openaiBrowser.ts` re-exports this function so
 * its public surface is unchanged.
 */
export function isOpenAiAutomationBrowserRunEventDetail(value: unknown): value is OpenAiAutomationBrowserRunEventDetail {
  if (!isRecord(value)) {
    return false;
  }

  const source = value.source;
  const result = value.result;

  return source === 'mock'
    && typeof value.instruction === 'string'
    && typeof value.model === 'string'
    && (value.sourceImageName === undefined
      || value.sourceImageName === null
      || typeof value.sourceImageName === 'string')
    && (value.imageContext === null || isRecord(value.imageContext))
    && (value.imageContextError === null || typeof value.imageContextError === 'string')
    && (value.imageContextSource === 'canvas'
      || value.imageContextSource === 'compositor'
      || value.imageContextSource === 'disabled'
      || value.imageContextSource === 'none')
    && isRecord(result)
    && Array.isArray(result.executions)
    && Array.isArray(result.responseIds)
    && typeof result.model === 'string'
    && typeof result.outputText === 'string'
    && typeof result.rounds === 'number'
    && typeof result.toolCallCount === 'number';
}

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

/* -------------------------------------------------------------------------- */
/* Development-only series-runner hold (R113)                                  */
/* -------------------------------------------------------------------------- */

/**
 * R113 — a development-only hold on the automation bridge, so a Playwright case
 * can press Stop while a series runner still has uncommitted targets.
 *
 * ## Why a hold exists at all
 * The two `canvas-reply-project-rollout` Stop cases assert that a stopped
 * series job parks as `interrupted` with every uncommitted source preserved.
 * That assertion is only reachable while work remains: a runner that has
 * already committed every accepted target truthfully reports `succeeded`, and
 * the case proves nothing. Lane test-hardening's warmed press narrowed the
 * window to a ~30× margin and the race still returned about one run in three
 * (root findings R93 and R113), because the contended resource is the page's
 * main thread — the same thread Playwright's actionability polling needs — not
 * CPU. No amount of press-warming closes a window whose width the machine
 * chooses; a hold removes the window instead.
 *
 * ## Why it is absent from production
 * A person must never be able to wedge a runner. The entry point is installed
 * only under `import.meta.env.DEV` and both functions refuse outside it, so
 * with the install and the runner's read both eliminated as dead branches the
 * whole section is unreferenced and Rollup drops it.
 *
 * The standing proof is a grep of a real build for `__gimpshopSeriesRunnerHold`,
 * and that string specifically: it is a property of `window`, so no minifier
 * renames it, and it is the only way into the hold from a page. Measured on
 * 2026-09-07 — present in one chunk of a `NODE_ENV=development vite build`,
 * absent from every file of a production `vite build` (102 chunks; the only
 * residue anywhere is the identifier `awaitSeriesRunnerHold` in one hidden
 * `.js.map` name table, which ships no code and which no chunk references,
 * `sourcemap: 'hidden'`). {@link SERIES_RUNNER_HOLD_DEV_ONLY} is a source-level
 * fail-closed refusal rather than a second grep target: its branch is dead in a
 * development build and dropped from a production one, so it appears in neither.
 *
 * ## What it is NOT
 * It is not a product pause and grants no authority. It suspends the runner
 * between targets and nothing else: work already dispatched settles on its own
 * terms, Stop keeps its ordinary meaning, and releasing the hold lets the
 * runner re-read the stop flag exactly as it would have without it.
 */
const SERIES_RUNNER_HOLD_DEV_ONLY = 'gimpshop-series-runner-hold-v1 exists only in development builds.';

declare global {
  interface Window {
    /**
     * Development-only. Present only in `import.meta.env.DEV` builds; a
     * Playwright case takes the hold, keeps the returned release function in
     * page scope, and calls it after Stop has landed.
     */
    __gimpshopSeriesRunnerHold?: typeof holdSeriesRunner;
  }
}

let seriesRunnerHoldGate: Promise<void> | null = null;
let releaseSeriesRunnerHold: () => void = () => undefined;

/**
 * Takes the hold and returns the function that releases it. Releasing is
 * idempotent, and taking a hold that is already held returns the same release,
 * so a case can never leave two gates behind. Throws outside development,
 * where the hold does not exist.
 */
export function holdSeriesRunner(): () => void {
  if (!import.meta.env.DEV) {
    throw new Error(SERIES_RUNNER_HOLD_DEV_ONLY);
  }

  if (seriesRunnerHoldGate) {
    return releaseSeriesRunnerHold;
  }

  let settle: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    settle = () => resolve();
  });

  seriesRunnerHoldGate = gate;
  releaseSeriesRunnerHold = () => {
    if (seriesRunnerHoldGate !== gate) {
      return;
    }

    seriesRunnerHoldGate = null;
    releaseSeriesRunnerHold = () => undefined;
    settle();
  };

  return releaseSeriesRunnerHold;
}

/**
 * Awaited by a series runner at a target boundary. Resolves immediately when no
 * hold is taken and in every production build, so the runner's ordinary path is
 * unchanged. The loop re-reads the gate because a case may take the hold again
 * while the runner is suspended on the previous one.
 */
export async function awaitSeriesRunnerHold(): Promise<void> {
  if (!import.meta.env.DEV) {
    return;
  }

  while (seriesRunnerHoldGate) {
    await seriesRunnerHoldGate;
  }
}

// The `try` is not defensive programming, it is the Node import graph: Playwright
// transpiles a spec's static `@/…` imports itself, without Vite, so `import.meta.env`
// is `undefined` there and reading `.DEV` throws at import time — which would take
// down every spec whose graph reaches this module. Nothing else may go inside it:
// the operand order is what a production build folds away (`false && …`), and the
// grep in the block comment above is the proof that it does.
try {
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    window.__gimpshopSeriesRunnerHold = holdSeriesRunner;
  }
} catch {
  /* No Vite env: a Node transpile of an importer, never a browser. */
}
