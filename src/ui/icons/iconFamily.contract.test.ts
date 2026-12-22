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

  it('sets the weight once, in screen pixels', () => {
    const css = readFileSync(resolve(ROOT, 'src/index.css'), 'utf8');
    expect(css).toMatch(/\.lucide \{\s*stroke-width: 1\.5px;/u);
    expect(css).toMatch(/\.lucide > \* \{\s*vector-effect: non-scaling-stroke;/u);
  });
});
