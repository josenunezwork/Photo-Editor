import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/*
 * One look for a chosen segment: `ToggleGroup`, or `segmentStateClass` from primitives/segmentStyles.ts. A segment that
 * picked its own fill used a panel tone, which is nearly the track's tone in the dark theme, so the choice was invisible.
 */

const root = resolve(__dirname, '../..');
const HOME = ['src/ui/primitives/segmentStyles.ts', 'src/ui/primitives/ToggleGroup.tsx'];

/** Colour is the meaning here (Pick, Reject), or the control is a lone on/off button (Lock Zoom). */
const TINTED: Readonly<Record<string, number>> = {
  'src/ui/projects/CullMode.tsx': 3,
};

const NEUTRAL = 'bg-(?:elevated|panel-raised|panel|input|inset|app)(?![\\w-])';
const STATE = '(?:aria-(?:pressed|checked|selected|current)|aria-\\[(?:pressed|checked|selected|current)=[^\\]]+\\]|data-\\[state=(?:on|active|checked)\\])';
const CHOSEN_VARIANT = new RegExp(`${STATE}:!?${NEUTRAL}`, 'g');
const CHOSEN_BRANCH = new RegExp(`\\?\\s*\\(?\\s*(['"\`])(?:(?!\\1)[^\\n])*?(?<![\\w:-])${NEUTRAL}`);
const RECIPE = /--segment-thumb|0_1px_2px_rgba\(0,0,0,0\.2\),0_0_0_0\.5px/;
const CHOICE_ATTRIBUTES = new Set(['aria-pressed', 'aria-checked', 'aria-selected', 'aria-current']);

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

function attribute(element: Opening, name: string): ts.JsxAttribute | undefined {
  return element.attributes.properties.find((prop): prop is ts.JsxAttribute => ts.isJsxAttribute(prop) && prop.name.getText() === name);
}

function scan(file: string, text: string): { problems: string[]; tinted: string[] } {
  const problems: string[] = [];
  const tinted: string[] = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const at = (position: number) => `${file}:${String(source.getLineAndCharacterOfPosition(position).line + 1)}`;

  // Class strings are usually named, so a className is read with this file's own constants and helpers written out.
  const named = new Map<string, string>();
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) named.set(node.name.text, node.initializer.getText());
    if (ts.isFunctionDeclaration(node) && node.name && node.body) named.set(node.name.text, node.body.getText());
    ts.forEachChild(node, collect);
  };
  collect(source);
  const classText = (element: Opening): string => {
    let out = attribute(element, 'className')?.initializer?.getText() ?? '';
    for (let depth = 0; depth < 3; depth += 1) {
      const next = out.replace(/(?<![\w'"-])[A-Za-z_]\w*(?![\w'"-])/g, name => (/class|segment|track|button|[A-Z]{3}/i.test(name) ? named.get(name) : undefined) ?? name);
      if (next === out || next.length > 20_000) break;
      out = next;
    }
    return out;
  };
  const isTrack = (element: Opening): boolean => {
    const classes = classText(element);
    return /SEGMENT_TRACK_CLASS|control-segmented/.test(classes) || (/(?<![\w:-])p-0\.5(?![\w-])/.test(classes) && /(?<![\w:-])bg-/.test(classes));
  };

  for (const match of text.matchAll(CHOSEN_VARIANT)) problems.push(`${at(match.index)} chosen fill ${match[0]}`);
  if (!HOME.includes(file)) {
    const recipe = RECIPE.exec(text);
    if (recipe) problems.push(`${at(recipe.index)} spells the thumb itself`);
  }

  const visit = (node: ts.Node): void => {
    // A list item marked `aria-current` is a progress step, not something a person picks.
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() !== 'li'
      && node.attributes.properties.some(prop => ts.isJsxAttribute(prop) && CHOICE_ATTRIBUTES.has(prop.name.getText()))) {
      const classes = classText(node);
      if (CHOSEN_BRANCH.test(classes)) problems.push(`${at(node.getStart())} chosen fill is a panel tone`);
      let up: ts.Node | undefined = ts.isJsxOpeningElement(node) ? node.parent.parent : node.parent;
      while (up && !(ts.isJsxElement(up) && isTrack(up.openingElement))) up = up.parent;
      if (up && !classes.includes('segmentStateClass(')) tinted.push(`${at(node.getStart())} segment on a track without segmentStateClass`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { problems, tinted };
}

const FILES = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src/ui/*.ts', 'src/ui/*.tsx'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n').filter(file => file && !HOME.includes(file) && !/\.test\.tsx?$/.test(file) && !file.includes('/testing/'));

describe('a chosen segment has one look', () => {
  it('is drawn by ToggleGroup or segmentStateClass on every screen', () => {
    expect(FILES.length).toBeGreaterThan(500);
    const problems: string[] = [];
    const tinted: Record<string, number> = {};
    for (const file of FILES) {
      const text = readFileSync(resolve(root, file), 'utf8');
      if (!/aria-\[?(?:pressed|checked|selected|current)|data-\[state|--segment-thumb|0_1px_2px/.test(text)) continue;
      const found = scan(file, text);
      problems.push(...found.problems);
      if (file in TINTED) tinted[file] = found.tinted.length;
      else problems.push(...found.tinted);
    }
    expect(problems).toEqual([]);
    expect(tinted).toEqual(TINTED);
  });

  const seen = (jsx: string, before = ''): number => {
    const found = scan('src/ui/x.tsx', `${before}\nexport const X = () => ${jsx};`);
    return found.problems.length + found.tinted.length;
  };

  it('sees the ways one was hand-rolled', () => {
    expect(seen('<button aria-pressed={on} className="aria-pressed:bg-elevated" />')).toBe(1);
    expect(seen('<a aria-current={on} className="aria-[current=page]:bg-panel-raised" />')).toBe(1);
    expect(seen("<button aria-pressed={on} className={`h-6 ${on ? 'font-medium bg-panel-raised' : 'text-secondary'}`} />")).toBe(1);
    expect(seen("<button aria-pressed={on} className={on ? ON_CLASS : ''} />", "const ON_CLASS = 'shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]';")).toBe(1);
    const track = (child: string) => `<div className={TRACK}>{[1].map(() => ${child})}</div>`;
    const TRACK = "const TRACK = 'inline-flex rounded bg-control-fill p-0.5';";
    expect(seen(track("<button aria-pressed={on} className={on ? 'bg-accent-surface' : ''} />"), TRACK)).toBe(1);
    expect(seen(track('<button aria-pressed={on} className={`h-6 ${segmentStateClass(on)}`} />'), TRACK)).toBe(0);
  });

  it('leaves tinted chips, cards and plain panels alone', () => {
    expect(seen("<button aria-pressed={on} className={on ? 'bg-accent-surface text-primary' : 'text-secondary'} />")).toBe(0);
    expect(seen('<div className="rounded bg-elevated p-0.5"><button className="h-6" /></div>')).toBe(0);
  });
});
