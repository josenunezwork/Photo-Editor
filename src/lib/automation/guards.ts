import { isRecord } from '@/lib/guards';

/**
 * Hostile-input record guards for the automation subsystem.
 *
 * Before IMP56 these predicates existed as 23 private copies across `src/lib/automation`,
 * `src/ui/automation` and `src/model`, and they had drifted into **six different semantics** under
 * only two names. The drift had already produced a real hardening gap:
 * `provider/structuredOutcome.ts` declared a function called `isPlainRecord` whose body performed
 * no prototype check at all, so a reader trusting the name got a guard that admitted
 * `Object.create({ polluted: 1 })`. That is the predicted failure mode — a hardening fix applied in
 * twelve files and missed in the thirteenth — arriving on schedule.
 *
 * **Neither tier rejects a null prototype, and that is a measured decision rather than a taste.**
 * `Object.create(null)` appears 214 times in `src` as this codebase's standing idiom for an opaque,
 * prototype-free DTO, and `src/test/agentWireFixture.ts` deliberately hands null-prototype objects
 * to wire parsers. A guard that rejected them would be rejecting values the app constructs on
 * purpose, which is a behaviour change dressed up as a hardening.
 *
 * Six sites in `src/lib/automation/project/` are stricter still — they require `Object.prototype`
 * exactly. They keep their local guards on purpose: repointing them here would *weaken* them, and a
 * guard may never be weakened in order to share a name.
 *
 * These live here rather than in `@/lib/guards` because that module resolves into the **entry
 * chunk**, and at IMP56 the boot budget had 0.78 kB free. Everything that needs these tiers is
 * automation, which ships lazily.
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
