import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it, vi } from 'vitest';

import {
  isCliInvocation,
  main,
  parentImportAlias,
  rewriteParentImportSpecifiers,
} from './codemod-parent-imports';

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, readdirSync: vi.fn(fs.readdirSync) };
});

function stageSources(root: string, ...paths: string[]): void {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '--', ...paths], { cwd: root });
}

describe('parent-import codemod', () => {
  it('rewrites static, dynamic, export, and type specifiers without touching other bytes', () => {
    const source = [
      "import value from '../../lib/value';",
      'import type { Value } from "../../model/value";',
      "export { helper } from '../shared/helper';",
      "export * from '../../tools/index';",
      "const load = () => import('../shared/lazy');",
      "type Lazy = import('../../model/lazy').Lazy;",
      "const prose = '../ordinary-string';",
      "vi.mock('../mock-target');",
      "const sibling = import('./sibling');",
      "import alreadyAlias from '@/lib/alreadyAlias';",
    ].join('\n');

    const rewrite = rewriteParentImportSpecifiers(source, 'src/ui/panels/example.tsx');

    expect(rewrite.changes).toHaveLength(6);
    expect(rewrite.retained).toEqual([]);
    expect(rewrite.source).toBe([
      "import value from '@/lib/value';",
      'import type { Value } from "@/model/value";',
      "export { helper } from '@/ui/shared/helper';",
      "export * from '@/tools/index';",
      "const load = () => import('@/ui/shared/lazy');",
      "type Lazy = import('@/model/lazy').Lazy;",
      "const prose = '../ordinary-string';",
      "vi.mock('../mock-target');",
      "const sibling = import('./sibling');",
      "import alreadyAlias from '@/lib/alreadyAlias';",
    ].join('\n'));
  });

  it('preserves query suffixes and maps deliberate imports above src through the alias', () => {
    expect(parentImportAlias(
      'src/ui/canvas/segmentation-lazy/runtime.ts',
      '../../../assets/model.tflite?url',
    )).toBe('@/assets/model.tflite?url');
    expect(parentImportAlias(
      'src/lib/automation/provider/protocol.test.ts',
      '../../../../scripts/provider',
    )).toBe('@/../scripts/provider');
    expect(parentImportAlias(
      'scripts/nested/provider.ts',
      '../../src/lib/guards?raw',
    )).toBe('@/lib/guards?raw');
    expect(parentImportAlias(
      'tests/unit/provider.test.ts',
      '../../scripts/provider',
    )).toBe('../../scripts/provider');
  });

  it('keeps ordinary imports inert while supporting direct write and read-only check invocations', () => {
    const codemodUrl = new URL('./codemod-parent-imports.ts', import.meta.url).href;
    const codemodPath = fileURLToPath(codemodUrl);
    const viteNodePath = resolve(repositoryRoot, 'node_modules/.bin/vite-node');
    expect(isCliInvocation(codemodUrl, ['node', codemodPath])).toBe(true);
    expect(isCliInvocation(codemodUrl, ['node', viteNodePath, '--check'])).toBe(true);
    expect(isCliInvocation(codemodUrl, ['node', viteNodePath])).toBe(false);
    expect(isCliInvocation(codemodUrl, ['node', resolve(repositoryRoot, 'scripts/other.ts')]))
      .toBe(false);
    expect(isCliInvocation(codemodUrl, ['node'])).toBe(false);
  });

  it('composes the parent ban with the existing lower-layer import boundary', async () => {
    const eslint = new ESLint({ cwd: repositoryRoot });
    const restrictedMessages = async (filePath: string, source: string): Promise<string[]> => {
      const [result] = await eslint.lintText(source, { filePath });
      return result.messages
        .filter((message) => message.ruleId === 'no-restricted-imports')
        .map((message) => message.message);
    };

    const lowerLayer = await restrictedMessages(
      'src/lib/nav3-parent-import-fixture.ts',
      "import '../parent';\nimport '@/ui/panel';\nimport './sibling';\n",
    );
    expect(lowerLayer).toHaveLength(2);
    expect(lowerLayer[0]).toContain('Use the `@/` alias');
    expect(lowerLayer[1]).toContain('Lower layers must not import the UI');

    expect(await restrictedMessages(
      'src/lib/nav3-parent-import-fixture.test.ts',
      "import '../parent';\nimport '@/ui/panel';\n",
    )).toHaveLength(1);
    expect(await restrictedMessages(
      'src/ui/nav3-parent-import-fixture.ts',
      "import '../parent';\nimport '@/ui/panel';\nimport './sibling';\n",
    )).toHaveLength(1);

    const scriptMessages = await restrictedMessages(
      'scripts/nav4-parent-import-fixture.ts',
      "import '../src/lib/guards';\nimport '../docs/router';\nimport './sibling';\n",
    );
    expect(scriptMessages).toHaveLength(1);
    expect(scriptMessages[0]).toContain('Use the `@/` alias');
    expect(await restrictedMessages(
      'tests/unit/nav4-parent-import-fixture.test.ts',
      "import '../../src/lib/guards';\nimport '../../scripts/provider';\n",
    )).toHaveLength(1);
  });

  it('checks without writing, reports offenders, then makes the tree clean', () => {
    const repositoryRoot = mkdtempSync(resolve(tmpdir(), 'gimpshop-parent-imports-'));
    const fixtureDirectory = resolve(repositoryRoot, 'src', 'feature', 'nested');
    const fixturePath = resolve(fixtureDirectory, 'subject.ts');
    const original = "import value from '../../value';\n";
    mkdirSync(fixtureDirectory, { recursive: true });
    writeFileSync(fixturePath, original, 'utf8');

    try {
      stageSources(repositoryRoot, 'src/feature/nested/subject.ts');
      const checkLines: string[] = [];
      expect(main(['--check'], (line) => checkLines.push(line), repositoryRoot)).toBe(1);
      expect(checkLines).toEqual([
        'src/feature/nested/subject.ts:1:20 ../../value -> @/value',
        'Found 1 parent-relative import specifiers into src/ in 1 files.',
      ]);
      expect(readFileSync(fixturePath, 'utf8')).toBe(original);

      expect(main([], () => undefined, repositoryRoot)).toBe(0);
      expect(readFileSync(fixturePath, 'utf8')).toBe("import value from '@/value';\n");

      const cleanLines: string[] = [];
      expect(main(['--check'], (line) => cleanLines.push(line), repositoryRoot)).toBe(0);
      expect(cleanLines).toEqual([
        'No rewritable parent-relative import specifiers found in src/, scripts/, or tests/.',
      ]);
    } finally {
      rmSync(repositoryRoot, { force: true, recursive: true });
    }
  });

  it('rewrites only imports into src outside src and lists retained paths', () => {
    const repositoryRoot = mkdtempSync(resolve(tmpdir(), 'gimpshop-parent-import-roots-'));
    const scriptDirectory = resolve(repositoryRoot, 'scripts', 'nested');
    const testDirectory = resolve(repositoryRoot, 'tests', 'unit');
    const configBootstrapPath = resolve(repositoryRoot, 'scripts', 'local-ai-companion-plugin.ts');
    mkdirSync(scriptDirectory, { recursive: true });
    mkdirSync(testDirectory, { recursive: true });
    writeFileSync(
      resolve(scriptDirectory, 'subject.ts'),
      "import guard from '../../src/lib/guards';\nimport docs from '../../docs/router';\n",
      'utf8',
    );
    writeFileSync(
      resolve(testDirectory, 'subject.ts'),
      "export * from '../../src/model/Layer';\nexport * from '../../scripts/helper';\n",
      'utf8',
    );
    const configBootstrapSource = "import guard from '../src/lib/guards';\n";
    writeFileSync(configBootstrapPath, configBootstrapSource, 'utf8');

    try {
      stageSources(repositoryRoot, 'scripts/nested/subject.ts', 'scripts/local-ai-companion-plugin.ts', 'tests/unit/subject.ts');
      const lines: string[] = [];
      expect(main([], (line) => lines.push(line), repositoryRoot)).toBe(0);
      expect(readFileSync(resolve(scriptDirectory, 'subject.ts'), 'utf8')).toBe(
        "import guard from '@/lib/guards';\nimport docs from '../../docs/router';\n",
      );
      expect(readFileSync(resolve(testDirectory, 'subject.ts'), 'utf8')).toBe(
        "export * from '@/model/Layer';\nexport * from '../../scripts/helper';\n",
      );
      expect(readFileSync(configBootstrapPath, 'utf8')).toBe(configBootstrapSource);
      expect(lines).toEqual(expect.arrayContaining([
        expect.stringContaining('retained ../../docs/router (does not resolve into src/)'),
        expect.stringContaining('retained ../../scripts/helper (does not resolve into src/)'),
        expect.stringContaining('retained ../src/lib/guards (loaded before the Vite alias exists)'),
        'Rewrote 2 parent-relative import specifiers in 2 files.',
      ]));
    } finally {
      rmSync(repositoryRoot, { force: true, recursive: true });
    }
  });

  it('uses tracked sources without opening synthetic photo directories', () => {
    const root = mkdtempSync(resolve(tmpdir(), 'gimpshop-parent-import-fixture-'));
    const tracked = 'tests/unit/tracked.tsx';
    const untracked = 'tests/unit/untracked.ts';
    const fixture = 'tests/fixtures/photos/heldout/fixture.ts';
    try {
      mkdirSync(resolve(root, 'tests/unit'), { recursive: true });
      mkdirSync(resolve(root, 'tests/fixtures/photos/heldout'), { recursive: true });
      writeFileSync(resolve(root, tracked), "export * from '../../src/model';\n");
      writeFileSync(resolve(root, untracked), "export * from '../../src/model';\n");
      const fixtureSource = "export * from '../../../../src/model';\n";
      writeFileSync(resolve(root, fixture), fixtureSource);
      stageSources(root, tracked, fixture);
      // The index supplies names, while the check inspects the current working copy.
      writeFileSync(resolve(root, tracked), "export * from '../../src/engine';\n");

      vi.mocked(readdirSync).mockClear();
      const lines: string[] = [];
      expect(main(['--check'], (line) => lines.push(line), root)).toBe(1);
      expect(vi.mocked(readdirSync)).not.toHaveBeenCalled();
      expect(lines).toEqual([
        'tests/unit/tracked.tsx:1:16 ../../src/engine -> @/engine',
        'Found 1 parent-relative import specifiers into src/ in 1 files.',
      ]);
      expect(main([], () => undefined, root)).toBe(0);
      expect(readFileSync(resolve(root, tracked), 'utf8')).toBe("export * from '@/engine';\n");
      expect(readFileSync(resolve(root, fixture), 'utf8')).toBe(fixtureSource);
      expect(readFileSync(resolve(root, untracked), 'utf8')).toBe("export * from '../../src/model';\n");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
