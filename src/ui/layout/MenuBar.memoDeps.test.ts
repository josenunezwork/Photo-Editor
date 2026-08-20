import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * MenuBar's menu tree and command palette are memoized. Nothing else in the
 * suite can catch a *missing* dependency: `editorCommandCatalogPin` asserts the
 * command surface's shape, not its freshness, so a forgotten dep produces a
 * stale menu — a disabled item that should be enabled, a wrong label — with
 * every test still green.
 *
 * This test closes that gap at the source level. It re-derives, from the file
 * itself, every component-scope binding the memo body can capture, and requires
 * each one to appear in the dependency array.
 */

const SOURCE = readFileSync(fileURLToPath(new URL('./MenuBar.tsx', import.meta.url)), 'utf8');
const LINES = SOURCE.split(/\r?\n/);

const COMPONENT_START = LINES.findIndex((line) => line.startsWith('export function MenuBar()')) + 1;

/** Strips comments and string literals so only real identifier references remain. */
function stripLiterals(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``')
    // `...spread` is not property access; blank it so the name after it counts.
    .replace(/\.\.\./g, ' ');
}

/** Component-scope bindings are declared at exactly two-space indentation. */
function componentBindingsBefore(line: number): Map<string, number> {
  const bindings = new Map<string, number>();

  for (let index = COMPONENT_START; index < line - 1; index += 1) {
    const text = LINES[index];
    const destructured = /^ {2}const \[\s*([A-Za-z0-9_$]+)\s*,\s*([A-Za-z0-9_$]+)\s*\]\s*=/.exec(text);

    if (destructured) {
      bindings.set(destructured[1], index + 1);
      bindings.set(destructured[2], index + 1);
      continue;
    }

    const simple = /^ {2}(?:const|let) ([A-Za-z0-9_$]+)\s*[:=]/.exec(text);

    if (simple) {
      bindings.set(simple[1], index + 1);
    }
  }

  return bindings;
}

function identifiersIn(text: string): Set<string> {
  const found = new Set<string>();
  const pattern = /(\.)?\b([A-Za-z_$][A-Za-z0-9_$]*)\b/g;
  let match = pattern.exec(text);

  while (match) {
    if (!match[1]) {
      found.add(match[2]);
    }

    match = pattern.exec(text);
  }

  return found;
}

interface MemoBlock {
  bodyStart: number;
  bodyEnd: number;
  deps: Set<string>;
  /** Names the body declares itself, which are not dependencies. */
  local: Set<string>;
}

function readMemo(declaration: string): MemoBlock {
  const start = LINES.findIndex((line) => line === declaration);
  expect(start, 'memo declaration not found: ' + declaration).toBeGreaterThan(-1);

  let depsStart = -1;

  for (let index = start + 1; index < LINES.length; index += 1) {
    if (LINES[index] === '  }, [') {
      depsStart = index;
      break;
    }
  }

  expect(depsStart, 'dependency array not found for: ' + declaration).toBeGreaterThan(-1);

  let depsEnd = -1;

  for (let index = depsStart + 1; index < LINES.length; index += 1) {
    if (LINES[index] === '  ]);') {
      depsEnd = index;
      break;
    }
  }

  expect(depsEnd, 'dependency array is unterminated for: ' + declaration).toBeGreaterThan(-1);

  const deps = new Set(
    LINES.slice(depsStart + 1, depsEnd)
      .join(' ')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  );

  const local = new Set<string>();

  for (let index = start + 1; index < depsStart; index += 1) {
    const declared = /^ {4}(?:const|let) ([A-Za-z0-9_$]+)\s*[:=]/.exec(LINES[index]);

    if (declared) {
      local.add(declared[1]);
    }
  }

  return { bodyStart: start + 2, bodyEnd: depsStart, deps, local };
}

function missingDependencies(declaration: string): string[] {
  const memo = readMemo(declaration);
  const bindings = componentBindingsBefore(memo.bodyStart);
  const referenced = identifiersIn(stripLiterals(LINES.slice(memo.bodyStart - 1, memo.bodyEnd).join('\n')));

  return [...referenced]
    .filter((name) => bindings.has(name) && !memo.local.has(name) && !memo.deps.has(name))
    .sort();
}

describe('MenuBar memoization dependency audit', () => {
  it('lists every component-scope binding the menu tree captures', () => {
    // A name here means the memoized menu tree reads it but will not rebuild
    // when it changes: the menu goes stale. Add it to the dependency array.
    expect(missingDependencies('  const menusWithDisabledReasons = useMemo(() => {')).toEqual([]);
  });

  it('lists every component-scope binding the command palette captures', () => {
    expect(missingDependencies('  const paletteCommands = useMemo(() => {')).toEqual([]);
  });

  it('keeps the menu tree and palette memoized at all', () => {
    // Guards against someone quietly unwrapping the memo to dodge this audit.
    expect(SOURCE).toContain('const menusWithDisabledReasons = useMemo(() => {');
    expect(SOURCE).toContain('const paletteCommands = useMemo(() => {');
  });

  it('finds a dependency that is deliberately removed', () => {
    // Proves the audit fails closed rather than passing on an empty scan.
    //
    // The canary is `hasDocument`: a scalar the menu body reads throughout. It
    // used to be `document` itself, until that whole object stopped being a
    // dependency — the tree only ever needed `document.guides.length`, and
    // depending on the object rebuilt every menu on every pixel edit.
    const CANARY = 'hasDocument';
    const memo = readMemo('  const menusWithDisabledReasons = useMemo(() => {');

    expect(memo.deps.size).toBeGreaterThan(100);
    expect(memo.deps.has(CANARY)).toBe(true);

    const bindings = componentBindingsBefore(memo.bodyStart);
    const referenced = identifiersIn(stripLiterals(LINES.slice(memo.bodyStart - 1, memo.bodyEnd).join('\n')));
    const withoutCanary = new Set(memo.deps);
    withoutCanary.delete(CANARY);

    const wouldMiss = [...referenced].filter(
      (name) => bindings.has(name) && !memo.local.has(name) && !withoutCanary.has(name),
    );

    expect(wouldMiss).toEqual([CANARY]);
  });
});
