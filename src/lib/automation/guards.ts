import { isRecord } from '@/lib/guards';

/**
 * Hostile-input record guards for the automation subsystem: `isPlainRecord` for
 * anything parsed off a wire, `isExactDataRecord` where it will then be
 * enumerated, digested or re-serialised.
 *
 * Neither tier rejects a null prototype. `Object.create(null)` is this
 * codebase's standing idiom for an opaque, prototype-free DTO and
 * `src/test/agentWireFixture.ts` hands null-prototype objects to wire parsers
 * deliberately, so a tier that rejected them would refuse values the app
 * constructs on purpose — a behaviour change dressed up as a hardening. Six
 * sites under `project/` are stricter still, requiring `Object.prototype`
 * exactly; repointing them here would weaken them, and a guard may never be
 * weakened in order to share a name.
 *
 * Here rather than `@/lib/guards` because that module resolves into the entry
 * chunk and everything that needs these tiers ships lazily. See
 * `docs/ARCHITECTURE.md` § "Record guards: two shared tiers, and the copies
 * that must stay copies".
 */

/**
 * A record whose prototype chain cannot smuggle inherited keys: a plain object literal or a
 * null-prototype bag. Use for anything parsed off a wire before its fields are read.
 *
 * Does not constrain *how* the own properties are defined — an accessor or a non-enumerable
 * property still passes. When the object is about to be enumerated, digested or re-serialised,
 * use {@link isExactDataRecord} instead.
 */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/**
 * {@link isPlainRecord}, and additionally free of own symbol keys and of accessor or
 * non-enumerable properties — so reading a field cannot run attacker-supplied code, and
 * `Object.keys` cannot be made to hide one.
 *
 * Known and accepted limit: a `Proxy` wrapping a plain object passes, because it answers the
 * prototype and descriptor queries however its handler chooses. No predicate can see through a
 * Proxy; the defence against one is not accepting foreign objects at this boundary at all.
 */
export function isExactDataRecord(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false;
  if (Object.getOwnPropertySymbols(value).length !== 0) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value))
    .every((descriptor) => 'value' in descriptor && descriptor.enumerable);
}
