// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LucideIcon } from 'lucide-react';
import { describe, expect, it } from 'vitest';

import * as more from './moreIcons';
import * as startup from './startupIcons';
import * as tool from './toolIcons';

const ROOT = resolve(import.meta.dirname, '../../..');
const DRAWN: Readonly<Record<string, LucideIcon>> = { ...more, ...startup, ...tool };

/** Library drawings that repeat another icon's meaning, and the one to use. */
const USE_INSTEAD: Readonly<Record<string, string>> = {
  ArrowRightLeft: 'ArrowLeftRight', Clock3: 'Clock', FilePlus: 'FilePlus2', FlipHorizontal2: 'FlipHorizontal', Layers3: 'Layers',
  LockKeyhole: 'Lock', Paintbrush: 'Brush', SquareArrowOutUpRight: 'ExternalLink', Unlink: 'Unlink2', UserRoundCog: 'UserCog',
};

function libraryImports(): readonly (readonly [file: string, name: string])[] {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n').filter(file => /\.tsx?$/u.test(file) && !/\.test\.tsx?$/u.test(file));
  return files.flatMap((file) => {
    let source: string;
    try { source = readFileSync(resolve(ROOT, file), 'utf8'); } catch { return []; }
    if (!source.includes('lucide-react')) return [];
    return [...source.matchAll(/import\s*\{([^}]*)\}\s*from 'lucide-react'/gu)].flatMap(([, names = '']) => names.split(',')
      .map(name => name.trim().split(/\s+as\s+/u)[0]!).filter(Boolean).map(name => [file, name] as const));
  });
}

describe('the icon family', () => {
  it('uses one drawing per meaning', () => {
    const imports = libraryImports();
    expect(imports.length).toBeGreaterThan(200);
    const wrong = imports.flatMap(([file, name]) => (
      name in DRAWN ? [`${file}: import ${name} from src/ui/icons`]
        : name in USE_INSTEAD ? [`${file}: use ${USE_INSTEAD[name]!} instead of ${name}`] : []));
    expect(wrong).toEqual([]);
  });

  it('draws every own icon on the 16-unit grid, in the caller\'s color, with the class the weight rule reads', () => {
    const drawings = Object.entries(DRAWN).map(([name, Icon]) => {
      const svg = renderToStaticMarkup(createElement(Icon, { className: 'h-4 w-4', 'aria-hidden': true, strokeWidth: 3 }));
      expect(svg, name).toMatch(/^<svg [^>]*viewBox="0 0 16 16"[^>]*stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/u);
      expect(svg, name).toMatch(/class="lucide lucide-[\w-]+ h-4 w-4"/u);
      for (const [, paint] of svg.matchAll(/(?:fill|stroke)="([^"]*)"/gu)) expect(['none', 'currentColor'], name).toContain(paint);
      return svg.slice(svg.indexOf('>') + 1);
    });
    expect(new Set(drawings).size).toBe(drawings.length);
  });

  it('weighs an icon by the size it is drawn at, however that size is set', () => {
    const css = readFileSync(resolve(ROOT, 'src/index.css'), 'utf8');
    // jsdom cannot match an escaped class such as `h-2\\.5`, so both sides write the dot as `_`.
    const rule = (weight: string) => css.match(new RegExp(`(\\.lucide:is\\([^{]*) \\{\\s*stroke-width: ${weight.replace('.', '\\.')}px;`, 'u'))?.[1]?.trim().replaceAll('\\.', '_') ?? '';
    const thin = rule('1.25');
    const thick = rule('1.75');
    // Not only the sizes in use today: the next one must not fall back to the wrong line.
    const weigh = (width: number, className = ''): string => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', `lucide lucide-switch-camera${className && ` ${className.replaceAll('.', '_')}`}`);
      svg.setAttribute('width', String(width));
      return svg.matches(thick) ? '1.75' : svg.matches(thin) ? '1.25' : '1.5';
    };
    const want = (px: number) => (px <= 12 ? '1.25' : px >= 24 ? '1.75' : '1.5');
    for (const px of [10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64]) expect(weigh(px), `size={${String(px)}}`).toBe(want(px));
    for (const step of [2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 12, 16]) {
      expect(weigh(24, `h-${String(step)} w-${String(step)}`), `h-${String(step)}`).toBe(want(step * 4));
      expect(weigh(24, `shrink-0 size-${String(step)}`), `size-${String(step)}`).toBe(want(step * 4));
    }
  });

  it('sets the weight once, in screen pixels', () => {
    const css = readFileSync(resolve(ROOT, 'src/index.css'), 'utf8');
    expect(css).toMatch(/\.lucide \{\s*stroke-width: 1\.5px;/u);
    expect(css).toMatch(/\.lucide > \* \{\s*vector-effect: non-scaling-stroke;/u);
  });
});
