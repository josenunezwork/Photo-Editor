import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync('src/index.css', 'utf8');
const rule = (selector: string) => {
  const start = CSS.indexOf(selector + ' {');
  expect(start, selector).toBeGreaterThan(-1);
  return CSS.slice(start, CSS.indexOf('}', start));
};

describe('the photo focus ring with Ask open', () => {
  // Esc under Ask hands focus to the photo; the 2 px frame round the whole canvas then stayed until the next press.
  it('is a one-pixel hairline under Ask, and the editor keeps its 2 px ring elsewhere', () => {
    expect(rule("[data-ask-stage='true'] #canvas-workspace:focus-visible::after")).toContain('box-shadow: inset 0 0 0 1px var(--text-on-canvas), inset 0 0 0 2px var(--bg-canvas);');
    expect(rule('#canvas-workspace:focus-visible::after')).toContain('inset 0 0 0 2px var(--text-on-canvas), inset 0 0 0 3px var(--bg-canvas)');
  });
});
