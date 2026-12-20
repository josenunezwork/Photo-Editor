import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { GROUPS, PROJECTS } from './gate/typecheck.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseProjectFiles(configName: string): {
  files: Set<string>;
  options: ts.CompilerOptions;
  projectReferences: readonly ts.ProjectReference[] | undefined;
} {
  const configPath = resolve(REPO_ROOT, configName);
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) {
    throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
  }
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, REPO_ROOT);
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors.map(err => ts.flattenDiagnosticMessageText(err.messageText, '\n')).join('\n'));
  }
  return {
    files: new Set(parsed.fileNames.map(file => relative(REPO_ROOT, file).replace(/\\/g, '/'))),
    options: parsed.options,
    projectReferences: parsed.projectReferences,
  };
}

describe('TypeScript composite project split coverage', () => {
  const root = parseProjectFiles('tsconfig.json');
  const app = parseProjectFiles('tsconfig.app.json');
  const testsAutomation = parseProjectFiles('tsconfig.tests.automation.json');
  const testsApp = parseProjectFiles('tsconfig.tests.app.json');
  const scripts = parseProjectFiles('tsconfig.scripts.json');

  it('covers every file that a monolithic src + vite.config.ts project would collect', () => {
    const monolithic = ts.parseJsonConfigFileContent(
      { extends: './tsconfig.json', include: ['src', 'vite.config.ts'], exclude: [] },
      ts.sys,
      REPO_ROOT,
    );
    const monolithicFiles = new Set(
      monolithic.fileNames.map(file => relative(REPO_ROOT, file).replace(/\\/g, '/')),
    );
    const covered = new Set<string>([
      ...app.files,
      ...testsAutomation.files,
      ...testsApp.files,
      'vite.config.ts',
    ]);
    const uncovered = [...monolithicFiles].filter(file => !covered.has(file));
    expect(uncovered).toEqual([]);
  });

  it('keeps tsconfig.json aligned with tsconfig.app.json plus vite.config.ts and excludes colocated tests', () => {
    const expectedRoot = new Set([...app.files, 'vite.config.ts']);
    expect([...root.files].sort()).toEqual([...expectedRoot].sort());
    const testsInRoot = [...root.files].filter(file => /\.(test|spec)\.tsx?$/.test(file));
    expect(testsInRoot).toEqual([]);
    expect(scripts.files.has('vite.config.ts')).toBe(true);
  });

  it('partitions colocated tests cleanly across the two project-referenced test tsconfigs', () => {
    const isAmbient = (file: string) => file.startsWith('src/types/') || file === 'src/vite-env.d.ts';
    const overlap = [...testsAutomation.files].filter(file => !isAmbient(file) && testsApp.files.has(file));
    expect(overlap).toEqual([]);
    expect(testsAutomation.files.size).toBeGreaterThan(0);
    expect(testsApp.files.size).toBeGreaterThan(0);

    const appConfigPath = resolve(REPO_ROOT, 'tsconfig.app.json');
    expect(testsAutomation.projectReferences?.map(ref => ref.path)).toEqual([appConfigPath]);
    expect(testsApp.projectReferences?.map(ref => ref.path)).toEqual([appConfigPath]);
    expect(scripts.projectReferences?.map(ref => ref.path)).toEqual([appConfigPath]);
  });

  it('emits composite declarations under node_modules/.cache and wires all three projects into npm run typecheck', () => {
    expect(app.options.composite).toBe(true);
    expect(app.options.declaration).toBe(true);
    expect(app.options.emitDeclarationOnly).toBe(true);
    expect(app.options.outDir).toBe(resolve(REPO_ROOT, 'node_modules/.cache/tsc-app'));
    expect(app.options.tsBuildInfoFile).toBe(resolve(REPO_ROOT, 'node_modules/.cache/tsc-app/tsconfig.app.tsbuildinfo'));

    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    // `npm run typecheck` runs the runner's `typecheck` group; its projects carry the config paths.
    expect(pkg.scripts.typecheck).toBe('node scripts/gate/typecheck.mjs typecheck');
    const typecheckArgs = GROUPS.typecheck.map(project => PROJECTS[project].join(' ')).join(' && ');
    expect(typecheckArgs).toContain('tsconfig.app.json');
    expect(typecheckArgs).toContain('tsconfig.tests.automation.json');
    expect(typecheckArgs).toContain('tsconfig.tests.app.json');
  });
});
