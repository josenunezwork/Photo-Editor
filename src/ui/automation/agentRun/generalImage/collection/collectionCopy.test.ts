import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLLECTION_COPY } from './collectionCopy';

describe('collectionCopy plurals', () => {
  it('spells the census counts with real plurals', () => {
    expect(COLLECTION_COPY.censusCounts(12, 10, 2, 0)).toBe(
      '12 entries · 10 eligible photos · 2 unsupported entries · 0 duplicate entries within the census',
    );
  });

  it('has no countNoun call with an irregular singular and no explicit plural', () => {
    const files = globSync('src/ui/automation/**/*{Copy,copy}.ts');
    expect(files.length).toBeGreaterThan(0);
    const bad: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const m of source.matchAll(/countNoun\(\s*[^,()]+,\s*'([^']*)'\s*\)/g)) {
        if (/([^aeiou]y|s|x|ch|sh)$/.test(m[1])) bad.push(`${file}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
