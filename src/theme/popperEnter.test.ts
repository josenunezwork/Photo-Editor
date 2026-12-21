import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');

describe('anchored popper enter and exit', () => {
  it('gives every popper without its own animate-* class the shared pop keyframes from its anchor corner', () => {
    expect(css).toMatch(/\[data-side\]\[data-state='open'\]:not\(\[class\*='animate-'\]\)\s*\{[^}]*animation: pop-in var\(--motion-fast\) var\(--ease-out\);[^}]*transform-origin: var\(--radix-popper-transform-origin\);/u);
    expect(css).toMatch(/\[data-side\]\[data-state='closed'\]:not\(\[class\*='animate-'\]\)\s*\{[^}]*animation: pop-out var\(--motion-fast\) var\(--ease-in\);[^}]*transform-origin: var\(--radix-popper-transform-origin\);/u);
  });
});
