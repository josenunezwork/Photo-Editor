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

/**
 * Validates RFC 8259 JSON syntax, nesting depth, and duplicate-key absence at every depth
 * (including Unicode-escaped duplicates such as `\u006eame` vs `name`) before `JSON.parse` can drop earlier keys.
 */
export function hasNoDuplicateJsonKeys(text: string, maxDepth: number): boolean {
  const len = text.length;
  let pos = 0;

  const skipWs = (): void => {
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        pos += 1;
      } else {
        break;
      }
    }
  };

  const isHex = (code: number): boolean =>
    (code >= 0x30 && code <= 0x39)
    || (code >= 0x41 && code <= 0x46)
    || (code >= 0x61 && code <= 0x66);

  const parseStringSlice = (): string | null => {
    if (pos >= len || text.charCodeAt(pos) !== 0x22) return null;
    const start = pos;
    pos += 1;
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 0x22) {
        pos += 1;
        return text.slice(start, pos);
      }
      if (ch < 0x20) return null;
      if (ch === 0x5c) {
        pos += 1;
        if (pos >= len) return null;
        const esc = text.charCodeAt(pos);
        if (
          esc === 0x22 || esc === 0x5c || esc === 0x2f
          || esc === 0x62 || esc === 0x66 || esc === 0x6e
          || esc === 0x72 || esc === 0x74
        ) {
          pos += 1;
        } else if (esc === 0x75) {
          if (pos + 4 >= len) return null;
          for (let h = 1; h <= 4; h += 1) {
            if (!isHex(text.charCodeAt(pos + h))) return null;
          }
          pos += 5;
        } else {
          return null;
        }
      } else {
        pos += 1;
      }
    }
    return null;
  };

  const parseNumber = (): boolean => {
    if (pos < len && text.charCodeAt(pos) === 0x2d) pos += 1;
    if (pos >= len) return false;
    const first = text.charCodeAt(pos);
    if (first === 0x30) {
      pos += 1;
    } else if (first >= 0x31 && first <= 0x39) {
      pos += 1;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
    } else {
      return false;
    }
    if (pos < len && text.charCodeAt(pos) === 0x2e) {
      pos += 1;
      const fracStart = pos;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
      if (pos === fracStart) return false;
    }
    if (pos < len && (text.charCodeAt(pos) === 0x65 || text.charCodeAt(pos) === 0x45)) {
      pos += 1;
      if (pos < len && (text.charCodeAt(pos) === 0x2b || text.charCodeAt(pos) === 0x2d)) {
        pos += 1;
      }
      const expStart = pos;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
      if (pos === expStart) return false;
    }
    return true;
  };

  const parseValue = (depth: number): boolean => {
    skipWs();
    if (pos >= len) return false;
    const ch = text.charCodeAt(pos);
    if (ch === 0x7b) {
      if (depth + 1 > maxDepth) return false;
      pos += 1;
      skipWs();
      if (pos < len && text.charCodeAt(pos) === 0x7d) {
        pos += 1;
        return true;
      }
      const seenKeys = new Set<string>();
      for (;;) {
        skipWs();
        const rawKey = parseStringSlice();
        if (rawKey === null) return false;
        let decodedKey: string;
        try {
          decodedKey = JSON.parse(rawKey) as string;
        } catch {
          return false;
        }
        if (seenKeys.has(decodedKey)) return false;
        seenKeys.add(decodedKey);
        skipWs();
        if (pos >= len || text.charCodeAt(pos) !== 0x3a) return false;
        pos += 1;
        if (!parseValue(depth + 1)) return false;
        skipWs();
        if (pos >= len) return false;
        const sep = text.charCodeAt(pos);
        if (sep === 0x2c) {
          pos += 1;
          continue;
        }
        if (sep === 0x7d) {
          pos += 1;
          return true;
        }
        return false;
      }
    }
    if (ch === 0x5b) {
      if (depth + 1 > maxDepth) return false;
      pos += 1;
      skipWs();
      if (pos < len && text.charCodeAt(pos) === 0x5d) {
        pos += 1;
        return true;
      }
      for (;;) {
        if (!parseValue(depth + 1)) return false;
        skipWs();
        if (pos >= len) return false;
        const sep = text.charCodeAt(pos);
        if (sep === 0x2c) {
          pos += 1;
          continue;
        }
        if (sep === 0x5d) {
          pos += 1;
          return true;
        }
        return false;
      }
    }
    if (ch === 0x22) {
      return parseStringSlice() !== null;
    }
    if (ch === 0x74) {
      if (text.startsWith('true', pos)) {
        pos += 4;
        return true;
      }
      return false;
    }
    if (ch === 0x66) {
      if (text.startsWith('false', pos)) {
        pos += 5;
        return true;
      }
      return false;
    }
    if (ch === 0x6e) {
      if (text.startsWith('null', pos)) {
        pos += 4;
        return true;
      }
      return false;
    }
    if (ch === 0x2d || (ch >= 0x30 && ch <= 0x39)) {
      return parseNumber();
    }
    return false;
  };

  if (!parseValue(0)) return false;
  skipWs();
  return pos === len;
}
