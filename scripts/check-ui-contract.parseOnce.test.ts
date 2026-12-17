import { beforeEach, describe, expect, it, vi } from 'vitest';

// Count every parse the production collector makes. `typescript`'s exports are
// non-configurable getters, so a spy cannot be installed on the real module;
// this hands the collector a copy whose `createSourceFile` is a counting wrapper
// around the real one.
const parses = vi.hoisted(() => [] as Array<{ file: string; text: string; kind: number | undefined }>);
vi.mock('typescript', async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof import('typescript') }>();
  const real = actual.default;
  const wrapped = { ...real };
  wrapped.createSourceFile = ((...args: Parameters<typeof real.createSourceFile>) => {
    const [file, text, , , kind] = args;
    parses.push({ file, text, kind });
    return real.createSourceFile(...args);
  }) as typeof real.createSourceFile;
  return { ...actual, default: wrapped };
});

import {
  barePluralAfterAdjectiveViolations,
  buildRules,
  collectUiContractViolations,
  collectUiContractViolationsAsync,
  collectViolations,
  deadColorUtilityViolations,
  elevatedProseViolations,
  prohibitedNamingHostViolations,
  readSourceFiles,
  readTailwindConfigSource,
  semanticActionFillViolations,
  tooltipOverDisabledViolations,
  type Rule,
  type Violation,
} from './check-ui-contract';

const CONFIG_SOURCE = readTailwindConfigSource();
/** The copy rule's own file filter (not exported), so the reference runs it on its population only. */
const COPY_MODULE = /(?:^|\/)(?:copy|[^/]*Copy)\.tsx?$/i;

/**
 * Three `.tsx` copy modules: every TSX rule scans them, the plural and copy
 * rules read their raw text, and each carries a block comment so the
 * comment-blanked text the TSX rules parse differs from the raw text.
 */
const FIXTURE: ReadonlyArray<{ file: string; source: string }> = ['A', 'B', 'C'].map((name) => ({
  file: `src/ui/fixture/${name}Copy.tsx`,
  source: [
    '/* A block comment, so the scannable text is a different text. */',
    "export const failed = 'The image worker returned 409.';",
    `export function ${name}(props: { n: number }) {`,
    '  return (',
    '    <div className="bg-panel-raised">',
    '      <button className="bg-accent text-white">{props.n} selected layers</button>',
    '      <span>{props.n} nested layers</span>',
    '    </div>',
    '  );',
    '}',
  ].join('\n'),
}));

/**
 * The collector's result assembled from the rule functions called one by one,
 * each parsing for itself: main's code path, before the shared parse existed.
 * Internal copy terms have no export, so that rule is read from the collector
 * run with no line rules and the other AST rules' sites removed.
 */
async function reference(
  rules: readonly Rule[],
  files: ReadonlyArray<{ file: string; source: string }>,
): Promise<Violation[]> {
  // Yield between rules so the shipping-tree case never blocks its worker for a whole pass.
  const exported: Violation[][] = [];
  for (const runRule of [
    () => semanticActionFillViolations(files),
    () => deadColorUtilityViolations(files, CONFIG_SOURCE),
    () => prohibitedNamingHostViolations(files),
    () => tooltipOverDisabledViolations(files),
    () => elevatedProseViolations(files),
    () => barePluralAfterAdjectiveViolations(files),
  ]) {
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    exported.push(runRule());
  }
  const copyRule = 'copy modules must use plain language for internal implementation terms and HTTP errors';
  const copyTerms = files.filter(({ file }) => COPY_MODULE.test(file))
    .flatMap((entry) => collectUiContractViolations([], [entry], CONFIG_SOURCE))
    .filter((violation) => violation.rule === copyRule);
  const combined = [...collectViolations(rules, files), ...exported.flat(), ...copyTerms];
  const seen = new Set<string>();
  return combined.filter((violation) => {
    const key = `${violation.file}:${violation.line}:${violation.rule}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function repeatedParses(): string[] {
  const counts = new Map<string, number>();
  for (const { file, text, kind } of parses) {
    // An omitted kind is the one TypeScript derives from the extension.
    const resolved = kind ?? (file.endsWith('.tsx') ? 4 : 3);
    const key = `${file}\u0000${resolved.toString()}\u0000${text}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count > 1).map(([key, count]) => `${key.split('\u0000')[0]} x${count.toString()}`);
}

describe('one parse per (file, text, script kind) per collect run', () => {
  beforeEach(() => { parses.length = 0; });

  it('parses each fixture file once per distinct text in the sync collector', () => {
    const result = collectUiContractViolations(buildRules(CONFIG_SOURCE), FIXTURE, CONFIG_SOURCE);
    expect(result.length).toBeGreaterThan(0);
    expect(parses.length).toBeGreaterThan(0);
    expect(repeatedParses()).toEqual([]);
    // Raw TSX and comment-blanked TSX: exactly two trees per file.
    expect(parses).toHaveLength(FIXTURE.length * 2);
  });

  it('parses each fixture file once per distinct text in the async collector', async () => {
    await collectUiContractViolationsAsync(buildRules(CONFIG_SOURCE), FIXTURE, CONFIG_SOURCE);
    expect(repeatedParses()).toEqual([]);
    expect(parses).toHaveLength(FIXTURE.length * 2);
  });

  it('does not keep trees between runs: a second run parses again', () => {
    collectUiContractViolations([], FIXTURE, CONFIG_SOURCE);
    const first = parses.length;
    collectUiContractViolations([], FIXTURE, CONFIG_SOURCE);
    expect(parses.length).toBe(first * 2);
  });

  it('reports exactly what the rules report one by one, from both collectors', async () => {
    const rules = buildRules(CONFIG_SOURCE);
    const expected = await reference(rules, FIXTURE);
    expect(new Set(expected.map(({ rule }) => rule)).size).toBeGreaterThanOrEqual(3);
    expect(collectUiContractViolations(rules, FIXTURE, CONFIG_SOURCE)).toEqual(expected);
    expect(await collectUiContractViolationsAsync(rules, FIXTURE, CONFIG_SOURCE)).toEqual(expected);
  });
});

describe('the shipping tree, both collectors', () => {
  // Main's output on this tree, recorded when the shared parse landed, is the
  // empty list; the reference recomputes it from the rules one by one.
  it('matches the rules run one by one', async () => {
    const rules = buildRules(CONFIG_SOURCE);
    const files = readSourceFiles();
    const sync = collectUiContractViolations(rules, files, CONFIG_SOURCE);
    expect(await collectUiContractViolationsAsync(rules, files, CONFIG_SOURCE)).toEqual(sync);
    expect(sync).toEqual(await reference(rules, files));
  }, 300_000);
});
