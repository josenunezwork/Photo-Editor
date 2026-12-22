// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Spot, type SpotName } from './Spot';
import SpotArt from './spots-lazy/spotArt';

const ROOT = resolve(import.meta.dirname, '../../..');
const read = (file: string): string => readFileSync(resolve(ROOT, file), 'utf8');
const NAMES = [...(/export type SpotName =([^;]*);/.exec(read('src/ui/primitives/Spot.tsx'))?.[1] ?? '').matchAll(/'(\w+)'/g)].map(match => match[1] as SpotName);

afterEach(cleanup);

describe('spot illustrations', () => {
  it.each(NAMES)('%s is still line art in the text colour, with nothing for assistive technology', (name) => {
    const { container } = render(<SpotArt name={name} size={96} />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('stroke-width')).toBe('1.5');
    for (const part of svg.querySelectorAll('[fill]')) expect(part.getAttribute('fill')).toBe('currentColor');
    expect(svg.querySelector('linearGradient, radialGradient, filter, image, text, title')).toBeNull();
    // Each one shows something arriving, and only through the shared classes, which have a reduced-motion form.
    expect(svg.querySelector('.mo-reveal')).not.toBeNull();
    expect(svg.querySelector('animate, animateTransform')).toBeNull();
  });

  it('keeps one line weight at every size', () => {
    for (const size of [120, 96, 72, 64] as const) {
      const { container } = render(<SpotArt name="photoSet" size={size} />);
      expect(Number(container.querySelector('svg')!.getAttribute('stroke-width')) * size / 96).toBeCloseTo(1.5, 1);
      cleanup();
    }
  });

  it('holds its space before the drawing loads and hides it from assistive technology', async () => {
    const { container } = render(<Spot name="layers" size={72} />);
    const seat = container.querySelector<HTMLElement>('[data-spot="layers"]')!;
    expect([seat.style.width, seat.style.height, seat.getAttribute('aria-hidden')]).toEqual(['72px', '54px', 'true']);
    await expect.poll(() => seat.querySelector('svg')).not.toBeNull();
  });
});

describe('the one shape of an empty moment', () => {
  const sources = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src/ui/*.tsx'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n').filter(file => file && !file.endsWith('.test.tsx'));

  it('loads the drawings on demand, from one place', () => {
    const importers = sources.filter(file => read(file).includes('spots-lazy/'));
    expect(importers).toEqual(['src/ui/primitives/Spot.tsx']);
    expect(read(importers[0]!)).not.toMatch(/^import [^\n]*spots-lazy/m);
  });

  it('leaves no empty state with a stock icon, except a warning, an unreadable list and the short dock panels', () => {
    const withIcon = sources.flatMap(file => [...read(file).matchAll(/<(?:DialogEmptyState|DockPanelEmpty)\b[^>]*?\bicon[=:]\s*\{?\s*(\w+)/g)].map(match => `${file.split('/').pop()!} ${match[1]!}`));
    expect(withIcon.sort()).toEqual([
      'ChannelsPanel.tsx Blend', 'HotFolderPanel.tsx TriangleAlert', 'NavigatorPanel.tsx Map', 'ScheduleRunDialog.tsx TriangleAlert',
      'ScopesPanel.tsx Activity', 'ScopesPanel.tsx Activity',
    ]);
  });
});
