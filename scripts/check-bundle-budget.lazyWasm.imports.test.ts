import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('check-bundle-budget.lazyWasm.test.ts imports', () => {
  it('reaches src/ through the @/ alias, never a parent-relative specifier (lint:imports)', () => {
    const source = readFileSync(new URL('./check-bundle-budget.lazyWasm.test.ts', import.meta.url), 'utf8');
    expect(source.match(/['"]\.\.\/src\/[^'"]*['"]/gu) ?? []).toEqual([]);
  });
});
