import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adrSlug, adrTitle, promoteAdrDrafts, syncAdrIndex } from './adr-drafts.mjs';

const INDEX = `# Architecture decision records

Intro prose stays.

## Records

| # | Decision |
|---|---|
| 0001 | [First decision](0001-first.md) |
| 0003 | [Third decision](0003-third.md) — draft |
`;

let root: string;
const write = (path: string, text: string) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'adr-drafts-'));
  git('init', '-q');
  write('docs/adr/README.md', INDEX);
  write('docs/adr/0001-first.md', '# 1. First decision\n');
  write('docs/adr/0003-third.md', '# ADR 0003 — Third decision\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('ADR titles and slugs', () => {
  it('strips numbering and draft prefixes and makes a bounded kebab slug', () => {
    expect(adrTitle('# ADR 0188 — Studio Shadows on Clipped White Floors\n\nBody')).toBe('Studio Shadows on Clipped White Floors');
    expect(adrTitle('# 1. Supabase Postgres for the hosted control plane\n')).toBe('Supabase Postgres for the hosted control plane');
    expect(adrTitle('# ADR draft — Keep halos bounded\n')).toBe('Keep halos bounded');
    expect(adrTitle('# ADR XXXX: Keep halos bounded\n')).toBe('Keep halos bounded');
    expect(adrTitle('No heading here')).toBeNull();
    expect(adrSlug('Centre Products Above Kept Corner Logos!')).toBe('centre-products-above-kept-corner-logos');
    expect(adrSlug('A'.repeat(10) + ' ' + 'word '.repeat(20)).length).toBeLessThanOrEqual(60);
    expect(adrSlug('A'.repeat(10) + ' ' + 'word '.repeat(20))).not.toMatch(/-$/u);
  });
});

describe('promoting ADR drafts at landing', () => {
  it('numbers drafts after the highest file or index number, renames, retitles, rewrites links and indexes them', () => {
    write('docs/adr/draft-lanez.md', '# ADR draft — Zebra lane decision\n\nBody.\n');
    write('docs/adr/draft-lanea.md', '# Alpha lane decision\n\nBody.\n');
    write('PLAN.md', 'See [the decision](docs/adr/draft-lanea.md) and docs/adr/draft-lanez.md.\n');
    git('add', '-A');
    const result = promoteAdrDrafts(root);
    expect(result.promoted).toEqual([
      { draft: 'draft-lanea.md', file: '0004-alpha-lane-decision.md', number: '0004' },
      { draft: 'draft-lanez.md', file: '0005-zebra-lane-decision.md', number: '0005' },
    ]);
    expect(existsSync(join(root, 'docs/adr/draft-lanea.md'))).toBe(false);
    expect(read('docs/adr/0004-alpha-lane-decision.md')).toBe('# ADR 0004 — Alpha lane decision\n\nBody.\n');
    expect(read('docs/adr/0005-zebra-lane-decision.md').split('\n')[0]).toBe('# ADR 0005 — Zebra lane decision');
    expect(read('PLAN.md')).toBe('See [the decision](docs/adr/0004-alpha-lane-decision.md) and docs/adr/0005-zebra-lane-decision.md.\n');
    const index = read('docs/adr/README.md');
    expect(index).toContain('| 0003 | [Third decision](0003-third.md) — draft |\n| 0004 | [Alpha lane decision](0004-alpha-lane-decision.md) |\n| 0005 | [Zebra lane decision](0005-zebra-lane-decision.md) |\n');
    expect(index.startsWith('# Architecture decision records\n\nIntro prose stays.')).toBe(true);
  });

  it('respects a number reserved in the index even when its file is missing', () => {
    write('docs/adr/README.md', INDEX + '| 0009 | Reserved, not minted |\n');
    write('docs/adr/draft-x.md', '# X\n');
    expect(promoteAdrDrafts(root).promoted[0]!.number).toBe('0010');
  });

  it('refuses to mint a number past 9999, which the four-digit file pattern cannot index', () => {
    write('docs/adr/README.md', INDEX + '| 9999 | Claimed by hand |\n');
    write('docs/adr/draft-x.md', '# X\n');
    expect(() => promoteAdrDrafts(root)).toThrow('past 9999');
    expect(existsSync(join(root, 'docs/adr/draft-x.md'))).toBe(true);
  });

  it('refuses a draft with no title and leaves the tree untouched', () => {
    write('docs/adr/draft-bad.md', 'no heading\n');
    expect(() => promoteAdrDrafts(root)).toThrow('draft-bad.md has no "# " title');
    expect(existsSync(join(root, 'docs/adr/draft-bad.md'))).toBe(true);
    expect(read('docs/adr/README.md')).toBe(INDEX);
  });

  it('is a no-op without drafts or missing rows', () => {
    expect(promoteAdrDrafts(root)).toEqual({ promoted: [], indexed: [], duplicates: [] });
    expect(read('docs/adr/README.md')).toBe(INDEX);
  });
});

describe('regenerating the ADR index', () => {
  it('adds rows for numbered records a lane added without a row, in number order, and reports duplicate numbers', () => {
    write('docs/adr/0002-second.md', '# ADR 0002 — Second decision\n');
    write('docs/adr/0003-other-third.md', '# ADR 0003 — Another third\n');
    const result = syncAdrIndex(root);
    expect(result.indexed).toEqual(['0002-second.md', '0003-other-third.md']);
    expect(result.duplicates).toEqual(['0003']);
    expect(read('docs/adr/README.md')).toContain('| 0001 | [First decision](0001-first.md) |\n| 0002 | [Second decision](0002-second.md) |\n| 0003 | [Third decision](0003-third.md) — draft |\n| 0003 | [Another third](0003-other-third.md) |\n');
    expect(syncAdrIndex(root).indexed).toEqual([]);
  });
});

describe('command line', () => {
  it('runs from a repository root and prints what it promoted', () => {
    write('docs/adr/draft-cli.md', '# CLI decision\n');
    git('add', '-A');
    const script = resolve(import.meta.dirname, 'adr-drafts.mjs');
    const run = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain('ADR draft-cli.md -> 0004-cli-decision.md');
    expect(existsSync(join(root, 'docs/adr/0004-cli-decision.md'))).toBe(true);
  });
});
