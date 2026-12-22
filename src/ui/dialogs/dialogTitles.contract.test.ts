import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/*
 * AGENTS.md makes Title Case binding for dialog titles. `scripts/check-ui-contract.ts` states in
 * its header that case "needs judgment" and is deliberately not encoded there — true of free
 * prose, false of a `<Dialog title="literal">`, which is a closed, enumerable population. That
 * gap let six titles drift to sentence case beside their Title Case siblings, two of them on
 * dialogs that destroy data and one that decides the fate of a crashed session's unsaved tabs.
 *
 * So this test reads the tree the rule governs rather than something adjacent to it: it parses
 * every `.tsx` under `src` and collects every string-literal `title` on a `Dialog` or
 * `ConfirmDialog`. It stays a source test rather than a `check-ui-contract.ts` rule so that
 * script's stated policy on case still stands.
 */

const SRC_ROOT = resolve(import.meta.dirname, '..', '..');
const REPO_ROOT = resolve(SRC_ROOT, '..');

/**
 * The floor is the population measured on the UI-round-6 tree. Its job is the guard's own second
 * side: a refactor that renames the component, moves a title into a variable, or otherwise stops
 * the scan matching would leave the case assertion passing over an empty set. Raise this number
 * when the population genuinely grows; never lower it to make a refactor pass.
 */
const MINIMUM_POPULATION = 67;

/**
 * Words that stay lowercase inside a title, matching AGENTS.md's own example "Export for Web…".
 * A word on this list still capitalises when it leads the title.
 */
const LOWER_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'of',
  'to',
  'in',
  'on',
  'for',
  'with',
  'as',
  'at',
  'by',
  'from',
  'into',
  'over',
]);

interface DialogTitle {
  readonly tag: string;
  readonly file: string;
  readonly line: number;
  /** A literal is checked here; expression-backed titles still count as scanned sites. */
  readonly value: string | null;
}

function tsxFiles(dir: string): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);

    if (statSync(path).isDirectory()) {
      found.push(...tsxFiles(path));
    } else if (path.endsWith('.tsx')) {
      found.push(path);
    }
  }

  return found;
}

function collectDialogTitles(): DialogTitle[] {
  const found: DialogTitle[] = [];

  for (const file of tsxFiles(SRC_ROOT)) {
    const text = readFileSync(file, 'utf8');
    // Parsing every file is the whole cost of this test, and a file without either opening tag has no title to read.
    if (!/<\s*(?:Confirm)?Dialog\b/u.test(text)) continue;
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );

    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(source);

        if (tag === 'Dialog' || tag === 'ConfirmDialog') {
          for (const attribute of node.attributes.properties) {
            if (ts.isJsxAttribute(attribute) && attribute.name.getText(source) === 'title') {
              found.push({
                file: relative(REPO_ROOT, file),
                line:
                  source.getLineAndCharacterOfPosition(attribute.getStart(source)).line + 1,
                tag,
                value: attribute.initializer && ts.isStringLiteral(attribute.initializer)
                  ? attribute.initializer.text
                  : null,
              });
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(source);
  }

  return found;
}

/** The first word that breaks Title Case, or null when the title is clean. */
function firstLowercaseWord(title: string): string | null {
  const words = title.split(/\s+/).filter(Boolean);

  for (const [index, word] of words.entries()) {
    const core = word.replace(/[^A-Za-z]/g, '');

    if (!core || !/[a-z]/.test(core.charAt(0))) {
      continue;
    }

    if (index > 0 && LOWER_WORDS.has(core.toLowerCase())) {
      continue;
    }

    return word;
  }

  return null;
}

describe('dialog titles are Title Case across the whole closed population', () => {
  const titles = collectDialogTitles();

  it('still finds the dialog titles it is meant to govern', () => {
    const roster = [...titles]
      .map((entry) => `${entry.file}:${entry.line}  <${entry.tag}> ${entry.value === null ? '(expression title)' : JSON.stringify(entry.value)}`)
      .sort()
      .join('\n');

    expect(
      titles.length,
      'The scan matched fewer <Dialog>/<ConfirmDialog> title sites than the recorded ' +
        `population of ${MINIMUM_POPULATION}. Either a dialog lost its literal title (move it ` +
        'back, or update the static reader for its new title expression) or the scan stopped matching the component.\n' +
        `Collected ${titles.length}:\n${roster}`,
    ).toBeGreaterThanOrEqual(MINIMUM_POPULATION);
  });

  it('capitalises every title word outside the closed lowercase list', () => {
    const offenders = titles
      .filter((entry): entry is DialogTitle & { value: string } => entry.value !== null)
      .map((entry) => ({ entry, word: firstLowercaseWord(entry.value) }))
      .filter((candidate): candidate is { entry: DialogTitle & { value: string }; word: string } =>
        candidate.word !== null,
      )
      .map(
        ({ entry, word }) =>
          `${entry.file}:${entry.line}  <${entry.tag}> "${entry.value}"  (lowercase: "${word}")`,
      )
      .sort();

    expect(
      offenders,
      'AGENTS.md makes Title Case binding for dialog titles. Capitalise every word except ' +
        `${[...LOWER_WORDS].join(', ')}, which stay lowercase unless they lead the title.`,
    ).toEqual([]);
  });
});
