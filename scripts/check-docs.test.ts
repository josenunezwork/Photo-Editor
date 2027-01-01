import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';
import { promoteAdrDrafts } from './adr-drafts.mjs';

import {
  MAINTAINED_ROOT_GUIDES,
  checkMarkdownReferences,
  markdownFiles,
} from './check-docs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, readdir: vi.fn(fs.readdir) };
});

describe('Markdown link-check inventory', () => {
  it('rejects local photo fixture links before checking path components', async () => {
    const fixtureRoot = await mkdtemp(join(tmpdir(), 'gimpshop-doc-link-'));
    try {
      const photos = join(fixtureRoot, 'tests/fixtures/photos');
      await mkdir(join(photos, 'heldout'), { recursive: true });
      await writeFile(join(photos, 'heldout/synthetic.jpg'), '');

      vi.mocked(readdir).mockClear();
      const result = await checkMarkdownReferences(fixtureRoot, 'AGENTS.md',
        '[fixture](tests/fixtures/photos/heldout/synthetic.jpg)').catch((error: unknown) => error);
      expect(vi.mocked(readdir)).not.toHaveBeenCalled();
      expect(result).toEqual(new Error('Documentation target points inside local photo fixtures.'));
    } finally {
      await rm(fixtureRoot, { force: true, recursive: true });
    }
  });

  it('includes every maintained root guide in the link-checked inventory', () => {
    expect(MAINTAINED_ROOT_GUIDES).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
      'GIMP_ALGORITHMS.md',
      'PLAN.md',
      'README.md',
    ]);
    for (const file of [...MAINTAINED_ROOT_GUIDES, '.codex/README.md', 'scripts/README.md']) {
      expect(markdownFiles.filter((candidate) => candidate === file)).toHaveLength(1);
    }
  });

  it('rejects a broken link in a maintained root guide', async () => {
    const fixtureRoot = await mkdtemp(join(tmpdir(), 'gimpshop-doc-link-'));
    try {
      await writeFile(join(fixtureRoot, 'AGENTS.md'), '# Fixture\n');
      await expect(
        checkMarkdownReferences(fixtureRoot, 'AGENTS.md', '[missing](retired-guide.md)'),
      ).rejects.toThrow(/Missing documentation target/);
    } finally {
      await rm(fixtureRoot, { force: true, recursive: true });
    }
  });
});

describe('retired source references', () => {
  it.each([
    ['docs/current.md', '../tests/e2e/agent-run.live-gemini.spec.ts'],
    ['.codex/current.md', '../tests/e2e/agent-run.live-gemini.spec.ts'],
    ['docs/adr/0101-current.md', '../../tests/e2e/agent-run.live-gemini.spec.ts'],
    ['docs/agents/current.md', '../../tests/e2e/agent-run.live-gemini.spec.ts'],
    ['docs/manual/current.md', '../../tests/e2e/agent-run.live-gemini.spec.ts'],
  ])('rejects missing live-source links from %s', async (file, target) => {
    await expect(checkMarkdownReferences(repoRoot, file, `[source](${target})`))
      .rejects.toThrow('Missing documentation target');
  });

  it('leaves home-relative targets alone, as it does absolute ones', async () => {
    const markdown = '[receipt](~/.gimpshop-tools/receipt.json) and [review](<~/Research/run one/REVIEW.md>)';
    await expect(checkMarkdownReferences(repoRoot, 'docs/current.md', markdown)).resolves.toEqual(new Set());
    await expect(checkMarkdownReferences(repoRoot, 'docs/current.md', '[source](./~/missing.md)'))
      .rejects.toThrow('Missing documentation target');
  });
});

it('numbers drafts of one landing that link each other without leaving a link to a draft', async () => {
  const root = await mkdtemp(join(tmpdir(), 'adr-drafts-')), page = (name: string) => join(root, 'docs', name);
  try {
    await mkdir(page('adr'), { recursive: true });
    await writeFile(page('adr/README.md'), '| Nr | Title |\n| --- | --- |\n| 0001 | [First](0001-first.md) |\n');
    await writeFile(page('adr/0001-first.md'), '# ADR 0001 — First\n');
    await writeFile(page('adr/draft-a.md'), '# ADR draft — Apples\n\n[pears](draft-b.md), [self](draft-a.md)\n');
    await writeFile(page('adr/draft-b.md'), '# ADR draft — Pears\n\n[apples](draft-a.md#why)\n');
    await writeFile(page('page.md'), '[a](adr/draft-a.md) [b](adr/draft-b.md)\n');
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '--', 'docs/adr/README.md', 'docs/adr/0001-first.md', 'docs/adr/draft-a.md', 'docs/adr/draft-b.md', 'docs/page.md'], { cwd: root });
    expect(promoteAdrDrafts(root).promoted.map(({ file }) => file)).toEqual(['0002-apples.md', '0003-pears.md']);
    expect(await readFile(page('adr/0002-apples.md'), 'utf8')).toBe('# ADR 0002 — Apples\n\n[pears](0003-pears.md), [self](0002-apples.md)\n');
    expect(await readFile(page('adr/0003-pears.md'), 'utf8')).toBe('# ADR 0003 — Pears\n\n[apples](0002-apples.md#why)\n');
    expect(await readFile(page('page.md'), 'utf8')).toBe('[a](adr/0002-apples.md) [b](adr/0003-pears.md)\n');
  } finally { await rm(root, { recursive: true, force: true }); }
});
