export interface CanonicalJsonBudget {
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly maxStringCodeUnits: number;
  readonly maxUtf8Bytes: number;
}

export class AutomationCoreValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AutomationCoreValidationError';
  }
}

/**
 * Frozen Wave-0 contract. It deliberately rejects use until Lane E supplies
 * the bounded canonicalizer rather than silently accepting unbounded input.
 */
const OWN = Object.prototype.hasOwnProperty;
// Capture the intrinsic once. Callers can pass hostile values after module
// initialization, so do not use a potentially replaced `.sort` method.
const nativeSort = Array.prototype.sort;

function validateBudget(budget: CanonicalJsonBudget): void {
  const values = [budget.maxDepth, budget.maxNodes, budget.maxStringCodeUnits, budget.maxUtf8Bytes];
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]!;
    if (!Number.isSafeInteger(value) || value < 0) throw new AutomationCoreValidationError('Invalid canonical JSON budget.');
  }
}

/** Canonical JSON for untrusted data-only graphs. It rejects aliases as well as cycles. */
export function canonicalStableJson(value: unknown, budget: CanonicalJsonBudget): string {
  validateBudget(budget);
  const seen = new WeakSet<object>();
  let nodes = 0;
  let textUnits = 0;
  const visit = (current: unknown, depth: number): string => {
    if (++nodes > budget.maxNodes || depth > budget.maxDepth) throw new AutomationCoreValidationError('Canonical JSON exceeds structural budget.');
    if (current === null || typeof current === 'boolean') return JSON.stringify(current);
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new AutomationCoreValidationError('Canonical JSON contains a non-finite number.');
      return JSON.stringify(current);
    }
    if (typeof current === 'string') {
      textUnits += current.length;
      if (textUnits > budget.maxStringCodeUnits) throw new AutomationCoreValidationError('Canonical JSON exceeds string budget.');
      return JSON.stringify(current);
    }
    if (typeof current !== 'object') throw new AutomationCoreValidationError('Canonical JSON contains a non-JSON value.');
    if (seen.has(current)) throw new AutomationCoreValidationError('Canonical JSON contains an alias or cycle.');
    seen.add(current);
    if (Array.isArray(current)) {
      const prototype = Object.getPrototypeOf(current);
      if ((prototype !== Array.prototype && prototype !== null) || Object.getOwnPropertySymbols(current).length !== 0) throw new AutomationCoreValidationError('Canonical JSON array is not native data.');
      const length = Object.getOwnPropertyDescriptor(current, 'length');
      if (!length || !OWN.call(length, 'value') || length.value < 0 || !Number.isSafeInteger(length.value) || Object.getOwnPropertyNames(current).length !== length.value + 1) throw new AutomationCoreValidationError('Canonical JSON array is not dense.');
      // Every item occupies at least one canonical node. Reject before walking
      // or concatenating a giant data array.
      if (length.value > budget.maxNodes - nodes) throw new AutomationCoreValidationError('Canonical JSON exceeds structural budget.');
      let result = '[';
      for (let index = 0; index < length.value; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
        if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) throw new AutomationCoreValidationError('Canonical JSON array has an accessor.');
        if (index) result += ',';
        result += visit(descriptor.value, depth + 1);
      }
      return `${result}]`;
    }
    const prototype = Object.getPrototypeOf(current);
    if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(current).length !== 0) throw new AutomationCoreValidationError('Canonical JSON object is not plain data.');
    const keys = Object.getOwnPropertyNames(current);
    // Do this before allocating per-key pairs or sorting. A record with more
    // own values than the remaining node budget cannot ever be canonical.
    if (keys.length > budget.maxNodes - nodes) throw new AutomationCoreValidationError('Canonical JSON exceeds structural budget.');
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      textUnits += key.length;
      if (textUnits > budget.maxStringCodeUnits) throw new AutomationCoreValidationError('Canonical JSON exceeds string budget.');
    }
    // Native string sorting is deterministic lexicographic UTF-16 ordering
    // and avoids the old quadratic insertion sort for adversarial key sets.
    nativeSort.call(keys);
    let result = '{';
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) throw new AutomationCoreValidationError('Canonical JSON object has an accessor.');
      if (index) result += ',';
      result += `${JSON.stringify(key)}:${visit(descriptor.value, depth + 1)}`;
    }
    return `${result}}`;
  };
  const result = visit(value, 0);
  if (new TextEncoder().encode(result).byteLength > budget.maxUtf8Bytes) throw new AutomationCoreValidationError('Canonical JSON exceeds UTF-8 budget.');
  return result;
}

// In a file of its own because start-up loads this one and never asks for it. Do not call it here.
export { hasNoDuplicateJsonKeys } from './duplicateJsonKeys';
