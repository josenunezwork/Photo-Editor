import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * Holds docs/DESIGN_SYSTEM.md, "Surfaces and chrome": three shadow levels, one radius scale, one backdrop, one type
 * scale, hairlines from one block of CSS. A failure names the class to use instead of a new one-off.
 */

const ROOT = resolve(import.meta.dirname, '../..');
const tailwind = (await import(/* @vite-ignore */ resolve(ROOT, 'tailwind.config.js')) as {
  default: { theme: { extend: { borderRadius: Record<string, string>; boxShadow: Record<string, string> } } };
}).default.theme.extend;
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8');

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src/*.tsx', 'src/ui/*.ts', 'src/automationRuntime/*.ts'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(file => file !== '' && !/\.test\.|\/testing\/|^src\/test\//u.test(file));

/** Every match of `pattern` in component source, as `file: match`, less the allowed ones. */
function strays(pattern: RegExp, allowed: (match: string, file: string) => boolean = () => false): string[] {
  return files.flatMap(file => [...read(file).matchAll(pattern)]
    .map(match => match[0])
    .filter(match => !allowed(match, file))
    .map(match => `${file}: ${match}`));
}

describe('surfaces and chrome', () => {
  it('reads the component tree', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it('gives every shadow name one of three levels', () => {
    const shadows = tailwind.boxShadow;
    const levels = ['var(--elevation-raised)', 'var(--elevation-floating)', 'var(--shadow-dialog)'];
    for (const name of ['raised', 'floating', 'dialog', 'sm', 'DEFAULT', 'md', 'lg', 'xl', '2xl']) {
      expect(levels, name).toContain(shadows[name]);
    }
    expect([shadows.raised, shadows.floating, shadows.dialog]).toEqual(levels);
  });

  it('writes no drop shadow by hand on a container', () => {
    // A drop shadow is an outer layer with a blur of 4 px or more. Rings, glows, the lit edge of a solid button and a pinned footer's upward fade are not.
    expect(strays(/shadow-\[[^\]]*(?<![\w])0_\d+px_(?:[4-9]|\d\d)px[^\]]*\]/gu, match => match.includes('--accent-surface'))).toEqual([]);
    // The dialog level belongs to what takes the page over; an anchored popover is one level down.
    expect(strays(/[^'"`\n]*(?<![\w-])rounded-floating(?![\w-])[^'"`\n]*box-shadow:var\(--shadow-dialog\)[^'"`\n]*/gu)).toEqual([]);
  });

  it('keeps every radius on the scale', () => {
    const radius = tailwind.borderRadius;
    expect(radius).toEqual({
      DEFAULT: 'var(--radius)', md: 'var(--radius)', lg: 'var(--radius)', sm: 'var(--radius-mark)', inner: 'var(--radius-inner)',
      panel: 'var(--radius-panel)', floating: 'var(--radius-floating)', dialog: 'var(--radius-dialog)',
    });
    // 2 and 3 px are corners of drawn glyphs; 4 and 6 px are the mark and inner steps; the swatch's 7 px wraps a 4 px chip in 3 px.
    expect(strays(/(?<![\w-])rounded(?:-[a-z]{1,2})?-(?:\[[\d.]+(?:px|rem)\]|xl|2xl|3xl)(?![\w-])/gu, (match, file) => (
      /\[[2346]px\]$/u.test(match) || (match === 'rounded-[7px]' && file.endsWith('/ColorSwatch.tsx'))
    ))).toEqual([]);
  });

  it('dims the page with the one backdrop', () => {
    // GeometryProgressDialog dims lightly on purpose: the photo stays readable while it is being resized.
    expect(strays(/fixed inset-0[^'"`\n]*bg-black\/\d+[^'"`\n]*/gu, (_, file) => (
      file.endsWith('/GeometryProgressDialog.tsx') || file.endsWith('/AppShell.tsx')
    ))).toEqual([]);
    expect(strays(/fixed inset-0[^'"`\n]*bg-scrim(?![^'"`\n]*backdrop-blur-\[2px\])/gu)).toEqual([]);
  });

  it('uses the type scale', () => {
    // The crop bar's step glyph and the color comparison's specimen are pictures of text, not text.
    expect(strays(/(?<![\w-])text-(?:\[(?!(?:11|12|13|15|20)px\])[\d.]+(?:px|rem)\]|xs|sm|base|lg|xl|[2-9]xl)(?![\w-])/gu, (match, file) => (
      (match === 'text-[14px]' && file.endsWith('/AskCropDraftOverlay.tsx'))
      || (match === 'text-[16px]' && file.endsWith('/CapturedColorComparison.tsx'))
    ))).toEqual([]);
    expect(strays(/[^'"`\n]*uppercase tracking-wide[^'"`\n]*text-muted/gu, match => (
      match.includes('text-[11px]') && (match.includes('font-semibold') || !/font-(?:medium|normal|bold)/u.test(match))
    ))).toEqual([]);
  });

  it('thins neutral dividers on a 2x screen, outside every Tailwind layer, and leaves increased contrast whole', () => {
    const css = read('src/index.css');
    const at = css.indexOf('@media (min-resolution: 2dppx) and (prefers-contrast: no-preference)');
    expect(at).toBeGreaterThan(css.indexOf('@tailwind components;'));
    expect(at).toBeLessThan(css.indexOf('@tailwind utilities;'));
    const block = css.slice(at, css.indexOf('\n}', at));
    expect(block.match(/0\.5px/gu)).toHaveLength(11);
    expect(block).not.toMatch(/danger|warn|accent|success/u);
  });

  it('paints no track behind a scrollbar thumb', () => {
    const css = read('src/index.css');
    expect(css).toMatch(/::-webkit-scrollbar-corner \{\s*background: transparent;/u);
    expect(css).toContain('background: var(--scroll-thumb) padding-box;');
  });
});
