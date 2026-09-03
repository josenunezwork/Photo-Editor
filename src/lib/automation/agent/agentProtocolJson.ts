/**
 * The Agent Run wire canonicalizer, kept in a dependency-free leaf.
 *
 * `agentRunProtocol.ts` is the hub of the agent tool graph — it statically
 * imports every per-tool parser, the tool surface, and the capability catalog.
 * The reviewed-procedure contracts under `../procedure/` need only this one
 * digest function, and reaching it through the hub pinned ~85 kB of
 * Agent-Run-only parser code into the install-precached automation chunks.
 *
 * Behaviour is unchanged from where this lived before: the same reflection
 * primordials, the same `AUTOMATION_CORE_BUDGETS.agentRunProtocol` limits, the
 * same alias-tolerant pre-pass. `agentRunProtocol.ts` re-exports
 * `canonicalStableJson`, so no caller needs to know the function moved.
 */

import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { canonicalStableJson as canonicalCore } from '@/lib/automation/core/canonicalJson';

export const encoder = new TextEncoder();
// Capture only reflection primordials. Do not depend on mutable Array.prototype
// methods while canonicalizing an untrusted procedure or its digest domain.
export const objectKeys = Object.keys;
export const ownDescriptor = Object.getOwnPropertyDescriptor;
export const ownDescriptors = Object.getOwnPropertyDescriptors;
export const ownSymbols = Object.getOwnPropertySymbols;
export const objectPrototypeOf = Object.getPrototypeOf;
export const arrayIsArray = Array.isArray;
export const defineOwn = Object.defineProperty;
export const own = Object.prototype.hasOwnProperty;

export function appendArrayItem<T>(target: T[], item: T): void {
  // Defining an own slot avoids an ambient Array.prototype numeric setter.
  defineOwn(target, String(target.length), { configurable: true, enumerable: true, value: item, writable: true });
}

/**
 * Do **not** replace this with `isExactDataRecord` from `@/lib/automation/guards`, even though the
 * two admit exactly the same values. IMP56 consolidated ~29 drifted copies of that predicate across
 * `src` and `scripts` onto two shared tiers; this one is deliberately not among them, and the
 * `no-restricted-syntax` rule that now guards the vocabulary carries an explicit exception for it.
 *
 * The shared tier is written as `Object.values(…).every(…)`, so it reaches through live
 * `Object.values` and a mutable `Array.prototype.every` at call time. This one is built entirely
 * from primordials captured at module load (`objectKeys`, `ownDescriptors`, `ownSymbols`,
 * `objectPrototypeOf`, `arrayIsArray`, `own`) and walks the keys with an index loop, per this
 * module's rule about not depending on mutable prototype methods while canonicalizing an untrusted
 * procedure. Repointing it would therefore be a *weakening*, which IMP56 forbids — and it returns
 * the narrowed record or `null` rather than a boolean, so it is not even the same shape.
 */
// eslint-disable-next-line no-restricted-syntax -- admits what isExactDataRecord admits, but is built from primordials captured at module load rather than live Object.values/every. Repointing it would be a weakening. See the comment above.
export function ownRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || arrayIsArray(value)) return null;
  const prototype = objectPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null || ownSymbols(value).length !== 0) return null;
  const descriptors = ownDescriptors(value);
  const keys = objectKeys(descriptors);
  for (let index = 0; index < keys.length; index += 1) {
    const descriptor = descriptors[keys[index]!];
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
  }
  return value as Record<string, unknown>;
}

/**
 * Agent Run historically canonicalized repeated references as repeated JSON
 * values. Keep that wire behavior at this compatibility boundary while the
 * shared core deliberately rejects aliases for untrusted parser inputs.
 */
function dealiasedProtocolJson(value: unknown): unknown {
  const ancestors = new Set<object>();
  let nodes = 0;
  let stringCodeUnits = 0;
  let outputBytes = 0;
  const addOutput = (text: string): void => {
    outputBytes += encoder.encode(text).byteLength;
    if (outputBytes > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxUtf8Bytes) throw new TypeError('Protocol value exceeds output budget.');
  };
  const addString = (text: string): void => {
    stringCodeUnits += text.length;
    if (stringCodeUnits > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxStringCodeUnits) throw new TypeError('Protocol value exceeds string budget.');
  };
  const visit = (current: unknown, depth: number): unknown => {
    if (++nodes > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxNodes || depth > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxDepth) throw new TypeError('Protocol value exceeds structural budget.');
    if (current === null || typeof current === 'boolean') { addOutput(JSON.stringify(current)); return current; }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError('Protocol value is not JSON data.');
      addOutput(JSON.stringify(current));
      return current;
    }
    if (typeof current === 'string') { addString(current); addOutput(JSON.stringify(current)); return current; }
    if (typeof current !== 'object') throw new TypeError('Protocol value is not JSON data.');
    if (ancestors.has(current)) throw new TypeError('Protocol value contains a cycle.');
    ancestors.add(current);
    try {
      if (arrayIsArray(current)) {
      const prototype = objectPrototypeOf(current);
      if ((prototype !== Array.prototype && prototype !== null) || ownSymbols(current).length !== 0) throw new TypeError('Protocol array is not native data.');
      const length = ownDescriptor(current, 'length');
      if (!length || !own.call(length, 'value') || !Number.isSafeInteger(length.value) || length.value < 0 || objectKeys(current).length !== length.value) throw new TypeError('Protocol array is not dense data.');
      if (length.value > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxNodes - nodes) throw new TypeError('Protocol value exceeds structural budget.');
      const output: unknown[] = [];
      addOutput('[');
      for (let index = 0; index < length.value; index += 1) {
        const descriptor = ownDescriptor(current, String(index));
        if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) throw new TypeError('Protocol array is not dense data.');
        if (index) addOutput(',');
        appendArrayItem(output, visit(descriptor.value, depth + 1));
      }
      addOutput(']');
      return output;
    }
    const record = ownRecord(current); if (!record) throw new TypeError('Protocol value is not a plain data object.');
    const output: Record<string, unknown> = Object.create(null);
    const keys = objectKeys(record);
    if (keys.length > AUTOMATION_CORE_BUDGETS.agentRunProtocol.maxNodes - nodes) throw new TypeError('Protocol value exceeds structural budget.');
    addOutput('{');
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      const descriptor = ownDescriptor(record, key);
      if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) throw new TypeError('Protocol value is not plain data.');
      addString(key);
      if (index) addOutput(',');
      addOutput(JSON.stringify(key)); addOutput(':');
      defineOwn(output, key, { configurable: true, enumerable: true, value: visit(descriptor.value, depth + 1), writable: true });
    }
    addOutput('}');
    return output;
    } finally { ancestors.delete(current); }
  };
  return visit(value, 0);
}
/** Compatibility export for the Agent Run wire digest contract. */
export function canonicalStableJson(value: unknown): string { return canonicalCore(dealiasedProtocolJson(value), AUTOMATION_CORE_BUDGETS.agentRunProtocol); }
