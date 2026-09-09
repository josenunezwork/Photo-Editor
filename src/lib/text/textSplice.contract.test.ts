import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./textSplice.ts', import.meta.url), 'utf8');
const resolvedOutputRuns = source.slice(source.indexOf('function resolvedOutputRuns'), source.indexOf('function rebasedParagraphs'));
const outputGraphemes = source.slice(source.indexOf('function outputGraphemes'), source.indexOf('function firstOldOffsetInOutputRange'));

describe('textSplice provenance sweep contract', () => {
  it('segments each input once and advances through old graphemes monotonically', () => {
    expect(resolvedOutputRuns.match(/graphemeStarts\(oldContent\)/g)).toHaveLength(1);
    expect(resolvedOutputRuns).toContain('for (const range of outputGraphemes(content))');
    expect(resolvedOutputRuns).toContain('while (oldGraphemeIndex + 1 < oldStarts.length');
    expect(resolvedOutputRuns).not.toContain('graphemeStartAt');
    expect(outputGraphemes.match(/graphemeStarts\(content\)/g)).toHaveLength(1);
  });
});
