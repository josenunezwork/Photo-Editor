import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/*
 * One button system (docs/DESIGN_SYSTEM.md, Buttons). A `<button>` that looks like a button takes its states from `.btn`, by
 * way of a recipe in `buttonStyles.ts`. Rows, cards, tabs, swatches, text links and handles on a photo are not buttons in
 * this sense: they keep the focus ring and their own look, and `NOT_A_BUTTON` names the classes that tell them apart.
 */

const root = resolve(__dirname, '../../..');
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src/ui/*.tsx'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n').filter(file => file && !/\.test\.tsx$/.test(file) && !file.includes('/testing/'));

const HEIGHT = /(?<![\w:-])(?:min-)?h-(?:5|6|7|8|9|10|11)\b/;
const PADDED = /(?<![\w:-])(?:justify-center|place-items-center|px-\d)/;
const RESPONDS = /(?:hover:|aria-pressed:)(?:bg|text)-/;
const NOT_A_BUTTON = /(?<![\w:-])(?:text-left|absolute|checkerboard|border-2|(?:hover:)?underline|sr-only|cursor-grab|flex-col|h-full|hover:scale-110|w-full)(?![\w-])|-translate-x-|aspect-/;

/** The class text of an expression: its literals, and those of the constants the same file declares. */
function classText(expression: ts.Node, locals: ReadonlyMap<string, ts.Expression>, seen = new Set<string>()): { text: string; imported: boolean } {
  let text = '';
  let imported = false;
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) text += ` ${node.text}`;
    else if (ts.isIdentifier(node) && /^[A-Z][A-Z\d_]+$/.test(node.text) && !seen.has(node.text)) {
      seen.add(node.text);
      const local = locals.get(node.text);
      if (!local) imported = true;
      else {
        const inner = classText(local, locals, seen);
        text += ` ${inner.text}`;
        imported ||= inner.imported;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(expression);
  return { text, imported };
}

const buttons = files.flatMap(file => {
  const source = readFileSync(resolve(root, file), 'utf8');
  if (!source.includes('<button')) return [];
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const locals = new Map<string, ts.Expression>();
  const found: { at: string; text: string; imported: boolean }[] = [];
  const declare = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) locals.set(node.name.text, node.initializer);
    ts.forEachChild(node, declare);
  };
  declare(tree);
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'button') {
      const className = node.attributes.properties.find((item): item is ts.JsxAttribute => ts.isJsxAttribute(item) && item.name.getText() === 'className');
      if (className?.initializer) {
        found.push({ at: `${file}:${String(tree.getLineAndCharacterOfPosition(node.getStart()).line + 1)}`, ...classText(className.initializer, locals) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
});

describe('one button system', () => {
  it('reads the real tree', () => {
    expect(buttons.length).toBeGreaterThan(1500);
    expect(buttons.filter(({ text }) => /\bbtn\b/.test(text)).length).toBeGreaterThan(100);
  });

  it('gives every button-looking <button> its states from `.btn`: use a recipe from buttonStyles.ts', () => {
    const strays = buttons.filter(({ text, imported }) => !imported && !/\bbtn\b/.test(text)
      && HEIGHT.test(text) && PADDED.test(text) && RESPONDS.test(text) && !NOT_A_BUTTON.test(text));
    expect(strays.map(({ at, text }) => `${at}${text}`)).toEqual([]);
  });

  it('presses every `.btn` with the one shared dip, never a scale of its own', () => {
    expect(buttons.filter(({ text }) => /\bbtn\b/.test(text) && /(?<![\w-])active:scale-(?!100)/.test(text)).map(({ at }) => at)).toEqual([]);
  });

  it('raises the chosen segment in one place: a second copy of the thumb is how the dark one lost its contrast', () => {
    const thumb = 'shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]';
    expect(files.filter(file => readFileSync(resolve(root, file), 'utf8').includes(thumb))).toEqual(['src/ui/primitives/ToggleGroup.tsx']);
  });
});
