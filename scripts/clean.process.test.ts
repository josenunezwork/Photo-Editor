import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), 'clean.mjs');
const temporaryRoots: string[] = [];

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'gimpshop-clean-'));
  temporaryRoots.push(root);
  mkdirSync(join(root, 'scripts'));
  copyFileSync(scriptPath, join(root, 'scripts', 'clean.mjs'));
  return root;
}

function runClean(root: string, arguments_: string[] = []) {
  return spawnSync(process.execPath, [join(root, 'scripts', 'clean.mjs'), ...arguments_], {
    cwd: tmpdir(),
    encoding: 'utf8',
  });
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

describe('clean script', () => {
  it('removes only its fixed legacy and relocated artifact directories from the script root', () => {
    const root = createFixture();
    const artifactNames = [
      'coverage',
      'dist',
      'dist-agentic',
      'test-results',
      'ai-treatment-runs',
      'playwright-report',
      '.artifacts/coverage',
      '.artifacts/test-results',
      '.artifacts/playwright-report',
      '.artifacts/ai-treatment-runs',
      '.artifacts/ui-census',
    ];
    for (const name of artifactNames) {
      mkdirSync(join(root, name), { recursive: true });
      writeFileSync(join(root, name, 'generated.txt'), 'generated');
    }
    mkdirSync(join(root, '.artifacts', 'keep'), { recursive: true });
    writeFileSync(join(root, '.artifacts', 'keep', 'sentinel.txt'), 'keep');
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'node_modules', 'keep.txt'), 'keep');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'keep.ts'), 'keep');

    const result = runClean(root);

    expect(result.status).toBe(0);
    for (const name of artifactNames) {
      expect(existsSync(join(root, name))).toBe(false);
    }
    expect(existsSync(join(root, '.artifacts', 'keep', 'sentinel.txt'))).toBe(true);
    expect(existsSync(join(root, 'node_modules', 'keep.txt'))).toBe(true);
    expect(existsSync(join(root, 'src', 'keep.ts'))).toBe(true);
  });

  it('is a no-op when every owned directory is absent', () => {
    const root = createFixture();

    const result = runClean(root);

    expect(result.status).toBe(0);
  });

  it('is idempotent after removing an owned directory', () => {
    const root = createFixture();
    mkdirSync(join(root, 'test-results'));

    const firstResult = runClean(root);
    const secondResult = runClean(root);

    expect(firstResult.status).toBe(0);
    expect(secondResult.status).toBe(0);
    expect(existsSync(join(root, 'test-results'))).toBe(false);
  });

  it('unlinks an owned symbolic-link leaf without traversing it', () => {
    const root = createFixture();
    const outside = mkdtempSync(join(tmpdir(), 'gimpshop-clean-outside-'));
    temporaryRoots.push(outside);
    writeFileSync(join(outside, 'sentinel.txt'), 'keep');
    symlinkSync(outside, join(root, 'coverage'));

    const result = runClean(root);

    expect(result.status).toBe(0);
    expect(existsSync(join(root, 'coverage'))).toBe(false);
    expect(existsSync(join(outside, 'sentinel.txt'))).toBe(true);
  });

  it('unlinks a relocated symbolic-link leaf without traversing it', () => {
    const root = createFixture();
    const outside = mkdtempSync(join(tmpdir(), 'gimpshop-clean-outside-'));
    temporaryRoots.push(outside);
    writeFileSync(join(outside, 'sentinel.txt'), 'keep');
    mkdirSync(join(root, '.artifacts'));
    symlinkSync(outside, join(root, '.artifacts', 'coverage'));

    const result = runClean(root);

    expect(result.status).toBe(0);
    expect(existsSync(join(root, '.artifacts', 'coverage'))).toBe(false);
    expect(existsSync(join(outside, 'sentinel.txt'))).toBe(true);
  });

  it('does not traverse a nested symbolic link while removing an owned directory', () => {
    const root = createFixture();
    const outside = mkdtempSync(join(tmpdir(), 'gimpshop-clean-outside-'));
    temporaryRoots.push(outside);
    writeFileSync(join(outside, 'sentinel.txt'), 'keep');
    mkdirSync(join(root, 'coverage'));
    symlinkSync(outside, join(root, 'coverage', 'outside'));

    const result = runClean(root);

    expect(result.status).toBe(0);
    expect(existsSync(join(root, 'coverage'))).toBe(false);
    expect(existsSync(join(outside, 'sentinel.txt'))).toBe(true);
  });

  it('refuses a symbolic-link .artifacts parent without touching its target', () => {
    const root = createFixture();
    const outside = mkdtempSync(join(tmpdir(), 'gimpshop-clean-outside-'));
    temporaryRoots.push(outside);
    mkdirSync(join(outside, 'coverage'));
    writeFileSync(join(outside, 'coverage', 'sentinel.txt'), 'keep');
    symlinkSync(outside, join(root, '.artifacts'));

    const result = runClean(root);

    expect(result.status).not.toBe(0);
    expect(existsSync(join(outside, 'coverage', 'sentinel.txt'))).toBe(true);
  });

  it('refuses an ordinary file at an owned directory path', () => {
    const root = createFixture();
    writeFileSync(join(root, 'coverage'), 'keep');

    const result = runClean(root);

    expect(result.status).not.toBe(0);
    expect(existsSync(join(root, 'coverage'))).toBe(true);
  });

  it('removes the unit gate\'s two report files and keeps every other file under .artifacts', () => {
    const root = createFixture();
    mkdirSync(join(root, '.artifacts'), { recursive: true });
    writeFileSync(join(root, '.artifacts', 'vitest-report.json'), '{}');
    writeFileSync(join(root, '.artifacts', 'vitest-run.log'), 'run');
    writeFileSync(join(root, '.artifacts', 'sentinel.txt'), 'keep');

    const result = runClean(root);

    expect(result.status).toBe(0);
    expect(existsSync(join(root, '.artifacts', 'vitest-report.json'))).toBe(false);
    expect(existsSync(join(root, '.artifacts', 'vitest-run.log'))).toBe(false);
    expect(existsSync(join(root, '.artifacts', 'sentinel.txt'))).toBe(true);
  });

  it('refuses a directory at an owned file path', () => {
    const root = createFixture();
    mkdirSync(join(root, '.artifacts', 'vitest-run.log'), { recursive: true });
    writeFileSync(join(root, '.artifacts', 'vitest-run.log', 'inside.txt'), 'keep');

    const result = runClean(root);

    expect(result.status).not.toBe(0);
    expect(existsSync(join(root, '.artifacts', 'vitest-run.log', 'inside.txt'))).toBe(true);
  });

  it('refuses path arguments', () => {
    const root = createFixture();

    const result = runClean(root, ['outside']);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('accepts no path arguments');
  });
});
