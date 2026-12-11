import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Count every full-tree walk and every parse the collectors make. `typescript`'s
// exports are non-configurable getters, so the collector is handed a copy whose
// `forEachChild` and `createSourceFile` are counting wrappers around the real ones.
// A walk is a `forEachChild` call on a SourceFile: every rule, and the class-constant
// collection, starts its pass over a file that way.
const seen = vi.hoisted(() => ({
  walks: [] as Array<{ file: string; text: string }>,
  parses: [] as Array<{ file: string; text: string }>,
}));
vi.mock('typescript', async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof import('typescript') }>();
  const real = actual.default;
  const wrapped = { ...real };
  wrapped.forEachChild = ((node: import('typescript').Node, ...rest: unknown[]) => {
    if (node.kind === real.SyntaxKind.SourceFile) {
      const sourceFile = node as import('typescript').SourceFile;
      seen.walks.push({ file: sourceFile.fileName, text: sourceFile.text });
    }
    return (real.forEachChild as (...args: unknown[]) => unknown)(node, ...rest);
  }) as unknown as typeof real.forEachChild;
  wrapped.createSourceFile = ((...args: Parameters<typeof real.createSourceFile>) => {
    seen.parses.push({ file: args[0], text: args[1] });
    return real.createSourceFile(...args);
  }) as typeof real.createSourceFile;
  return { ...actual, default: wrapped };
});

import * as checker from './check-ui-contract';

const {
  barePluralMayMatch,
  buildRules,
  collectUiContractViolations,
  collectUiContractViolationsAsync,
  readSourceFiles,
  readTailwindConfigSource,
} = checker;

const CONFIG_SOURCE = readTailwindConfigSource();
const ROOT = join(import.meta.dirname, '..');

/**
 * Synthetic sources that every AST rule visits: a `.tsx` copy module with a block
 * comment (so its comment-blanked and raw texts are two trees), one without (one
 * tree carries all seven rules), a `.ts` plural site, a `.ts` copy module, and a
 * `.ts` the plural pre-filter skips (no tree at all).
 */
const TSX_BODY = (name: string): string => [
  "const LABEL = 'bg-accent text-white';",
  `export function ${name}(props: { n: number; reason: string; off: boolean }) {`,
  '  return (',
  '    <div className="bg-panel-raised" aria-label="Panel">',
  '      <button className={LABEL}>{props.n} selected layers</button>',
  '      <span className="bg-bg-panel">{props.n} nested layers</span>',
  '      <Tooltip content={props.reason}><IconButton disabled={props.off} /></Tooltip>',
  "      <p>{'The image worker returned 409.'}</p>",
  '    </div>',
  '  );',
  '}',
].join('\n');

const FIXTURE: ReadonlyArray<{ file: string; source: string }> = [
  { file: 'src/ui/fixture/CommentedCopy.tsx', source: '/* A block comment makes a second text. */\n' + TSX_BODY('Commented') },
  { file: 'src/ui/fixture/PlainCopy.tsx', source: TSX_BODY('Plain') },
  { file: 'src/lib/fixture/plural.ts', source: 'export const label = (n: number): string => `${n} nested layers`;\n' },
  { file: 'src/lib/fixture/fixtureCopy.ts', source: "export const failed = 'The image worker returned 409.';\n" },
  { file: 'src/lib/fixture/quiet.ts', source: 'export const add = (a: number, b: number): number => a + b;\n' },
];

function walksPerTree(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { file, text } of seen.walks) {
    const key = `${file}\u0000${text}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function expectOneWalkPerParsedTree(): void {
  const parsed = new Set(seen.parses.map(({ file, text }) => `${file}\u0000${text}`));
  const walks = walksPerTree();
  expect(walks.size).toBeGreaterThan(0);
  const repeated = [...walks].filter(([, count]) => count !== 1).map(([key, count]) => `${key.split('\u0000')[0]} x${count.toString()}`);
  expect(repeated).toEqual([]);
  expect([...walks.keys()].sort()).toEqual([...parsed].sort());
}

describe('one walk per (file, text, script kind) per collect run', () => {
  beforeEach(() => {
    seen.walks.length = 0;
    seen.parses.length = 0;
  });

  it('walks each fixture tree once in the sync collector, and every rule reports from that walk', () => {
    const result = collectUiContractViolations(buildRules(CONFIG_SOURCE), FIXTURE, CONFIG_SOURCE);
    // Rules 7, 10, 11, 12, 16 and 17 each report from the fixture (rule 13's table admits every
    // token on the raised surface, so it visits and reports nothing).
    expect(new Set(result.map(({ rule }) => rule.slice(0, 30))).size).toBeGreaterThanOrEqual(6);
    expectOneWalkPerParsedTree();
    // Two trees for the commented .tsx, one for the plain .tsx, one each for the two read .ts files.
    expect(walksPerTree().size).toBe(5);
    expect(seen.parses.some(({ file }) => file.endsWith('quiet.ts'))).toBe(false);
  });

  it('walks each fixture tree once in the async collector', async () => {
    await collectUiContractViolationsAsync(buildRules(CONFIG_SOURCE), FIXTURE, CONFIG_SOURCE);
    expectOneWalkPerParsedTree();
    expect(walksPerTree().size).toBe(5);
  });
});

describe('class constants the walk has not reached yet', () => {
  it('answers exactly as the eager expander when a className declares its own constant', () => {
    // `INNER` is declared inside the className itself, after the element the
    // walk is at, so the walk-fed expander must fall back to a full collection.
    const source = [
      "const OUTER = 'bg-accent';",
      'export const A = () => (',
      '  <div className={OUTER}>',
      "    <button className={((): string => { const INNER = 'bg-accent text-white bg-bg-panel'; return INNER; })()}>Go</button>",
      '  </div>',
      ');',
    ].join('\n');
    const files = [{ file: 'src/ui/fixture/Inner.tsx', source }];
    seen.walks.length = 0;
    const rules = collectUiContractViolations([], files, CONFIG_SOURCE);
    // The fused walk plus the one full collection the fallback makes.
    expect(seen.walks).toHaveLength(2);
    const reference = [
      ...checker.semanticActionFillViolations(files),
      ...checker.deadColorUtilityViolations(files, CONFIG_SOURCE),
    ];
    expect(reference.length).toBeGreaterThanOrEqual(2);
    expect(rules).toEqual(reference);
  });
});

describe('the bare-plural pre-filter', () => {
  it('keeps every source where the rule fires, escapes included', () => {
    // Each of these is a site, so the pre-filter must keep it for the rule to report it.
    const firing = [
      'const a = `${n} nested layers`;',
      "const a = count.toString() + ' new files';",
      'const a = "${n}" + count.toString() + " new files";',
      'const A = () => <p>{n} selected\n  items</p>;',
      'const a = `${n}\\tnested\\nlayers`;',
      "const a = `${n} don\\'t layers`;",
      'const a = `${n} nested layer\\u0073`;',
      'const a = `${n} nested lay\\x65rs`;',
      'const a = `${n} nested lay\\\ners`;',
      'const a = `${n} NESTED LAYERS`;',
    ];
    for (const source of firing) {
      const file = source.includes('<') ? 'src/a.tsx' : 'src/a.ts';
      expect(barePluralMayMatch(source), source).toBe(true);
      expect(checker.barePluralAfterAdjectiveViolations([{ file, source }]).length, source).toBeGreaterThan(0);
    }
    // An entity could spell a letter, so it keeps the file whether or not it fires.
    expect(barePluralMayMatch('const A = () => <p>{n} nested layer&#115;</p>;')).toBe(true);
    expect(barePluralMayMatch('export const add = (a: number, b: number): number => a + b;')).toBe(false);
    // The zero-word case is the line arm's, not this rule's.
    expect(barePluralMayMatch('const a = `${n} layers`;')).toBe(false);
  });
});

describe("the shipping tree against main's checker", () => {
  let main = null as typeof checker | null;
  let copy = '';

  beforeAll(async () => {
    const source = execFileSync('git', ['show', 'HEAD:scripts/check-ui-contract.ts'], { cwd: ROOT, encoding: 'utf8' });
    // `.tmp/` sits one level under the root, like `scripts/`, so the copy resolves the same root.
    mkdirSync(join(ROOT, '.tmp'), { recursive: true });
    copy = join(ROOT, '.tmp', `check-ui-contract.main-${process.pid.toString()}.ts`);
    writeFileSync(copy, source);
    main = await import(/* @vite-ignore */ copy) as typeof checker;
  }, 60_000);

  afterAll(() => { if (copy) rmSync(copy, { force: true }); });

  it('reports exactly what main reports, from both collectors', async () => {
    const rules = buildRules(CONFIG_SOURCE);
    const files = readSourceFiles();
    const expected = await main!.collectUiContractViolationsAsync(rules, files, CONFIG_SOURCE);
    seen.walks.length = 0;
    seen.parses.length = 0;
    expect(await collectUiContractViolationsAsync(rules, files, CONFIG_SOURCE)).toEqual(expected);
    expectOneWalkPerParsedTree();
    expect(collectUiContractViolations(rules, files, CONFIG_SOURCE)).toEqual(expected);
  }, 300_000);

  it('skips only files on which main finds no bare-plural site', () => {
    const skipped = readSourceFiles().filter(({ file, source }) => /\.tsx?$/.test(file) && !barePluralMayMatch(source));
    expect(skipped.length).toBeGreaterThan(100);
    expect(main!.barePluralAfterAdjectiveViolations(skipped)).toEqual([]);
  }, 120_000);
});
