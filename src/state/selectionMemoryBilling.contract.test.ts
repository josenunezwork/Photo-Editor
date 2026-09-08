import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Fail-closed guard for the selection-mask memory accounting.
 *
 * The accounting lives at the store's two history push points rather than at
 * the fourteen `executeCommand` call sites, precisely so a new selection op
 * cannot forget to opt in. That only holds while those two remain the *only*
 * push points: a third one, or one that stops billing, would silently restore
 * the bug this replaced — a full-resolution `Float32Array` (96 MB on a
 * 6000 x 4000 document) that the 512 MB budget counted as zero.
 *
 * A type cannot express "and bill before pushing", so this is a source scan.
 */
const STORE_PATH = resolve(process.cwd(), 'src/state/editorStore.ts');
const BILLING_PATH = resolve(process.cwd(), 'src/state/selectionMemoryBilling.ts');
const store = readFileSync(STORE_PATH, 'utf8');
const billing = readFileSync(BILLING_PATH, 'utf8');

/** Call sites, excluding the import statement and the declaration itself. */
function callSites(source: string, name: string): number {
  return source
    .split('\n')
    .filter((line) => line.includes(name + '('))
    .filter((line) => !line.trimStart().startsWith('import') && !line.includes('function ' + name))
    .length;
}

describe('every history push bills the selection mask it retains', () => {
  it('has exactly two push points, each billed', () => {
    expect(callSites(store, 'planPushCommand')).toBe(2);
    expect(callSites(store, 'billRetainedSelectionMask')).toBe(2);
  });

  it('bills before it pushes, in both push points', () => {
    // Order matters: `planPushCommand` reads `memoryBytes` to plan the trim, so
    // billing afterwards would let an over-budget push through untrimmed.
    const bill = [...store.matchAll(/(?<!function )billRetainedSelectionMask\(/g)].map((match) => match.index ?? -1);
    const push = [...store.matchAll(/[^.\w]planPushCommand\(/g)].map((match) => match.index ?? -1);

    expect(bill).toHaveLength(2);
    expect(push).toHaveLength(2);
    expect(bill[0]).toBeLessThan(push[0] ?? -1);
    expect(bill[1]).toBeLessThan(push[1] ?? -1);
  });

  it('bills through the shared rule rather than an inline byte count', () => {
    // An inline `width * height * 4` would drift from `Selection.data` the
    // moment the mask's storage changes.
    expect(billing).toContain('documentPairSelectionBuffers(before, after)');
    expect(store + '\n' + billing).not.toMatch(/selection\.(data\.)?(width|length)\s*\*\s*\d/);
  });
});
