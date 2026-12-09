import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { dependencyPolicyFailures, parseDependencyPolicy } from './docs-check/dependencyPolicy';
import { parseScriptAllowances, readBaseScripts, scriptAdditivity } from './docs-check/packageScripts';
import {
  anchorReferences,
  backtickedRepoPaths,
  githubSlug,
  markdownAnchors,
  npmRunNames,
  privacyBacklogFailures,
  privacyHits,
  referenceBacklogFailures,
  referenceViolations,
} from './docs-check/references';
import {
  DEPENDENCY_POLICY_PATH,
  PRIVACY_BACKLOG_PATH,
  privacyCheckedFiles,
  STALE_REFERENCE_BACKLOG_PATH,
  collectReferenceViolations,
  trackedFiles,
} from './docs-check/run';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

describe('anchors', () => {
  it('slugs headings the way GitHub does, with duplicate suffixes and explicit ids', () => {
    expect(githubSlug('Session hygiene (binding for every coding agent — Codex, Claude or other)'))
      .toBe('session-hygiene-binding-for-every-coding-agent--codex-claude-or-other');
    const anchors = markdownAnchors([
      '# Open work',
      '## `npm run gate` — the [landing](x.md) gate',
      '```md',
      '# not a heading',
      '```',
      '## Open work',
      '<a id="custom-anchor"></a>',
    ].join('\n'));
    expect([...anchors].sort()).toEqual(['custom-anchor', 'npm-run-gate--the-landing-gate', 'open-work', 'open-work-1']);
    expect(anchors.has('not-a-heading')).toBe(false);
  });

  it('collects same-file and cross-file Markdown fragments, skipping code and URLs', () => {
    const refs = anchorReferences('docs/agents/a.md', [
      'See [here](#open-work), [there](../PLAN.md#open-work), [web](https://x.test/#y),',
      '[code](../../src/x.ts#L3) and `[inline](#ignored)`.',
    ].join('\n'));
    expect(refs).toEqual([
      { target: 'docs/agents/a.md', fragment: 'open-work' },
      { target: 'docs/PLAN.md', fragment: 'open-work' },
    ]);
  });
});

describe('paths and npm scripts', () => {
  it('takes only exact concrete repo paths from inline code', () => {
    expect(backtickedRepoPaths(
      '`src/a.ts` `scripts/b.mjs` `docs/x.md` `src/a.ts:12` `src/*.ts` `docs/adr/draft-<slug>.md` `lib/c.ts` `src/a.ts and more`',
    )).toEqual(['docs/x.md', 'scripts/b.mjs', 'src/a.ts']);
  });

  it('reads script names after npm run, trimming sentence punctuation', () => {
    expect(npmRunNames('Run `npm run gate -- --plan`, then npm run verify:quick. Not npm run <name>.'))
      .toEqual(['gate', 'verify:quick']);
  });

  it('reports each kind once per file and honours the exemptions', () => {
    const files: Record<string, string> = {
      'AGENTS.md': '# Top\nSee [x](#top), [y](#gone), [z](docs/b.md#nope), `src/real.ts`, `src/gone.ts`, npm run gate, npm run gone, npm run gone',
      'docs/b.md': '# B',
      'docs/plan/old.md': 'npm run gone `src/gone.ts`',
      '.codex/README.md': '`src/gone.ts` [x](#nowhere) npm run gone',
    };
    const violations = referenceViolations(
      [
        { file: 'AGENTS.md', markdown: files['AGENTS.md']! },
        { file: 'docs/plan/old.md', markdown: files['docs/plan/old.md']! },
        { file: '.codex/README.md', markdown: files['.codex/README.md']!, pathsOnly: true },
      ],
      {
        trackedFiles: new Set(['src/real.ts', ...Object.keys(files)]),
        scripts: new Set(['gate']),
        readMarkdown: (path) => files[path],
      },
    );
    expect(violations.map(({ file, key }) => `${file} ${key}`)).toEqual([
      'AGENTS.md path src/gone.ts',
      'AGENTS.md anchor #gone',
      'AGENTS.md anchor docs/b.md#nope',
      'AGENTS.md npm-run gone',
      'docs/plan/old.md path src/gone.ts',
      '.codex/README.md path src/gone.ts',
    ]);
  });

  it('lets a dated record cite a retired document, but not a live guide or a retired source file', () => {
    const context = { trackedFiles: new Set<string>(), scripts: new Set<string>(), readMarkdown: () => undefined };
    const cites = '`docs/agents/retired.md` `src/gone.ts`';
    const violations = referenceViolations(
      ['docs/adr/0001-x.md', 'docs/plan/old.md', 'docs/evidence/run.md', 'docs/README.md', 'AGENTS.md']
        .map((file) => ({ file, markdown: cites })),
      context,
    );
    expect(violations.map(({ file, key }) => `${file} ${key}`)).toEqual([
      'docs/adr/0001-x.md path src/gone.ts',
      'docs/plan/old.md path src/gone.ts',
      'docs/evidence/run.md path src/gone.ts',
      'docs/README.md path docs/agents/retired.md',
      'docs/README.md path src/gone.ts',
      'AGENTS.md path docs/agents/retired.md',
      'AGENTS.md path src/gone.ts',
    ]);
  });
});

describe('stale-reference backlog', () => {
  const violation = { file: 'AGENTS.md', kind: 'path' as const, key: 'path src/gone.ts' };

  it('fails a new stale reference', () => {
    expect(referenceBacklogFailures([violation], {}, ['AGENTS.md'])).toEqual([
      '  - AGENTS.md: new stale reference(s): path src/gone.ts',
    ]);
  });

  it('passes a recorded one and fails when a recorded one is fixed but still listed', () => {
    expect(referenceBacklogFailures([violation], { 'AGENTS.md': ['path src/gone.ts'] }, ['AGENTS.md'])).toEqual([]);
    expect(referenceBacklogFailures([], { 'AGENTS.md': ['path src/gone.ts'] }, ['AGENTS.md'])[0])
      .toContain('fixed, so remove from the backlog');
    expect(referenceBacklogFailures([], { 'old.md': ['path x'] }, ['AGENTS.md'])[0])
      .toContain('no longer a checked file');
  });
});

describe('privacy', () => {
  const home = ['', 'Users', 'someone', 'x'].join('/');
  const wrapper = ['~', '.config', 'ai-keys', 'run'].join('/');

  it('finds home paths and the private key-wrapper location by line', () => {
    expect(privacyHits('a.md', `ok\n${home}\nfine ~/x\n${wrapper}`)).toEqual(['a.md:2', 'a.md:4']);
  });

  it('lets redaction tests keep generic placeholder accounts, and nothing else', () => {
    const users = (name: string) => ['', 'Users', name, 'photo.png'].join('/');
    const placeholders = ['dev', 'person', 'test', 'alice', 'shop', 'example', 'SENTINEL', 'owner', 'owner-SENTINEL', 'private', 'private-owner-SENTINEL'];
    expect(privacyHits('a.test.ts', placeholders.map(users).join('\n'))).toEqual([]);
    expect(privacyHits('a.test.ts', ["'/Users/'", '/Users/<name>/x', 'file://' + users('owner-SENTINEL')].join('\n'))).toEqual([]);
    const names = ['devon', 'tester', 'someone', 'owner.real', 'alice2', 'jdoe'];
    expect(privacyHits('a.json', names.map(users).join('\n'))).toHaveLength(names.length);
    expect(privacyHits('a.ts', `${users('dev')} then ${users('jdoe')}`)).toEqual(['a.ts:1']);
  });

  it('finds the sandbox-encoded home folder and lets the neutral form stay', () => {
    const encoded = (name: string) => ['/private/tmp/claude-501/', '-Users-', name, '-Projects-X/y'].join('');
    expect(privacyHits('a.md', encoded('jdoe'))).toEqual(['a.md:1']);
    expect(privacyHits('a.md', ['/private/tmp/-Users-', 'jdoe', '--claude-spares-x'].join(''))).toEqual(['a.md:1']);
    expect(privacyHits('a.md', [encoded('USER'), encoded('dev'), 'Admin-Users-list'].join('\n'))).toEqual([]);
  });

  it('scans log and snapshot files too', () => {
    expect(privacyCheckedFiles(['a/b.log', 'c.snap'])).toEqual(['a/b.log', 'c.snap']);
  });

  it('keeps shell and Python path assignments resolvable, never a quoted tilde', async () => {
    const home = process.env.HOME ?? '';
    for (const [file, name] of [['.tmp/r3tonematch/catalogue.sh', 'photos'], ['.tmp/r3tonematch/replay52.sh', 'prepared']] as const) {
      const line = (await readFile(join(repoRoot, file), 'utf8')).split('\n').find((l) => l.startsWith(`${name}=`)) ?? '';
      const out = execFileSync('bash', ['-c', `${line}; printf '%s' "\${${name}}"`], { encoding: 'utf8' });
      expect(out.startsWith(`${home}/`), file).toBe(true);
    }
    const py = await readFile(join(repoRoot, '.codex/perf3-evidence/final-gate-runner.py.txt'), 'utf8');
    expect(py).not.toMatch(/root='~/u);
    expect(py).toMatch(/root=str\(Path\.home\(\)/u);
  });

  it('keeps the perf3 evidence manifest in step with the files it lists', async () => {
    const dir = join(repoRoot, '.codex/perf3-evidence');
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as { file: string; sha256: string; bytes: number }[];
    for (const entry of manifest) {
      const bytes = await readFile(join(dir, entry.file));
      expect([entry.file, createHash('sha256').update(bytes).digest('hex'), bytes.length])
        .toEqual([entry.file, entry.sha256, entry.bytes]);
    }
  });

  it('scans every tracked text file, not only Markdown, and never a photo path', () => {
    const tracked = ['docs/a.md', 'scripts/x.ts', 'src/y.tsx', 'tools/z.py', 'a.json', 'b.mjs', '.github/c.yml', 'd.yaml',
      'img/e.png', 'f.jpg', 'tests/fixtures/photos/smb/g.json', 'h/holdout/i.md', 'automation-agent-kit/bin/run'];
    expect(privacyCheckedFiles(tracked)).toEqual(['docs/a.md', 'scripts/x.ts', 'src/y.tsx', 'tools/z.py', 'a.json', 'b.mjs',
      '.github/c.yml', 'd.yaml', 'automation-agent-kit/bin/run']);
  });

  it('fails a new leak, never backlogs the agent kit, and only shrinks', () => {
    const hits = new Map([['docs/x.md', ['docs/x.md:3']], ['automation-agent-kit/README.md', ['automation-agent-kit/README.md:9']]]);
    const failures = privacyBacklogFailures(hits, { 'automation-agent-kit/README.md': 1 });
    expect(failures.some((line) => line.startsWith('  - automation-agent-kit/README.md: 1 line(s)'))).toBe(true);
    expect(failures.some((line) => line.includes('may not be in the privacy backlog'))).toBe(true);
    expect(failures.some((line) => line.startsWith('  - docs/x.md: 1 line(s)'))).toBe(true);
    expect(privacyBacklogFailures(hits.set('automation-agent-kit/README.md', []), { 'docs/x.md': 1 })).toEqual([]);
    expect(privacyBacklogFailures(new Map(), { 'docs/x.md': 1 })[0]).toContain('Lower the privacy backlog entry to 0');
  });
});

describe('package scripts are additive', () => {
  const base = { gate: 'node scripts/gate.mjs', lint: 'eslint .' };

  it('fails a removed or rewritten script and allows additions', () => {
    const { failures } = scriptAdditivity(base, { gate: 'node scripts/gate.mjs --fast', extra: 'x' }, []);
    expect(failures).toEqual([
      '  - "gate" changed from "node scripts/gate.mjs" to "node scripts/gate.mjs --fast".',
      '  - "lint" was removed (base: "eslint .").',
    ]);
    expect(scriptAdditivity(base, { ...base, extra: 'x' }, []).failures).toEqual([]);
  });

  it('accepts only the exact allowed transition and reports a consumed allowance', () => {
    const allowances = parseScriptAllowances(JSON.stringify({ allowances: [
      { script: 'lint', from: 'eslint .', to: null, reason: 'retired' },
      { script: 'gate', from: 'old', to: 'new', reason: 'landed earlier' },
    ] }));
    const result = scriptAdditivity(base, { gate: base.gate }, allowances);
    expect(result.failures).toEqual([]);
    expect(result.consumed.map(({ script }) => script)).toEqual(['gate']);
    expect(scriptAdditivity(base, { gate: base.gate, lint: 'eslint src' }, allowances).failures).toHaveLength(1);
    expect(() => parseScriptAllowances('{"allowances":[{"script":"x","from":"y","to":null,"reason":" "}]}')).toThrow();
  });

  it('matches an allowance by the hash of the old value, so a private old value is never committed', () => {
    const fromSha256 = createHash('sha256').update(base.gate).digest('hex');
    const allowances = parseScriptAllowances(JSON.stringify({ allowances: [
      { script: 'gate', fromSha256, to: 'node scripts/gate.mjs --fast', reason: 'old value named a private path' },
    ] }));
    expect(allowances[0]).not.toHaveProperty('from');
    expect(scriptAdditivity(base, { ...base, gate: 'node scripts/gate.mjs --fast' }, allowances)).toEqual({ failures: [], consumed: [] });
    expect(scriptAdditivity(base, { ...base, gate: 'node scripts/gate.mjs --other' }, allowances).failures).toHaveLength(1);
    expect(scriptAdditivity({ ...base, gate: 'different' }, { ...base, gate: 'node scripts/gate.mjs --fast' }, allowances).failures).toHaveLength(1);
    for (const bad of [{ fromSha256: 'abc' }, { from: base.gate, fromSha256 }, {}]) {
      expect(() => parseScriptAllowances(JSON.stringify({ allowances: [{ script: 'gate', to: 'x', reason: 'r', ...bad }] }))).toThrow();
    }
  });

  it('reads the merge base from git and skips cleanly without one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'docs-check-scripts-'));
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
      git('init', '-q', '-b', 'main');
      git('config', 'user.email', 'test@example.invalid');
      git('config', 'user.name', 'test');
      await writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: base }));
      git('add', 'package.json');
      git('commit', '-q', '-m', 'base');
      git('branch', 'basebranch');
      await writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: { gate: base.gate } }));
      git('commit', '-q', '-am', 'drop lint');

      const read = readBaseScripts(dir, 'basebranch');
      expect(read.status).toBe('ok');
      if (read.status === 'ok') expect(scriptAdditivity(read.scripts, { gate: base.gate }, []).failures).toHaveLength(1);
      expect(readBaseScripts(dir, 'origin/main')).toEqual({ status: 'skipped', reason: 'no merge base with origin/main' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('dependency policy', () => {
  const policy = parseDependencyPolicy(JSON.stringify({
    banned: ['electron', 'electron-*', 'prettier'],
    allowed: { react: 'UI', vite: 'bundler', gone: 'old', prettier: 'no' },
  }));

  it('fails banned, unlisted, reasonless and stale entries', () => {
    const failures = dependencyPolicyFailures({
      dependencies: { react: '1', 'electron-builder': '1' },
      devDependencies: { vite: '1', prettier: '1', leftpad: '1' },
    }, policy);
    expect(failures.join('\n')).toMatch(/electron-builder is banned \(electron-\*\)/u);
    expect(failures.join('\n')).toMatch(/prettier is banned/u);
    expect(failures.join('\n')).toMatch(/leftpad is not in scripts\/dependency-policy.json/u);
    expect(failures.join('\n')).toMatch(/gone is allowlisted but no longer a dependency/u);
    expect(dependencyPolicyFailures({ dependencies: { react: '1' } }, parseDependencyPolicy('{"banned":[],"allowed":{"react":" "}}')))
      .toEqual(['  - react needs a non-empty reason in scripts/dependency-policy.json.']);
  });

  it('holds for the repository package.json', async () => {
    const [packageText, policyText] = await Promise.all([
      readFile(join(repoRoot, 'package.json'), 'utf8'),
      readFile(join(repoRoot, DEPENDENCY_POLICY_PATH), 'utf8'),
    ]);
    expect(dependencyPolicyFailures(JSON.parse(packageText) as object, parseDependencyPolicy(policyText))).toEqual([]);
  });
});

describe('committed backlogs', () => {
  it('are sorted, well-formed and keep the agent kit out of the privacy backlog', async () => {
    const stale = JSON.parse(await readFile(join(repoRoot, STALE_REFERENCE_BACKLOG_PATH), 'utf8')) as Record<string, string[]>;
    const privacy = JSON.parse(await readFile(join(repoRoot, PRIVACY_BACKLOG_PATH), 'utf8')) as Record<string, number>;
    expect(Object.keys(stale)).toEqual(Object.keys(stale).sort((a, b) => a.localeCompare(b)));
    for (const keys of Object.values(stale)) expect(keys.every((key) => /^(anchor|path|npm-run) /u.test(key))).toBe(true);
    expect(Object.keys(privacy).filter((file) => file.startsWith('automation-agent-kit/') || file.startsWith('.claude/'))).toEqual([]);
    expect(Object.values(privacy).every((count) => Number.isInteger(count) && count > 0)).toBe(true);
    // Emptied by pathscrub (2026-12-06); a new leak is fixed, not backlogged.
    expect(privacy).toEqual({});
  });
});

describe('runner against a throwaway repository', () => {
  it('accepts a committed or newly added file, rejects a missing one and never judges photo paths', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'docs-check-run-'));
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
      git('init', '-q', '-b', 'main');
      await mkdir(join(dir, 'src'));
      await writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: { gate: 'x' } }));
      await writeFile(join(dir, 'src/committed.ts'), '');
      await writeFile(join(dir, 'AGENTS.md'), [
        '`src/committed.ts` `src/added.ts` `src/missing.ts` `tests/fixtures/photos/list.json` npm run gate',
      ].join('\n'));
      git('add', 'package.json', 'src/committed.ts', 'AGENTS.md');
      await writeFile(join(dir, 'src/added.ts'), '');

      const tracked = trackedFiles(dir);
      expect(tracked.sort()).toEqual(['AGENTS.md', 'package.json', 'src/committed.ts']);
      const { violations } = collectReferenceViolations({ root: dir, tracked, referenceFiles: ['AGENTS.md'] });
      expect(violations.map(({ key }) => key)).toEqual(['path src/missing.ts']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tracked file listing', () => {
  it('skips an indexed file that a working-tree rename removed from disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'docs-check-tracked-'));
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
      git('init', '-q', '-b', 'main');
      await mkdir(join(dir, 'docs/adr'), { recursive: true });
      await writeFile(join(dir, 'docs/adr/draft-x.md'), '# Draft\n');
      await writeFile(join(dir, 'README.md'), '# Readme\n');
      git('add', 'docs/adr/draft-x.md', 'README.md');
      await rm(join(dir, 'docs/adr/draft-x.md'));
      expect(trackedFiles(dir)).toEqual(['README.md']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
