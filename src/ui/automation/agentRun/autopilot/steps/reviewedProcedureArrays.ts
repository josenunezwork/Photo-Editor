/**
 * Array helpers for rendering an immutable, untrusted procedure IR on a consent
 * surface: the operator reads that text to decide whether to approve mutations,
 * so what is rendered must be what is being approved. The rule is: *do not build
 * an array from untrusted procedure IR with `Array.prototype` attached, and do
 * not render one through an `Array.prototype` instance method.* It is a rule
 * about array construction and rendering, not about a file.
 *
 * *Method replacement* is the vector that distinguishes these helpers from the
 * built-ins, and the reason both hand-roll their loops: a replaced
 * `Array.prototype.map` or `.join` returns whatever the attacker wants, and the
 * operator approves text they never saw.
 *
 * *Index setters* run the other way, so a reader who assumes `.map()` was the
 * unsafe form has it backwards. `output[index] = …` goes through `[[Set]]`,
 * which consults the prototype chain, so the manual loop is what *introduces*
 * exposure to a numeric setter on `Object.prototype`, and the null-prototype
 * window is what closes it again; `Array.prototype.map` writes through
 * `CreateDataPropertyOrThrow` (`[[DefineOwnProperty]]`) and never consults one.
 * Both facts are pinned as CONTROL tests in `reviewedProcedureArrays.test.ts`.
 *
 * A second wall — thirteen parser sites in `src/lib/automation` already reject
 * `__proto__` / `constructor` / `prototype` keys — in its own module because
 * `ReviewedProcedureWorkspace.tsx` (V2) already imports V3, so exporting these
 * from V2 would close an import cycle.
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
