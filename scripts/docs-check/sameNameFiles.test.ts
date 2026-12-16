import { describe, expect, it } from 'vitest';

import { sameNameFailures, sameNameFiles } from './sameNameFiles';

describe('same-name files', () => {
  it('finds names that differ only in .ts/.tsx, only in capitals, or in both', () => {
    expect(sameNameFiles([
      'src/a/rect.test.tsx', 'src/a/rect.test.ts',
      'src/b/askNext.test.ts', 'src/b/AskNext.test.tsx',
      'src/c/types.d.ts', 'src/c/types.ts',
      'docs/Guide.md', 'docs/guide.md',
    ])).toEqual([
      ['src/a/rect.test.ts', 'src/a/rect.test.tsx'],
      ['src/b/AskNext.test.tsx', 'src/b/askNext.test.ts'],
      ['src/c/types.d.ts', 'src/c/types.ts'],
      ['docs/Guide.md', 'docs/guide.md'],
    ]);
  });

  it('leaves a source beside its test, other folders and a script beside its .mjs launcher alone', () => {
    expect(sameNameFailures([
      'src/a/rect.ts', 'src/a/rect.test.ts', 'src/a/rect.view.test.tsx', 'src/b/rect.ts',
      'scripts/cli.mjs', 'scripts/cli.ts', 'src/a/icon.svg', 'src/a/icon.png',
    ])).toEqual([]);
  });

  it('names both files in the failure', () => {
    expect(sameNameFailures(['src/a/rect.test.ts', 'src/a/rect.test.tsx']).join('\n'))
      .toContain('src/a/rect.test.ts and src/a/rect.test.tsx');
  });
});
