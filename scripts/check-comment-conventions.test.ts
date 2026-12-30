import { describe, expect, it } from 'vitest';
import { collectCommentViolations, commentTextByLine, deletedDirectiveViolations } from './check-comment-conventions';

const ctx = {
  exists: (p: string) => p === 'src/real.ts' || p === 'docs/README.md',
  scripts: new Set(['verify', 'comments:check']),
};
const check = (source: string) => collectCommentViolations([{ file: 'src/fixture.ts', source }], ctx, {});

describe('commentTextByLine', () => {
  it('reads only comment text, ignoring string literals', () => {
    expect(commentTextByLine("const s = 'src/missing.ts';\nconst x = 1; // real\n/* a\nb */\n")).toEqual(['', '// real', '/* a', 'b */', '']);
  });
});

describe('eslint-disable reasons', () => {
  it('requires a reason on disable directives and ignores prose or strings', () => {
    expect(check('// eslint-disable-next-line no-console\nconsole.log(1);')).toHaveLength(1);
    expect(check('console.log(1); // eslint-disable-line no-console')).toHaveLength(1);
    expect(check('/* eslint-disable */\nconst a = 1;')).toHaveLength(1);
    expect(check('// eslint-disable-next-line no-console -- CLI output\nconsole.log(1);')).toEqual([]);
    expect(check('// eslint-enable no-console\nconst s = "// eslint-disable-next-line x";')).toEqual([]);
  });

  it('fails when a directive or reason is deleted while its covered line stays', () => {
    const before = '// eslint-disable-next-line no-console -- CLI output\nconsole.log(a);\n';
    expect(deletedDirectiveViolations('src/f.ts', before, 'console.log(a);\n')).toHaveLength(1);
    expect(deletedDirectiveViolations('src/f.ts', before, '// eslint-disable-next-line no-console\nconsole.log(a);\n')).toHaveLength(1);
    expect(deletedDirectiveViolations('src/f.ts', before, 'logger(a);\n')).toEqual([]);
    expect(deletedDirectiveViolations('src/f.ts', before, `x();\n${before}`)).toEqual([]);
  });
});

describe('missing references in comments', () => {
  it('flags missing repo paths, alias paths, /tmp paths and unknown npm scripts', () => {
    expect(check('// see src/gone.ts\nconst a = 1;')[0]?.rule).toContain('src/gone.ts');
    expect(check('// see @/gone.ts\nconst a = 1;')[0]?.rule).toContain('@/gone.ts');
    expect(check('// output in /tmp/out.json\nconst a = 1;')[0]?.rule).toContain('/tmp/out.json');
    expect(check('// run npm run nope:check\nconst a = 1;')[0]?.rule).toContain('npm run nope:check');
  });

  it('allows existing files, known scripts and non-comment strings', () => {
    expect(check('// see src/real.ts, @/real.ts, docs/README.md, npm run verify\nconst s = "src/gone.ts /tmp/x npm run nope";')).toEqual([]);
  });
});
