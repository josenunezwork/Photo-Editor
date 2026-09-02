/**
 * Array helpers for rendering an immutable, untrusted procedure IR.
 *
 * **What they defend against, precisely.** A reviewed-procedure workspace is a *consent* surface:
 * the operator reads it to decide whether to approve mutations, so what is rendered must be what is
 * being approved. Both helpers close a path by which a polluted prototype could influence that text.
 *
 * **There are two distinct vectors, and it is worth being exact about which does what — the
 * original comment here was not, and measuring it changed the explanation.**
 *
 * *Method replacement.* A replaced `Array.prototype.map` or `.join` returns whatever the attacker
 * wants, so `items.map(project)` and `items.join(sep)` would render text the operator never
 * approved. **This is the reason both helpers hand-roll their loops** and call no `Array.prototype`
 * method at all. It is the only vector that distinguishes them from the built-ins, and it is what
 * `reviewedProcedureArrays.test.ts` pins.
 *
 * *Index setters.* Assigning `output[index] = …` goes through `[[Set]]`, which consults the
 * prototype chain when `index` is not yet an own property — so a numeric setter on
 * `Object.prototype`, the ordinary outcome of a `__proto__` pollution bug, intercepts the write.
 * `push` has the same exposure. Counter-intuitively **`Array.prototype.map` does not**: it writes
 * through `CreateDataPropertyOrThrow` (`[[DefineOwnProperty]]`), which bypasses setters. So the
 * manual loop below is what *introduces* this exposure, and the null-prototype window is what closes
 * it again. Both facts are pinned as CONTROL tests, because a reader who assumes `.map()` was the
 * unsafe form has the story backwards.
 *
 * Net: these helpers are strictly stronger than the built-ins — immune to method replacement, and
 * no more exposed to index setters — but only the first of those is a reason to prefer them.
 *
 * **This is defence in depth, and it is not justified by a live exploit.** Thirteen parser sites in
 * `src/lib/automation` already reject `__proto__` / `constructor` / `prototype` keys outright, so
 * these helpers are a second wall behind the first. Second walls do not need a reachable attack to
 * earn their place on a consent surface — but they also should not be described as more than they
 * are, which is why this comment names the mechanism rather than asserting a general rule.
 *
 * **Scope, stated exactly (IMP56 Stage D).** The rule is: *do not build an array from untrusted
 * procedure IR with `Array.prototype` attached, and do not render one through an
 * `Array.prototype` instance method.* It is a rule about array construction and rendering, not
 * about a file. `ReviewedProcedureWorkspaceV3.tsx` performs **zero** array-constructing operations
 * over the IR — no `.map`, `.filter`, or `.flatMap` — which is why it needs only the `join` helper;
 * `ReviewedProcedureWorkspace.tsx` (V2) has four such constructions and uses both.
 *
 * These live in their own module rather than in V2 because **V2 already imports V3**, so exporting
 * them from V2 for V3 to consume would close an import cycle.
 */

/**
 * Projects an untrusted array without letting a poisoned numeric setter observe the writes.
 *
 * The result is frozen and carries an ordinary `Array.prototype`, so callers render it normally.
 */
export function mapReviewedProcedureArray<T, U>(
  items: readonly T[],
  project: (item: T, index: number) => U,
): readonly U[] {
  // Do not let a poisoned numeric Array.prototype setter intercept the first
  // projected role/candidate. Restore the ordinary prototype only after every
  // own indexed slot is established for the presentation-only consumer.
  const output: U[] = [];
  Object.setPrototypeOf(output, null);
  for (let index = 0; index < items.length; index += 1)
    output[output.length] = project(items[index]!, index);
  Object.setPrototypeOf(output, Array.prototype);
  return Object.freeze(output);
}

/** Joins without reaching through `Array.prototype.join`, which a caller may not control. */
export function joinReviewedProcedureArray(
  items: readonly string[],
  separator: string,
): string {
  let output = '';
  for (let index = 0; index < items.length; index += 1) {
    if (index) output += separator;
    output += items[index]!;
  }
  return output;
}
