import { AutomationCoreValidationError, canonicalStableJson as stableJson } from '@/lib/automation/core/canonicalJson';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { localMethodCatalog } from './methodLocalCatalog';

const canonicalStableJson = (value: unknown) => stableJson(value, { maxDepth: 24, maxNodes: 12000, maxStringCodeUnits: 150000, maxUtf8Bytes: 200000 });

export type LocalMethodParameters = Readonly<Record<string, number | boolean | string>>;
export const INTERNAL_METHOD_ERROR = 'internal-method-error';

/** Diagnostics can identify the failure without printing provider data, filenames or stack traces. */
export function methodErrorDiagnostic(error: unknown): string {
  if (error instanceof AutomationCoreValidationError) return error.message;
  if (error instanceof TypeError) return 'TypeError';
  if (error instanceof RangeError) return 'RangeError';
  if (error instanceof Error) return 'Error';
  return typeof error;
}

export function reportBrowserMethodError(error: unknown): void {
  // eslint-disable-next-line no-console -- development-only diagnostic for an unexpected method fault; production shows only the honest reason.
  if (import.meta.env.DEV) console.debug('Method failed unexpectedly.', methodErrorDiagnostic(error));
}

/** Admission runs before decoding, creating destinations, or invoking pixel helpers. */
export async function resolveLocalMethodInvocation(raw: unknown, parameters: LocalMethodParameters = {}) {
  const method = parseStoredGeneralImageMethodDefinition(raw);
  if (!method || method.schema !== 'general-image-method-v6') throw new Error('invalid-local-method');
  const values: Record<string, number | boolean | string> = {};
  if (Object.keys(parameters).some(name => !method.parameters.some(p => p.name === name))) throw new Error('unknown-parameter');
  for (const p of method.parameters) {
    const value = Object.hasOwn(parameters, p.name) ? parameters[p.name] : p.default;
    if (p.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) || value < p.min || value > p.max
      : p.type === 'boolean' ? typeof value !== 'boolean' : typeof value !== 'string' || value.length > p.maxLength) throw new Error('parameter-out-of-range');
    values[p.name] = value!;
  }
  const catalog = await localMethodCatalog(), artifact = method.artifact;
  if (artifact.capabilityRevision !== catalog.revision
    || artifact.helpers.some(h => !catalog.helpers.some(c => c.op === h.op && c.revision === h.revision && c.digest === h.digest))
    || artifact.checks.some(h => !catalog.checks.some(c => c.metric === h.metric && c.revision === h.revision && c.digest === h.digest))) throw new Error('local-capability-mismatch');
  if (artifact.recipe.steps.some(step => !catalog.recipeSteps.some(allowed => canonicalStableJson(step) === canonicalStableJson(allowed)))) throw new Error('unsupported-fixed-step');
  const ops = artifact.helpers.map(h => h.op).filter(op => op !== 'measure-source');
  if (new Set(ops).size !== ops.length) throw new Error('duplicate-helper');
  return { method, parameters: values, methodDigest: await digestGeneralImageMethodDefinition(method) };
}
