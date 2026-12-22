// Boundaries that the retired playbooks (boundaries.md, automation-contracts.md, spec-authoring.md) stated in prose
// with nothing checking them. Each held at zero violations when the prose was deleted (2026-12-06); this keeps it so.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const tracked = (...pathspecs: string[]): string[] =>
  execFileSync('git', ['ls-files', '-z', '--', ...pathspecs], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const isTest = (path: string): boolean => /\.(test|spec)\.tsx?$/u.test(path);
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const importsOf = (source: string): string[] =>
  Array.from(source.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/gu), (match) => match[1]!);

describe('retired-playbook boundaries', () => {
  it('keeps src/lib/automation free of React and DOM UI libraries', () => {
    const ui = /^(react|react-dom|@radix-ui\/.+|lucide-react)(\/.*)?$/u;
    const offenders = tracked('src/lib/automation/*.ts', 'src/lib/automation/*.tsx')
      .filter((path) => !isTest(path))
      .flatMap((path) => importsOf(read(path)).filter((specifier) => ui.test(specifier)).map((specifier) => `${path} imports ${specifier}`));
    expect(offenders, 'src/lib/automation is UI-neutral: move UI code to src/ui/automation').toEqual([]);
  });

  it('keeps agentCommandParityDecisions off every execution path', () => {
    // The module records why each command is or is not agent-reachable; importing it at runtime would turn a review
    // record into behaviour. Only tests may read it.
    const offenders = tracked('src/*.ts', 'src/*.tsx')
      .filter((path) => !isTest(path) && !path.endsWith('/agentCommandParityDecisions.ts'))
      .filter((path) => importsOf(read(path)).some((specifier) => specifier.endsWith('/agentCommandParityDecisions')));
    expect(offenders, 'only tests may import agentCommandParityDecisions').toEqual([]);
  });

  it('publishes through Cloudflare, never a GitHub Pages workflow', () => {
    const offenders = tracked('.github/workflows/*.yml', '.github/workflows/*.yaml')
      .filter((path) => /actions\/deploy-pages@/u.test(read(path)));
    expect(offenders, 'Cloudflare is the canonical host; do not add a GitHub Pages publisher').toEqual([]);
  });
});
