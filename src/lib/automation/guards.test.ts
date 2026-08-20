import { describe, expect, it } from 'vitest';

import { isRecord } from '@/lib/guards';
import { isExactDataRecord, isPlainRecord } from './guards';

/**
 * One adversarial corpus, three tiers, and an explicit expectation for every cell.
 *
 * The table is written as data rather than as prose assertions so that a tier which silently
 * becomes more permissive fails on the exact row that changed. Each tier must be a strict subset of
 * the one above it, which is asserted separately below — that ordering is the whole reason there
 * are three names instead of one.
 */
const symbolKeyed: Record<string, unknown> = {};
Object.defineProperty(symbolKeyed, Symbol('own'), { value: 1, enumerable: true });

const CORPUS: ReadonlyArray<{
  readonly name: string;
  readonly value: unknown;
  readonly record: boolean;
  readonly plain: boolean;
  readonly exact: boolean;
}> = [
  { name: 'null', value: null, record: false, plain: false, exact: false },
  { name: 'undefined', value: undefined, record: false, plain: false, exact: false },
  { name: 'number', value: 0, record: false, plain: false, exact: false },
  { name: 'string', value: '', record: false, plain: false, exact: false },
  { name: 'array', value: [], record: false, plain: false, exact: false },
  { name: 'Date', value: new Date(0), record: true, plain: false, exact: false },
  { name: 'object literal', value: { a: 1 }, record: true, plain: true, exact: true },
  { name: 'null-prototype bag', value: Object.create(null) as unknown, record: true, plain: true, exact: true },
  { name: 'JSON.parse output', value: JSON.parse('{"a":1}') as unknown, record: true, plain: true, exact: true },
  // An own `__proto__` DATA property, which `JSON.parse` produces and assignment does not. It is
  // inert until something copies it onto a real prototype, so admitting it is correct.
  { name: 'own __proto__ payload', value: JSON.parse('{"__proto__":{"polluted":1}}') as unknown, record: true, plain: true, exact: true },
  { name: 'inherited prototype', value: Object.create({ inherited: 1 }) as unknown, record: true, plain: false, exact: false },
  { name: 'class instance', value: new (class { public x = 1 })(), record: true, plain: false, exact: false },
  { name: 'accessor property', value: { get x() { return 1 } }, record: true, plain: true, exact: false },
  { name: 'non-enumerable property', value: Object.defineProperty({}, 'x', { value: 1, enumerable: false }), record: true, plain: true, exact: false },
  { name: 'own symbol key', value: symbolKeyed, record: true, plain: true, exact: false },
  // Documented limit, pinned so a future change to it is a deliberate one rather than a surprise.
  { name: 'Proxy of a plain object', value: new Proxy({ a: 1 }, {}), record: true, plain: true, exact: true },
];

describe('automation record guards', () => {
  it.each(CORPUS)('classifies $name', ({ value, record, plain, exact }) => {
    expect(isRecord(value)).toBe(record);
    expect(isPlainRecord(value)).toBe(plain);
    expect(isExactDataRecord(value)).toBe(exact);
  });

  it('keeps the tiers strictly nested, which is why there are three names', () => {
    for (const { name, value } of CORPUS) {
      if (isExactDataRecord(value)) expect(isPlainRecord(value), name).toBe(true);
      if (isPlainRecord(value)) expect(isRecord(value), name).toBe(true);
    }
  });

  it('admits a null prototype, because this codebase constructs them on purpose', () => {
    // `Object.create(null)` is the house idiom for an opaque DTO (214 uses in src) and
    // `src/test/agentWireFixture.ts` feeds null-prototype objects to wire parsers deliberately.
    // A stricter tier here would reject values the app builds itself.
    expect(isPlainRecord(Object.create(null))).toBe(true);
    expect(isExactDataRecord(Object.create(null))).toBe(true);
  });

  it('rejects an inherited key rather than reading through to the prototype', () => {
    const hostile = Object.create({ role: 'admin' }) as Record<string, unknown>;
    expect((hostile as { role?: unknown }).role).toBe('admin'); // readable, which is the danger
    expect(isPlainRecord(hostile)).toBe(false);
  });

  it('rejects an accessor, so reading a field cannot run foreign code', () => {
    let ran = false;
    const trap = { get token() { ran = true; return 'x' } };
    expect(isExactDataRecord(trap)).toBe(false);
    expect(ran).toBe(false); // the guard rejected it without invoking the getter
  });
});
