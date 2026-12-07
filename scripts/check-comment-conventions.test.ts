import { describe, expect, it } from 'vitest';

import {
  type CommentRule,
  CITATION_BACKLOG,
  DIRECTIVE_REASON_BACKLOG,
  collectDeletedDirectives,
  deletedDirectiveViolations,
  directiveReasonViolations,
  buildRules,
  MECHANICAL_VOCABULARY,
  ORPHANED_JSDOC_BACKLOG,
  ROUND_TAG_PATTERN,
  collectCommentViolations,
  commentTextByLine,
  orphanedJsDocViolations,
  readGlossarySource,
  readScannedFiles,
  undefinedVocabulary,
} from './check-comment-conventions';

const GLOSSARY = readGlossarySource();

/**
 * The shipped rules with their backlogs emptied. A backlog is keyed by real
 * repository path, so running the shipped maps against a one-file fixture would
 * report every recorded site as "cleared" — the ratchet's other direction,
 * correctly, and useless here. The repository's own backlogs are exercised by
 * the last describe block, against the real tree.
 */
const FIXTURE_RULES: CommentRule[] = buildRules().map((rule) => ({ ...rule, backlog: {} }));

function violations(source: string, glossary = GLOSSARY): ReturnType<typeof collectCommentViolations> {
  return collectCommentViolations([{ file: 'src/fixture.ts', source }], glossary, FIXTURE_RULES);
}

function rules(source: string): string[] {
  return violations(source).map((violation) => violation.rule.slice(0, 6));
}

describe('comment text extraction', () => {
  it('reads comments and never code or string literals', () => {
    const source = [
      "const url = 'https://example.com/a.ts:12';",
      'const value = 1; // fixture.ts:99',
      '/* block fixture.ts:5 */',
      'const template = `a // b`;',
    ].join('\n');
    expect(commentTextByLine(source)).toEqual([
      '',
      '// fixture.ts:99',
      '/* block fixture.ts:5 */',
      '',
    ]);
  });

  it('carries a block comment across lines', () => {
    expect(commentTextByLine('/**\n * a.ts:1\n */\nconst x = 1;')).toEqual([
      '/**',
      ' * a.ts:1',
      ' */',
      '',
    ]);
  });
});

describe('rule 1 — file:line citations in comments', () => {
  it('flags a citation and leaves a bare filename alone', () => {
    expect(rules('// see editorStore.ts:4285 for the shape\nconst a = 1;')).toEqual(['rule 1']);
    expect(rules('// see editorStore.ts for the shape\nconst a = 1;')).toEqual([]);
    expect(rules('// see AGENTS.md § 2.1 (Session hygiene)\nconst a = 1;')).toEqual([]);
  });

  it('does not read a path inside a string literal', () => {
    expect(rules("const pin = 'src/model/Layer.ts:1351';")).toEqual([]);
  });

  it('never asks an author to edit an eslint-disable reason', () => {
    expect(rules('// eslint-disable-next-line no-restricted-syntax -- mirrors Layer.ts:12\nconst a = 1;'))
      .toEqual([]);
  });
});

describe('rule 2 — scratch paths in comments', () => {
  it('flags /tmp and /private/tmp', () => {
    expect(rules('// evidence in /tmp/run-3/output.json\nconst a = 1;')).toEqual(['rule 2']);
    expect(rules('// evidence in /private/tmp/run-3/output.json\nconst a = 1;')).toEqual(['rule 2']);
  });

  it('leaves a repository path alone', () => {
    expect(rules('// evidence in docs/plan/17-comment-audit-2026-09-16.md\nconst a = 1;')).toEqual([]);
  });
});

describe('rule 3 — orphaned JSDoc', () => {
  it('flags a block whose next line opens another block', () => {
    const source = '/** A. */\n/** B. */\nexport const b = 1;\n';
    expect(orphanedJsDocViolations('src/fixture.ts', source).map((v) => v.line)).toEqual([1]);
  });

  it('flags a multi-line block stacked on the next one', () => {
    const source = '/**\n * A.\n */\n/**\n * B.\n */\nexport const b = 1;\n';
    expect(orphanedJsDocViolations('src/fixture.ts', source).map((v) => v.line)).toEqual([1]);
  });

  it('leaves a module header separated by a blank line alone', () => {
    const source = '/**\n * Module header.\n */\n\n/** B. */\nexport const b = 1;\n';
    expect(orphanedJsDocViolations('src/fixture.ts', source)).toEqual([]);
  });

  it('leaves a documented declaration alone', () => {
    expect(orphanedJsDocViolations('src/fixture.ts', '/** A. */\nexport const a = 1;\n')).toEqual([]);
  });
});

describe('rule 4 — a bare round tag as the whole comment', () => {
  it('flags the bare forms', () => {
    expect(rules('  // IMP15 lane H\nconst a = 1;')).toEqual(['rule 4']);
    expect(rules('// CR7a\nconst a = 1;')).toEqual(['rule 4']);
  });

  /**
   * Widening this rule to inline prefixes would delete two test anchors —
   * `CanvasView.tsx`'s `CR1 — ends the active speculative frame` is a
   * `source.indexOf` marker in `transientResourcePlaneWiring.contract.test.ts`.
   * The spec states the ban; this pins it.
   */
  it('never matches an inline tag prefix', () => {
    expect(ROUND_TAG_PATTERN.test('// CR1 — ends the active speculative frame')).toBe(false);
    expect(rules('// CR1 — ends the active speculative frame\nconst a = 1;')).toEqual([]);
    expect(rules('// CR7_MUTATION_GUARD_SELECTION\nconst a = 1;')).toEqual([]);
  });
});

describe('rule 5 — defect narration in the present perfect', () => {
  it('flags the narrated forms', () => {
    expect(rules('// The panel has been rendering twice since the split.\nconst a = 1;')).toEqual(['rule 5']);
    expect(rules('// Before IMP30 the placeholder was the only label.\nconst a = 1;')).toEqual(['rule 5']);
    expect(rules('// This is not where it used to be.\nconst a = 1;')).toEqual(['rule 5']);
  });

  it('leaves a present-tense statement of the same mechanism alone', () => {
    expect(rules('// The panel renders once: the memo is keyed by revision.\nconst a = 1;')).toEqual([]);
  });
});

describe('rule 6 — house vocabulary without a glossary row', () => {
  it('is silent while every mechanical term has its row', () => {
    expect(undefinedVocabulary(GLOSSARY)).toEqual([]);
    expect(rules('// The fence refuses a stale revision; the lease is revoked.\nconst a = 1;')).toEqual([]);
  });

  it('flags every comment use of a term whose row was deleted', () => {
    const withoutFence = GLOSSARY.split('\n')
      .filter((line) => !line.startsWith('| Fence |'))
      .join('\n');
    expect(undefinedVocabulary(withoutFence)).toEqual(['fence']);
    expect(rules('// The fence refuses a stale revision.\nconst a = 1;')).toEqual([]);
    expect(
      violations('// The fence refuses a stale revision.\nconst a = 1;', withoutFence).map((v) => v.rule.slice(0, 6)),
    ).toEqual(['rule 6']);
  });

  it('refuses a glossary that lost the section entirely', () => {
    expect(() => undefinedVocabulary('# Glossary\n\n## Editor vocabulary\n')).toThrow(/Mechanical vocabulary/u);
    expect(MECHANICAL_VOCABULARY).toHaveLength(11);
  });
});

describe('rule 7 — eslint-disable directives carry a reason', () => {
  it('flags a bare directive of every disable form', () => {
    expect(rules('// eslint-disable-next-line no-console\nconsole.log(1);')).toEqual(['rule 7']);
    expect(rules('console.log(1); // eslint-disable-line no-console')).toEqual(['rule 7']);
    expect(rules('/* eslint-disable */\nconst a = 1;')).toEqual(['rule 7']);
  });

  it('accepts a directive with its reason, and reads only directives', () => {
    expect(rules('// eslint-disable-next-line no-console -- the CLI prints\nconsole.log(1);')).toEqual([]);
    expect(rules('// eslint-enable no-console\nconst a = 1;')).toEqual([]);
    expect(rules('// IMP58 removed an `eslint-disable-next-line x` that sat here\nconst a = 1;')).toEqual([]);
    expect(rules("const s = '// eslint-disable-next-line x';")).toEqual([]);
  });

  it('reports the directive line through the scan function', () => {
    const found = directiveReasonViolations('src/fixture.ts', 'const a = 1;\n// eslint-disable-next-line x\nb();\n');
    expect(found.map((v) => v.line)).toEqual([2]);
  });
});

describe('rule 8 — a deleted directive whose code line remains', () => {
  const before = 'const a = 1;\n// eslint-disable-next-line no-console -- the CLI prints\nconsole.log(a);\n';

  it('fails when the directive goes and the covered line stays unchanged', () => {
    const found = deletedDirectiveViolations('src/f.ts', before, 'const a = 1;\nconsole.log(a);\n');
    expect(found.map((v) => [v.line, v.rule.slice(0, 6)])).toEqual([[2, 'rule 8']]);
  });

  it('also fails for a bare directive, so rule 7 cannot be dodged by deleting', () => {
    const bare = 'x();\n// eslint-disable-next-line no-console\nconsole.log(a);\n';
    expect(deletedDirectiveViolations('src/f.ts', bare, 'x();\nconsole.log(a);\n')).toHaveLength(1);
  });

  it('allows a fix of the covered line, removal of the code, and a moved block', () => {
    expect(deletedDirectiveViolations('src/f.ts', before, 'const a = 1;\nlogger(a);\n')).toEqual([]);
    expect(deletedDirectiveViolations('src/f.ts', before, 'const a = 1;\n')).toEqual([]);
    expect(deletedDirectiveViolations('src/f.ts', before, `y();\n${before}`)).toEqual([]);
    expect(deletedDirectiveViolations('src/f.ts', before, before)).toEqual([]);
  });

  it('counts duplicates: one of two identical directives deleted fails', () => {
    const twice = `${before}${before}`;
    expect(deletedDirectiveViolations('src/f.ts', twice, before)).toHaveLength(1);
  });

  it('reads only scanned non-test sources', () => {
    const change = { before, after: 'console.log(a);\n' };
    expect(collectDeletedDirectives([{ file: 'src/f.ts', ...change }])).toHaveLength(1);
    expect(collectDeletedDirectives([{ file: 'src/f.test.ts', ...change }, { file: 'README.md', ...change }])).toEqual([]);
  });
});

describe('the two-way backlog ratchet', () => {
  const rule1Only = [{
    id: 1,
    rule: 'rule 1 — fixture',
    pattern: /\b[\w./-]+\.(?:ts|tsx|mjs|js)#?:\d+/,
    backlog: { 'src/fixture.ts': 1 },
  }];

  it('allows exactly the recorded count', () => {
    const source = '// a.ts:1\nconst a = 1;\n';
    expect(collectCommentViolations([{ file: 'src/fixture.ts', source }], GLOSSARY, rule1Only)).toEqual([]);
  });

  it('fails when a file rises above its entry', () => {
    const source = '// a.ts:1\n// b.ts:2\nconst a = 1;\n';
    const found = collectCommentViolations([{ file: 'src/fixture.ts', source }], GLOSSARY, rule1Only);
    expect(found).toHaveLength(1);
    expect(found[0]?.line).toBe(2);
  });

  it('fails when a file falls below its entry until the entry is lowered', () => {
    const found = collectCommentViolations(
      [{ file: 'src/fixture.ts', source: 'const a = 1;\n' }],
      GLOSSARY,
      rule1Only,
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.rule).toMatch(/records 1 site\(s\) here and only 0 remain/u);
  });

  it('fails a file that carries a hit and is absent from the backlog', () => {
    const found = collectCommentViolations(
      [{ file: 'src/other.ts', source: '// a.ts:1\nconst a = 1;\n' }],
      GLOSSARY,
      rule1Only,
    );
    expect(found.map((v) => v.file)).toEqual(['src/fixture.ts', 'src/other.ts']);
  });
});

describe('the repository', () => {
  it('is clean under every rule with the backlogs it ships', () => {
    expect(collectCommentViolations(readScannedFiles(), GLOSSARY)).toEqual([]);
  });

  it('records a backlog only for files that exist', () => {
    const scanned = new Set(readScannedFiles().map(({ file }) => file));
    for (const file of [...Object.keys(CITATION_BACKLOG), ...Object.keys(ORPHANED_JSDOC_BACKLOG), ...Object.keys(DIRECTIVE_REASON_BACKLOG)]) {
      expect(scanned.has(file), file).toBe(true);
    }
  });
});
