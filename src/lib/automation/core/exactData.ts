/** A descriptor-validated, own-data-property record for automation parsers. */
export type ExactDataRecord = Readonly<Record<string, unknown>>;
export interface ExactDataRecordShape {
  readonly required: readonly string[];
  readonly optional?: readonly string[];
  readonly ignoreUnknownKeys?: boolean;
}

const OWN = Object.prototype.hasOwnProperty;
const define = Object.defineProperty;

function contains(values: readonly string[], candidate: string): boolean {
  for (let index = 0; index < values.length; index += 1) if (values[index] === candidate) return true;
  return false;
}

function isDataDescriptor(descriptor: PropertyDescriptor | undefined): descriptor is PropertyDescriptor & { value: unknown } {
  return Boolean(descriptor && descriptor.enumerable && OWN.call(descriptor, 'value'));
}

/**
 * Validate own keys without invoking caller-controlled getters. Opt-in wire extensions
 * are checked as data properties and discarded before the parser sees them.
 */
export function readExactDataRecord(value: unknown, shape: ExactDataRecordShape): ExactDataRecord | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const prototype = Object.getPrototypeOf(value);
    if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const required = shape.required;
    const optional = shape.optional ?? [];
    const names = Object.getOwnPropertyNames(value);
    if (names.length < required.length || (!shape.ignoreUnknownKeys && names.length > required.length + optional.length)) return null;
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (let index = 0; index < names.length; index += 1) {
      const key = names[index]!;
      const known = contains(required, key) || contains(optional, key);
      if (!known && !shape.ignoreUnknownKeys) return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!isDataDescriptor(descriptor)) return null;
      if (!known) continue;
      define(result, key, { value: descriptor.value, enumerable: true, writable: false, configurable: false });
    }
    for (let index = 0; index < required.length; index += 1) if (!OWN.call(result, required[index]!)) return null;
    return Object.freeze(result);
  } catch { return null; }
}

/**
 * Copies an already-validated dense array into an ordinary, iterable one.
 *
 * Several automation producers deliberately hand out `Object.setPrototypeOf(_,
 * null)` arrays as a prototype-pollution defence (`studio/evidence.ts`, the
 * provider transports' `inertWire`, the V2/V3 procedure IR). On those values
 * `.map`, `.filter`, spread and `for…of` are all `undefined` — a consumer that
 * reaches for one throws `TypeError` at runtime while `tsc` sees a plain
 * `readonly T[]` and stays silent. Rendering an evidence manifest that way took
 * the whole editor to its error boundary once already.
 *
 * `Array.from` is the fix rather than a spread because it falls back to the
 * array-like (length + index) path exactly when `@@iterator` is missing, which
 * is the detached case. Use this at the consumer, never by re-attaching
 * `Array.prototype` to the producer's value.
 */
export function denseList<T>(values: readonly T[]): readonly T[] {
  return Array.from(values);
}

/** Wave-0 fail-closed placeholder for bounded, dense array validation. */
export function readDenseDataArray(value: unknown, maxLength: number): readonly unknown[] | null {
  try {
    if (!Number.isSafeInteger(maxLength) || maxLength < 0 || !Array.isArray(value) || (Object.getPrototypeOf(value) !== Array.prototype && Object.getPrototypeOf(value) !== null) || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const length = Object.getOwnPropertyDescriptor(value, 'length');
    if (!length || length.enumerable || !OWN.call(length, 'value') || !Number.isSafeInteger(length.value) || length.value < 0 || length.value > maxLength) return null;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== length.value + 1 || !OWN.call(value, 'length')) return null;
    const result: unknown[] = [];
    for (let index = 0; index < length.value; index += 1) {
      const key = String(index);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!isDataDescriptor(descriptor)) return null;
      define(result, key, { value: descriptor.value, enumerable: true, writable: false, configurable: false });
    }
    return Object.freeze(result);
  } catch { return null; }
}
