import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS,
  DIALOG_FOOTER_CLASS,
  DIALOG_HEADER_CLASS,
  DIALOG_OVERLAY_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_PRIMARY_LIFT_CLASS,
  DIALOG_SPLIT_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SURFACE_CLASS,
  DIALOG_TITLE_CLASS,
  dialogSurfaceClass,
} from './dialogLayout';

/** Every product `.ts`/`.tsx` under `src/`, excluding this module and all tests. */
function productSources(directory: string, collected: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      productSources(path, collected);
      continue;
    }

    if (!/\.tsx?$/u.test(entry.name) || /\.test\.tsx?$/u.test(entry.name) || entry.name === 'dialogLayout.tsx') {
      continue;
    }

    collected.push(path);
  }

  return collected;
}

const PRODUCT_SOURCES = productSources(resolve(process.cwd(), 'src'));

const sourceTexts = new Map<string, string>();
/** Several rules read every product file; each file is read from disk once. */
function sourceText(path: string): string {
  let text = sourceTexts.get(path);
  if (text === undefined) {
    text = readFileSync(path, 'utf8');
    sourceTexts.set(path, text);
  }
  return text;
}

/** Any one of these in a footer action's `className` satisfies the 44px floor. */
const FLOOR_MARKERS = [
  'DIALOG_ACTION_HEIGHT_CLASS',
  'DIALOG_CANCEL_BUTTON_CLASS',
  'DIALOG_SUBMIT_BUTTON_CLASS',
  'min-h-11',
];

const FOOTER_MARKERS = ['DIALOG_FOOTER_CLASS', 'DIALOG_SPLIT_FOOTER_CLASS'];

type JsxNode = ts.JsxElement | ts.JsxSelfClosingElement;

function jsxTagName(node: JsxNode): string {
  return (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText();
}

const declarationsBySource = new WeakMap<ts.SourceFile, ReadonlyMap<string, ts.Expression>>();
/** Collected once per file: `resolvedClassName` asks for every element, and each collection walks the whole file. */
function variableInitializers(source: ts.SourceFile): ReadonlyMap<string, ts.Expression> {
  const known = declarationsBySource.get(source);
  if (known) return known;
  const declarations = new Map<string, ts.Expression>();
  const collect = (current: ts.Node): void => {
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name) && current.initializer) {
      declarations.set(current.name.text, current.initializer);
    }
    ts.forEachChild(current, collect);
  };
  collect(source);
  declarationsBySource.set(source, declarations);
  return declarations;
}

function resolvedClassName(node: JsxNode, source: ts.SourceFile): string | null {
  const attributes = ts.isJsxElement(node) ? node.openingElement.attributes : node.attributes;
  const classAttribute = attributes.properties.find((attribute) => (
    ts.isJsxAttribute(attribute) && attribute.name.getText(source) === 'className'
  ));
  if (!classAttribute || !ts.isJsxAttribute(classAttribute) || !classAttribute.initializer) return null;

  const declarations = variableInitializers(source);

  const resolve = (expression: ts.Expression, seen: ReadonlySet<string>): string | null => {
    if (ts.isStringLiteralLike(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
      return expression.text;
    }
    if (ts.isIdentifier(expression)) {
      if (seen.has(expression.text)) return null;
      const initializer = declarations.get(expression.text);
      return initializer ? resolve(initializer, new Set([...seen, expression.text])) : null;
    }
    if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = resolve(expression.left, seen);
      const right = resolve(expression.right, seen);
      return left === null || right === null ? null : left + right;
    }
    if (ts.isTemplateExpression(expression)) {
      let text = expression.head.text;
      for (const span of expression.templateSpans) {
        const value = resolve(span.expression, seen);
        if (value === null) return null;
        text += value + span.literal.text;
      }
      return text;
    }
    return null;
  };

  const initializer = classAttribute.initializer;
  const expression = ts.isJsxExpression(initializer) ? initializer.expression : initializer;
  return expression ? resolve(expression, new Set()) : null;
}

/**
 * Every `<button>`/`<a>` rendered inside a dialog footer that does not carry the
 * floor, as `path:line` of the element's opening tag.
 */
function footerActionsWithoutTheFloor(): string[] {
  const offenders: string[] = [];

  for (const path of PRODUCT_SOURCES) {
    if (!path.endsWith('.tsx')) {
      continue;
    }

    const text = sourceText(path);
    // A file with no footer constant renders no dialog footer; skipping it keeps
    // this pass to the dozen or so files that actually do.
    if (!FOOTER_MARKERS.some((marker) => text.includes(marker))) {
      continue;
    }

    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

    const visit = (node: ts.Node, inFooter: boolean): void => {
      let insideFooter = inFooter;

      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const className = resolvedClassName(node, source);

        if (className !== null && FOOTER_MARKERS.some((marker) => className.includes(marker))) {
          insideFooter = true;
        }

        const tagName = jsxTagName(node);
        if (insideFooter && (tagName === 'button' || tagName === 'a')
          && (className === null || !FLOOR_MARKERS.some((marker) => className.includes(marker)))) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
          offenders.push(`${relative(process.cwd(), path)}:${(line + 1).toString()}`);
        }
      }

      ts.forEachChild(node, (child) => {
        visit(child, insideFooter);
      });
    };

    visit(source, false);
  }

  return offenders;
}

describe('dialog layout classes', () => {
  it('keeps the shared dialog inside narrow and short viewports', () => {
    expect(DIALOG_SURFACE_CLASS).toContain('w-[min(420px,calc(100vw-24px))]');
    expect(DIALOG_SURFACE_CLASS).toContain('max-h-[calc(100vh-24px)]');
    expect(DIALOG_SURFACE_CLASS).toContain('overflow-hidden');
  });

  it('animates every dialogSurfaceClass caller in and out, centred, from the shared base', () => {
    for (const cls of [DIALOG_SURFACE_CLASS, dialogSurfaceClass({ widthClass: 'w-[480px]' })]) {
      expect(cls).toContain('data-[state=open]:animate-dialog-in');
      expect(cls).toContain('data-[state=closed]:animate-dialog-out');
      expect(cls).toContain('-translate-x-1/2');
    }
  });

  it('fades every dialog backdrop: no Dialog.Overlay is a bare, instant scrim', () => {
    expect(DIALOG_OVERLAY_CLASS).toContain('data-[state=open]:animate-fade-in');
    expect(DIALOG_OVERLAY_CLASS).toContain('data-[state=closed]:animate-fade-out');
    const instant = PRODUCT_SOURCES.filter((path) =>
      /Overlay className="[^"]*bg-(?:scrim|black\/\d+)(?![^"]*animate-fade-in)[^"]*"/u.test(sourceText(path)));
    expect(instant.map((path) => relative(resolve(__dirname, '../..'), path))).toEqual([]);
  });

  it('types the scrim once: no Overlay spells the shared scrim by hand', () => {
    const typed = PRODUCT_SOURCES.filter((path) =>
      /Overlay\s+className="fixed inset-0 z-dialog bg-(?:scrim|black\/55)[ "]/u.test(sourceText(path)));
    expect(typed.map((path) => relative(resolve(__dirname, '../..'), path))).toEqual([]);
  });

  it('keeps dialog content scrollable without moving the header', () => {
    expect(DIALOG_SURFACE_CLASS).toContain('flex-col');
    expect(DIALOG_HEADER_CLASS).toContain('shrink-0');
    expect(DIALOG_HEADER_CLASS).toContain('min-h-11');
    expect(DIALOG_BODY_CLASS).toContain('min-h-0');
    expect(DIALOG_BODY_CLASS).toContain('overflow-y-auto');
  });

  it('keeps long dialog titles from crowding the close button', () => {
    expect(DIALOG_TITLE_CLASS).toContain('min-w-0');
    expect(DIALOG_TITLE_CLASS).toContain('flex-1');
    expect(DIALOG_TITLE_CLASS).toContain('truncate');
    expect(DIALOG_TITLE_CLASS).toContain('text-[15px] font-semibold leading-5');
  });

  it('keeps dialog action rows sticky inside the scrollable body', () => {
    expect(DIALOG_BODY_CLASS).toContain('p-4');
    expect(DIALOG_FOOTER_CLASS).toContain('sticky');
    // Sticky offsets resolve against the body's content box: `-bottom-4` (the body's `p-4`) keeps the
    // band flush with the surface edge instead of 16 px above it.
    expect(DIALOG_FOOTER_CLASS.split(' ')).toContain('-bottom-4');
    expect(DIALOG_FOOTER_CLASS).toContain('-mx-4');
    // Important, so a host form's `space-y-*` cannot reset it and leave a strip under the band.
    expect(DIALOG_FOOTER_CLASS.split(' ')).toContain('!-mb-4');
    // An opaque band, so a body scrolling under the sticky footer never shows through.
    expect(DIALOG_FOOTER_CLASS.split(' ')).toContain('bg-dialog-footer');
    expect(DIALOG_FOOTER_CLASS).toContain('justify-end');
  });

  it('keeps desktop dialog action height at 32px without fixed h-8 clipping', () => {
    // 44px below `md`, the shipped 32px above it. `md:min-h-8`, not `md:h-8`:
    // CSS resolves min-height after height, so `min-h-11 md:h-8` would render
    // 44px at every width and quietly change desktop density.
    expect(DIALOG_ACTION_HEIGHT_CLASS.split(' ')).toEqual(expect.arrayContaining(['min-h-11', 'md:min-h-8']));
    expect(DIALOG_ACTION_HEIGHT_CLASS).not.toContain('md:h-8');

    for (const buttonClass of [DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS]) {
      expect(buttonClass).toContain('min-h-11');
      expect(buttonClass).toContain('md:min-h-8');
      expect(buttonClass).toContain('focus-ring');
      // A fixed height would win nothing back and would clip the taller row.
      expect(buttonClass).not.toMatch(/(^| )h-8( |$)/);
    }
  });

  it('gives every dialog footer action the floor, checked against the rendered tree', () => {
    // The rule this replaces asked only whether at least one file imported each
    // constant. That stayed green while the round reached the footers it edited
    // by hand and every other action went on spelling its own `h-8`: the
    // CHANGELOG claimed the floor for the whole product and a tablet got 32px.
    // So walk the JSX instead — mark the subtree of any element whose
    // `className` names a footer constant, and require each `<button>`/`<a>`
    // inside it to carry the floor. This is strictly stronger: it can only pass
    // if the constants are used at every footer action, which implies importers.
    expect(footerActionsWithoutTheFloor()).toEqual([]);
  });

  it('never interpolates a class constant inside a double-quoted className', () => {
    // `className="… ${DIALOG_ACTION_HEIGHT_CLASS} …"` type-checks, lints and
    // builds, then ships the literal `${DIALOG_A…}` as a CSS class name. Only a
    // reader of the source catches it, so this is that reader.
    const offenders = PRODUCT_SOURCES.filter((path) => /className="[^"]*\$\{/u.test(sourceText(path)));

    expect(offenders.map((path) => relative(process.cwd(), path))).toEqual([]);
  });

  it('supports split dialog action rows with the same sticky contract', () => {
    expect(DIALOG_SPLIT_FOOTER_CLASS).toContain('sticky');
    expect(DIALOG_SPLIT_FOOTER_CLASS.split(' ')).toContain('-bottom-4');
    expect(DIALOG_SPLIT_FOOTER_CLASS.split(' ')).toContain('!-mb-4');
    expect(DIALOG_SPLIT_FOOTER_CLASS.split(' ')).toContain('bg-dialog-footer');
    expect(DIALOG_SPLIT_FOOTER_CLASS).toContain('justify-between');
    expect(DIALOG_SPLIT_FOOTER_CLASS).toContain('border-t');
  });

  it('is one lifted surface: elevated fill, dialog radius and shadow, no border', () => {
    const surface = DIALOG_SURFACE_CLASS.split(' ');
    expect(surface).toEqual(expect.arrayContaining(['bg-elevated', 'rounded-dialog', 'shadow-dialog']));
    expect(surface).not.toContain('border');
    expect(surface).not.toContain('bg-panel');
  });

  it('puts the header on the surface and tints only the footer band', () => {
    const header = DIALOG_HEADER_CLASS.split(' ');
    expect(header).toEqual(expect.arrayContaining(['pl-4', 'pr-3']));
    expect(header).not.toContain('px-3');
    expect(header).not.toContain('bg-panel-raised');
    expect(header).not.toContain('border-b');
    for (const footer of [DIALOG_FOOTER_CLASS, DIALOG_PINNED_FOOTER_CLASS, DIALOG_SPLIT_FOOTER_CLASS]) {
      expect(footer.split(' ')).toEqual(expect.arrayContaining(['bg-dialog-footer', 'border-t', 'border-hairline']));
      expect(footer.split(' ')).not.toContain('bg-panel');
    }
  });

  it('makes Cancel a quiet text button and lifts the one primary', () => {
    const cancel = DIALOG_CANCEL_BUTTON_CLASS.split(' ');
    expect(cancel).not.toContain('border');
    expect(cancel).not.toContain('bg-input');
    expect(cancel).toContain('hover:bg-button-fill');

    const submit = DIALOG_SUBMIT_BUTTON_CLASS.split(' ');
    expect(submit).toContain(DIALOG_PRIMARY_LIFT_CLASS);
    expect(DIALOG_PRIMARY_LIFT_CLASS).toContain('inset_0_1px_0');
    // The shared focus ring owns box-shadow while focus-visible; the lift must not replace it.
    expect(DIALOG_PRIMARY_LIFT_CLASS.startsWith('[&:not(:focus-visible)]:')).toBe(true);
    // One press: the shared `mo-press` class, never a per-button scale.
    expect(submit).toContain('mo-press');
    expect(DIALOG_SUBMIT_BUTTON_CLASS).not.toMatch(/active:scale|\btransform\b/);
    // Press motion runs on the motion token, which collapses under reduced motion.
    expect(submit).toContain('duration-[var(--motion-fast)]');
  });

  it('presses dialog buttons with the one shared mo-press class', () => {
    for (const buttonClass of [DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS]) {
      expect(buttonClass.split(' ')).toContain('mo-press');
      expect(buttonClass).not.toContain('active:scale-[.98]');
    }
  });

  it('uses the flat .btn contract and 13 px footer labels with no faded disabled overrides', () => {
    for (const buttonClass of [DIALOG_CANCEL_BUTTON_CLASS, DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS]) {
      expect(buttonClass.split(' ')).toContain('btn');
      expect(buttonClass.split(' ')).toContain('text-[13px]');
      expect(buttonClass).not.toMatch(/cursor-not-allowed|opacity-40|opacity-50/);
    }
  });
});

describe('dialog width steps', () => {
  it('offers MD, LG and XL on the 12 px edge gap and leaves the 420 default alone', async () => {
    const { DIALOG_WIDTH_MD, DIALOG_WIDTH_LG, DIALOG_WIDTH_XL, DIALOG_SURFACE_WIDTH_CLASS } = await import('./dialogLayout');
    expect(DIALOG_SURFACE_WIDTH_CLASS).toBe('w-[min(420px,calc(100vw-24px))]');
    expect(DIALOG_WIDTH_MD).toBe('w-[min(560px,calc(100vw-24px))]');
    expect(DIALOG_WIDTH_LG).toBe('w-[min(720px,calc(100vw-24px))]');
    expect(DIALOG_WIDTH_XL).toBe('w-[min(960px,calc(100vw-24px))]');
  });
});

describe('dialog scrim', () => {
  it('dims with the scrim token and a 2 px blur, and fades in and out', async () => {
    const { DIALOG_OVERLAY_CLASS } = await import('./dialogLayout');
    expect(DIALOG_OVERLAY_CLASS.split(' ')).toEqual(expect.arrayContaining([
      'bg-scrim', 'backdrop-blur-[2px]', 'data-[state=open]:animate-fade-in', 'data-[state=closed]:animate-fade-out',
    ]));
  });
});
