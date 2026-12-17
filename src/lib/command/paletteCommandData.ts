import type { PaletteCommand } from './commandPaletteCore';

/**
 * True when two values hold the same data, comparing arrays and plain objects
 * by content and skipping function-valued fields (both sides must hold a
 * function there). Anything nested deeper than `depth` compares by identity.
 */
function sameDataIgnoringFunctions(left: unknown, right: unknown, depth: number): boolean {
  if (left === right) return true;
  if (typeof left === 'function' && typeof right === 'function') return true;
  if (depth <= 0 || typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left)) {
    const other = right as unknown[];
    return left.length === other.length && left.every((value, index) => sameDataIgnoringFunctions(value, other[index], depth - 1));
  }
  if (Object.getPrototypeOf(left) !== Object.prototype || Object.getPrototypeOf(right) !== Object.prototype) return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  if (leftKeys.length !== Object.keys(rightRecord).length) return false;
  return leftKeys.every((key) => Object.prototype.hasOwnProperty.call(rightRecord, key)
    && sameDataIgnoringFunctions(leftRecord[key], rightRecord[key], depth - 1));
}

/**
 * Whether two registered command lists describe the same commands: same order,
 * ids, titles, availability, keywords and automation metadata. `run` closures
 * are not compared: the menu bar rebuilds them on every editor change, so a
 * reader that keeps the earlier list must run commands through the registry's
 * live `getCommands()`, never through a closure it kept.
 */
export function samePaletteCommandData(left: readonly PaletteCommand[], right: readonly PaletteCommand[]): boolean {
  return left === right || sameDataIgnoringFunctions(left, right, 5);
}
