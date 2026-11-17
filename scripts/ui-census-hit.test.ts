// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Exercise the browser probe's closure with a controlled hit-test result. A DOM-only
// runner cannot reproduce an overflow ancestor's real elementFromPoint result.
const source = readFileSync(resolve(process.cwd(), 'scripts/ui-census.mjs'), 'utf8');
const hitSource = source.slice(source.indexOf('  const hit = (el) => {'), source.indexOf('  const effBg = (el) => {'));
const createHit = new Function('document', 'innerWidth', 'innerHeight', `${hitSource}\nreturn hit;`) as (
  document: { elementFromPoint: () => Element | null }, width: number, height: number,
) => (element: HTMLElement) => boolean;

afterEach(() => { document.body.replaceChildren(); });

describe('UI census target hit testing', () => {
  function fixture() {
    const viewport = document.createElement('div');
    const target = document.createElement('button');
    const icon = document.createElement('span');
    target.append(icon);
    viewport.append(target);
    document.body.append(viewport);
    target.getBoundingClientRect = () => new DOMRect(100, 150, 32, 32);
    return { viewport, target, icon };
  }

  it('excludes a scrolled-away row control when its center hits the scroll host', () => {
    const { viewport, target } = fixture();
    const hit = createHit({ elementFromPoint: () => viewport }, 1280, 560);
    expect(hit(target)).toBe(false);
  });

  it('retains an exposed control and the icon it contains', () => {
    const { target, icon } = fixture();
    expect(createHit({ elementFromPoint: () => target }, 1280, 560)(target)).toBe(true);
    expect(createHit({ elementFromPoint: () => icon }, 1280, 560)(target)).toBe(true);
  });

  it('excludes controls covered by another surface or outside the document', () => {
    const { target } = fixture();
    const overlay = document.createElement('div');
    document.body.append(overlay);
    expect(createHit({ elementFromPoint: () => overlay }, 1280, 560)(target)).toBe(false);
    expect(createHit({ elementFromPoint: () => null }, 1280, 560)(target)).toBe(false);
  });
});
