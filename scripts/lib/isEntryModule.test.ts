import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isEntryModule } from './isEntryModule';

const url = pathToFileURL('/repo/scripts/tool.ts').href;
const bin = '/repo/node_modules/vite-node/vite-node.mjs';

describe('isEntryModule', () => {
  it('matches node/tsx/--script style argv[1]', () => {
    expect(isEntryModule(url, ['node', '/repo/scripts/tool.ts'])).toBe(true);
    expect(isEntryModule(url, ['node', '/repo/scripts/other.ts'])).toBe(false);
    expect(isEntryModule(url, ['node'])).toBe(false);
  });

  it('is false under vitest', () => {
    expect(isEntryModule(url, ['node', '/repo/node_modules/vitest/vitest.mjs'], () => '/repo/scripts/tool.ts')).toBe(false);
  });

  it('under plain vite-node, uses the command line to tell the entry from an import', () => {
    expect(isEntryModule(url, ['node', bin], () => `node ${bin} /repo/scripts/tool.ts --help`)).toBe(true);
    expect(isEntryModule(url, ['node', bin], () => `node ${bin} /repo/scripts/other.ts`)).toBe(false);
    expect(isEntryModule(url, ['node', bin], () => '')).toBe(false);
  });

  it('works end to end under real vite-node, with and without --script, and not when merely imported', () => {
    // vite-node only serves files under the project root; .tmp/ is git-ignored.
    const root = resolve(__dirname, '../..');
    mkdirSync(join(root, '.tmp'), { recursive: true });
    const dir = mkdtempSync(join(root, '.tmp', 'entry-module-'));
    try {
      const helper = resolve(__dirname, 'isEntryModule.ts');
      const cli = join(dir, 'cli.ts');
      const importer = join(dir, 'importer.ts');
      writeFileSync(cli, `import { isEntryModule } from ${JSON.stringify(helper)};\nif (isEntryModule(import.meta.url)) console.log('ENTRY');\nexport {};\n`);
      writeFileSync(importer, `import ${JSON.stringify(cli)};\nconsole.log('IMPORTER');\n`);
      const run = (...args: string[]) => spawnSync('npx', ['vite-node', ...args], { cwd: resolve(__dirname, '../..'), encoding: 'utf8' }).stdout;
      expect(run(cli, '--help')).toContain('ENTRY');
      expect(run('--script', cli)).toContain('ENTRY');
      const imported = run(importer);
      expect(imported).toContain('IMPORTER');
      expect(imported).not.toContain('ENTRY');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
