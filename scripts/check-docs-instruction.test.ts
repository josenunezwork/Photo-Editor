
import { describe, expect, it } from 'vitest';

import { dependencyPolicyFailures, parseDependencyPolicy } from './docs-check/dependencyPolicy';
import {
  privacyBacklogFailures,
  privacyHits,
} from './docs-check/references';
import {
  privacyCheckedFiles,
} from './docs-check/run';
import { sameNameFailures } from './docs-check/sameNameFiles';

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

describe('dependency policy and same-name files', () => {
  it('refuses banned or unlisted dependencies and accepts allowlisted ones', () => {
    const policy = parseDependencyPolicy(JSON.stringify({ banned: ['electron*'], allowed: { react: 'UI' } }));
    expect(dependencyPolicyFailures({ dependencies: { react: '^18.0.0' } }, policy)).toEqual([]);
    const failures = dependencyPolicyFailures({ dependencies: { react: '^18.0.0', electron: '^30.0.0', extra: '^1.0.0' } }, policy);
    expect(failures.some((line) => line.includes('electron is banned'))).toBe(true);
    expect(failures.some((line) => line.includes('extra is not in'))).toBe(true);
  });

  it('flags files colliding by case or .ts/.tsx extension', () => {
    expect(sameNameFailures(['src/Foo.ts', 'src/foo.tsx'])).not.toEqual([]);
    expect(sameNameFailures(['src/Foo.ts', 'src/Bar.ts'])).toEqual([]);
  });
});
