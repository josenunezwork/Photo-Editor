import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { adrIndex, promoteAdrDrafts } from './adr-drafts.mjs';

const DAY = '2026-12-22';
let root: string;

const git = (...args: string[]) => execFileSync('git', [
  '-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args,
], { cwd: root, encoding: 'utf8' }).trim();
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const commit = (files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  git('add', '-A');
  git('commit', '-qm', 'work');
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'adr-drafts-'));
  git('init', '-q', '-b', 'main');
  commit({
    'docs/adr/README.md': '# Records\n',
    'docs/adr/0219-draft-adr-land-first.md': '# ADR 0219 — Draft ADR: land first\n',
    'rules.md': 'See ADR 0219 (docs/adr/0219-draft-adr-land-first.md).\n',
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('landing decision records', () => {
  it('lets two lanes land at once without touching a file in common', () => {
    const land = (lane: string) => {
      git('checkout', '-q', '-b', lane, 'main');
      commit({
        [`docs/adr/draft-${lane}.md`]: `# ADR draft — What ${lane} decided\n\nBody of ${lane}.\n`,
        [`src/${lane}.ts`]: `// docs/adr/draft-${lane}.md\n`,
      });
      promoteAdrDrafts(root, DAY);
      git('add', '-A');
      git('commit', '-qm', 'land');
      return git('diff', '--name-only', '--no-renames', 'main', lane).split('\n');
    };
    // Neither landing sees the other's record: both start from the same main.
    const first = land('lane-a');
    const second = land('lane-b');
    expect(first).toEqual([`docs/adr/${DAY}-what-lane-a-decided.md`, 'src/lane-a.ts']);
    expect(first.filter(path => second.includes(path))).toEqual([]);

    git('merge', '-q', '--no-edit', 'lane-a'); // on lane-b; throws on a conflict
    expect(read(`docs/adr/${DAY}-what-lane-a-decided.md`)).toBe('# What lane-a decided\n\nBody of lane-a.\n');
    expect(read('src/lane-a.ts')).toBe(`// docs/adr/${DAY}-what-lane-a-decided.md\n`);
    expect(read('rules.md')).toContain('docs/adr/0219-draft-adr-land-first.md');
    expect(adrIndex(root)).toEqual([
      '0219        land first  (docs/adr/0219-draft-adr-land-first.md)',
      `${DAY}  What lane-a decided  (docs/adr/${DAY}-what-lane-a-decided.md)`,
      `${DAY}  What lane-b decided  (docs/adr/${DAY}-what-lane-b-decided.md)`,
    ]);
  });

  it('keeps both records when two drafts share a title, and the links between them', () => {
    commit({
      'docs/adr/draft-a.md': '# Draft ADR: one rule\n\nSee [b](draft-b.md).\n',
      'docs/adr/draft-b.md': '# Draft ADR (b): one rule\n\nSee [a](draft-a.md).\n',
    });
    promoteAdrDrafts(root, DAY);
    expect(readdirSync(join(root, 'docs/adr')).filter(name => name.startsWith(DAY)))
      .toEqual([`${DAY}-one-rule-b.md`, `${DAY}-one-rule.md`]);
    expect(read(`docs/adr/${DAY}-one-rule.md`)).toBe(`# one rule\n\nSee [b](${DAY}-one-rule-b.md).\n`);
    expect(read(`docs/adr/${DAY}-one-rule-b.md`)).toBe(`# one rule\n\nSee [a](${DAY}-one-rule.md).\n`);
  });
});
