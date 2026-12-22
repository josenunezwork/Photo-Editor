import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * The fail-closed half of IMP53: nothing may hold a *second* per-tool registry.
 *
 * Type exhaustiveness cannot help here. `Record<ToolId, string>` forces a copy to stay complete; it
 * never notices that the copy exists. That is precisely how this codebase ended up with two
 * `TOOL_LABELS` records — `keymap.ts` and `statusBar.ts` — that both compiled, both stayed
 * exhaustive, and disagreed about `bucket` for months with every test green.
 *
 * So this test reads the source. Any per-tool map or behavioural set outside
 * `src/model/toolRegistry.ts` is an offender unless it is on the allowlist below, with a reason.
 */

const SRC_ROOT = resolve(import.meta.dirname, '..');
const REPO_ROOT = resolve(SRC_ROOT, '..');
const REGISTRY = 'src/model/toolRegistry.ts';

interface Allowance {
  /** Repo-relative path of the file that may hold a per-tool map. */
  readonly file: string;
  /** The binding that is allowed — an allowance covers one declaration, never a whole file. */
  readonly binding: string;
  /** Why the registry cannot own it. An entry without a real answer here does not belong. */
  readonly reason: string;
}

/**
 * The sole exception. Extending this list is a deliberate act: the reason has to survive review,
 * and "it was easier" is not one — every field the registry already exposes is one import away.
 */
const ALLOWED: readonly Allowance[] = [
  {
    file: 'src/ui/layout/Toolbar.tsx',
    binding: 'toolIcons',
    reason:
      'Maps tool ids to lucide React components. The model layer must not import lucide — every ' +
      'other layer imports the registry, so an icon map there would drag icon components into cold ' +
      'chunks. It is exhaustive by type and holds no tool fact the registry also holds.',
  },
  {
    file: 'src/ui/canvas/cursors/canvasCursors.ts',
    binding: 'TOOL_GLYPHS',
    reason:
      'Maps tool ids to cursor drawings (SVG path data and hotspots), which are UI and only load ' +
      'with the canvas. A tool it does not list keeps the cursor of its CSS class.',
  },
];

interface Finding {
  /** Repo-relative path. */
  readonly file: string;
  readonly line: number;
  readonly binding: string;
  readonly kind: 'record' | 'set';
}

/**
 * Blanks comments while preserving every byte offset, so line numbers stay true and prose *about*
 * the registry never counts as a copy of it. String literals are deliberately left intact: blanking
 * them needs real lexing — a JSX apostrophe or a regex literal reads as an opening quote — and a
 * mis-lexed string would hide a genuine duplicate, which is the one failure this guard may not have.
 */
function blankComments(source: string): string {
  const chars = source.split('');
  const blank = (from: number, to: number): void => {
    for (let at = from; at < to; at += 1) {
      if (chars[at] !== '\n') {
        chars[at] = ' ';
      }
    }
  };

  let index = 0;

  while (index < chars.length) {
    const pair = source.slice(index, index + 2);

    if (pair === '//') {
      const end = source.indexOf('\n', index);
      const stop = end === -1 ? chars.length : end;

      blank(index, stop);
      index = stop;
      continue;
    }

    if (pair === '/*') {
      const end = source.indexOf('*/', index + 2);
      const stop = end === -1 ? chars.length : end + 2;

      blank(index, stop);
      index = stop;
      continue;
    }

    index += 1;
  }

  return chars.join('');
}

/** `const x: Record<ToolId, …>` / `Partial<Record<ToolId, …>>`, at the head of its line. */
const RECORD_DECLARATION = /^[ \t]*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*:\s*(?:Partial\s*<\s*)?Record\s*<\s*ToolId\s*,/gmu;
/** The same map written as a cast: `{ … } as Record<ToolId, …>`. */
const RECORD_CAST = /\}\s*as\s+(?:Partial\s*<\s*)?Record\s*<\s*ToolId\s*,/gu;
/** A behavioural set, which is what the three `Set<ToolId>` literals in `lib` used to be. */
const SET_LITERAL = /new\s+Set\s*<\s*ToolId\s*>\s*\(\s*\[/gu;

/**
 * `exec` rather than `matchAll` for the guaranteed `index`, on a fresh regex so the module-level
 * `g` patterns cannot carry `lastIndex` from one scanned file into the next.
 */
function* matchesOf(pattern: RegExp, source: string): Generator<RegExpExecArray> {
  const scanner = new RegExp(pattern.source, pattern.flags);
  let match = scanner.exec(source);

  while (match) {
    yield match;
    match = scanner.exec(source);
  }
}

/**
 * Whether the annotation starting at `from` is followed by an object-literal initializer. This is
 * what separates a real second copy from a derived one: `TOOL_SHORTCUTS` in `keymap.ts` is also a
 * `Record<ToolId, string>`, but it is built by `Object.fromEntries(TOOL_IDS.map(…))` and therefore
 * cannot drift.
 */
function initializesObjectLiteral(source: string, from: number): boolean {
  let depth = 0;

  for (let index = from; index < source.length; index += 1) {
    const char = source[index];

    if (char === '{' || char === '(') {
      depth += 1;
      continue;
    }

    if (char === '}' || char === ')') {
      depth -= 1;
      continue;
    }

    if (char === ';' && depth <= 0) {
      return false;
    }

    if (char !== '=' || depth > 0) {
      continue;
    }

    // Skip `=>`, `==` and the comparison operators a generic constraint can contain.
    if (source[index + 1] === '=' || source[index + 1] === '>' || '=!<>'.includes(source[index - 1])) {
      continue;
    }

    return /^\s*\{/u.test(source.slice(index + 1));
  }

  return false;
}

function lineAt(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

/** The nearest declaration name before `index`, so a cast or set literal can still be named. */
function bindingBefore(source: string, index: number): string {
  const window = source.slice(Math.max(0, index - 400), index);
  let binding = 'an anonymous literal';

  for (const match of matchesOf(/(?:const|let|var)\s+([A-Za-z0-9_$]+)/gu, window)) {
    binding = match[1];
  }

  return binding;
}

/** Every per-tool map or set a source file declares itself. */
function findPerToolMaps(source: string, file: string): Finding[] {
  // Every matcher below requires this literal; comment blanking cannot create it.
  // Keep reading the whole tree so new, including untracked, declarations count.
  if (!source.includes('ToolId')) return [];
  const code = blankComments(source);
  const findings: Finding[] = [];

  for (const match of matchesOf(RECORD_DECLARATION, code)) {
    if (initializesObjectLiteral(code, match.index + match[0].length)) {
      findings.push({ file, line: lineAt(code, match.index), binding: match[1], kind: 'record' });
    }
  }

  for (const match of matchesOf(RECORD_CAST, code)) {
    findings.push({ file, line: lineAt(code, match.index), binding: bindingBefore(code, match.index), kind: 'record' });
  }

  for (const match of matchesOf(SET_LITERAL, code)) {
    findings.push({ file, line: lineAt(code, match.index), binding: bindingBefore(code, match.index), kind: 'set' });
  }

  return findings.sort((left, right) => left.line - right.line);
}

/** The message an author sees, which has to name the file and the field that replaces the copy. */
function describeFinding(finding: Finding): string {
  const replacement =
    finding.kind === 'set'
      ? 'toolsInFamily(family) / toolHasFamily(id, family) — declare the membership in the tool\'s `families` instead'
      : 'TOOL_LABELS, TOOL_IDS, ESSENTIAL_TOOL_IDS, MORE_TOOL_IDS, toolShortcutHelpLabel, toolPaintChipLabel, toolShortcutDisplay';

  return (
    `${finding.file}:${finding.line} declares \`${finding.binding}\` as a second per-tool ${finding.kind}. ` +
    `Per-tool facts live in ${REGISTRY}; use ${replacement}. ` +
    'If this genuinely cannot live in the model layer, add it to ALLOWED in this file with the reason.'
  );
}

function sourceFilesUnder(directory: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current).sort()) {
      const path = join(current, entry);

      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }

      if (/\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry)) {
        found.push(path);
      }
    }
  };

  walk(directory);
  return found;
}

const SOURCE_FILES = sourceFilesUnder(SRC_ROOT).map((path) => relative(REPO_ROOT, path));

const FINDINGS = SOURCE_FILES.filter((file) => file !== REGISTRY).flatMap((file) =>
  findPerToolMaps(readFileSync(resolve(REPO_ROOT, file), 'utf8'), file),
);

function isAllowed(finding: Pick<Finding, 'binding' | 'file'>): boolean {
  return ALLOWED.some((entry) => entry.file === finding.file && entry.binding === finding.binding);
}

describe('tool registry is the only per-tool registry', () => {
  it('finds no second per-tool record or set in src', () => {
    const offenders = FINDINGS.filter((finding) => !isAllowed(finding)).map(describeFinding);

    expect(offenders).toEqual([]);
  });

  it('still matches every allowlisted exception', () => {
    // A stale allowance means either the exception moved or the scan went blind. Both must fail
    // here: an allowlist nobody can trigger would silently license anything.
    const unmatched = ALLOWED.filter((entry) => !FINDINGS.some((finding) => isAllowed(finding) && finding.file === entry.file && finding.binding === entry.binding));

    expect(unmatched.map((entry) => `${entry.file} no longer declares ${entry.binding}`)).toEqual([]);
  });

  it('keeps the allowlist to one justified entry', () => {
    expect(ALLOWED.map((entry) => `${entry.file}#${entry.binding}`)).toEqual(['src/ui/layout/Toolbar.tsx#toolIcons']);

    for (const entry of ALLOWED) {
      expect(entry.reason.trim(), `${entry.file}#${entry.binding} needs a reason`).not.toBe('');
    }
  });

  it('scans the whole source tree', () => {
    // Guards the walk itself: a scan that reached nothing would report no offenders forever.
    expect(SOURCE_FILES.length).toBeGreaterThan(500);
    expect(SOURCE_FILES).toContain('src/ui/layout/Toolbar.tsx');
    expect(SOURCE_FILES).toContain('src/lib/shell/keymap.ts');
  });

  it('allows a file only for the binding it is allowlisted for', () => {
    expect(isAllowed({ file: 'src/ui/layout/Toolbar.tsx', binding: 'toolIcons' })).toBe(true);
    expect(isAllowed({ file: 'src/ui/layout/Toolbar.tsx', binding: 'toolLabels' })).toBe(false);
    expect(isAllowed({ file: 'src/lib/shell/keymap.ts', binding: 'toolIcons' })).toBe(false);
  });
});

describe('the duplicate scan fails closed', () => {
  // Proof, on scratch sources rather than on real files: the matcher catches each shape a second
  // registry can take. Without this the suite could pass because the regexes match nothing at all.
  const duplicate = [
    "import type { ToolId } from '@/model/EditorValueTypes';",
    '',
    'const paintLabels: Record<ToolId, string> = {',
    "  brush: 'Brush',",
    '};',
    '',
    'const paintTools = new Set<ToolId>([',
    "  'brush',",
    "  'pencil',",
    ']);',
    '',
    'const chipLabels = {',
    "  brush: 'Brush',",
    '} as Partial<Record<ToolId, string>>;',
  ].join('\n');

  const derived = [
    '/*',
    'const stale: Record<ToolId, string> = {',
    "  brush: 'Brush',",
    '};',
    '*/',
    'export interface ToolCopy {',
    '  readonly labels: Record<ToolId, string>;',
    '}',
    '',
    'export const TOOL_SHORTCUTS: Record<ToolId, string> = Object.fromEntries(',
    '  TOOL_IDS.map((id) => [id, display(id)]),',
    ') as Record<ToolId, string>;',
    '',
    'const painters: readonly ToolId[] = toolsInFamily(\'paint-dab\');',
  ].join('\n');

  it('catches a record literal, a cast literal, and a set literal', () => {
    expect(findPerToolMaps(duplicate, 'src/lib/scratch.ts')).toEqual([
      { file: 'src/lib/scratch.ts', line: 3, binding: 'paintLabels', kind: 'record' },
      { file: 'src/lib/scratch.ts', line: 7, binding: 'paintTools', kind: 'set' },
      { file: 'src/lib/scratch.ts', line: 14, binding: 'chipLabels', kind: 'record' },
    ]);
  });

  it('names the file and the registry field in the failure message', () => {
    const messages = findPerToolMaps(duplicate, 'src/lib/scratch.ts').filter((finding) => !isAllowed(finding)).map(describeFinding);

    expect(messages).toHaveLength(3);
    expect(messages[0]).toContain('src/lib/scratch.ts:3');
    expect(messages[0]).toContain('paintLabels');
    expect(messages[0]).toContain('TOOL_LABELS');
    expect(messages[1]).toContain('toolsInFamily');
    expect(messages.every((message) => message.includes(REGISTRY))).toBe(true);
  });

  it('leaves derived maps, type annotations, and commented-out code alone', () => {
    expect(findPerToolMaps(derived, 'src/lib/scratch.ts')).toEqual([]);
  });
});
