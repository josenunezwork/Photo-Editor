import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Built from parts on purpose: a test that spelled the model out would match
 * itself and prove nothing.
 */
const MODEL = ['gemini', '3.6', 'flash'].join('-');

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const WALKED_DIRECTORIES = ['src', 'scripts'] as const;

/**
 * The registry is the single source; the Vite-config plugin keeps one
 * deliberate copy because a value import would pull application code into the
 * config bundle (see the comment at its declaration).
 */
const ALLOWED_FILES: ReadonlySet<string> = new Set([
  'src/lib/automation/provider/providerDefaults.ts',
  'scripts/local-ai-companion-plugin.ts',
]);

/**
 * Test files legitimately assert the wire value — 52 of the string's
 * occurrences were test assertions when this guard was written, and pinning a
 * literal is exactly what they are for. This guard is about *shipping* code.
 */
function isTestFile(path: string): boolean {
  // Shared test data can be imported by several test suites without becoming
  // an application module. Keep its conventional suffix test-only here too.
  return /\.(?:test|testFixtures)\.tsx?$/u.test(path);
}

async function sourceFiles(directory: string): Promise<readonly string[]> {
  const found: string[] = [];
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      if (!/\.tsx?$/u.test(entry.name) || isTestFile(entry.name)) continue;
      found.push(full);
    }
  };
  await walk(join(REPO_ROOT, directory));
  return found;
}

describe('agent-run model literal', () => {
  it('appears in no shipping file outside the registry and its one named exception', async () => {
    const offenders: string[] = [];
    for (const directory of WALKED_DIRECTORIES) {
      for (const file of await sourceFiles(directory)) {
        const relativePath = relative(REPO_ROOT, file).split('\\').join('/');
        if (ALLOWED_FILES.has(relativePath)) continue;
        if ((await readFile(file, 'utf8')).includes(MODEL)) offenders.push(relativePath);
      }
    }
    expect(offenders).toStrictEqual([]);
  });

  it('still declares the model in the registry, so the guard cannot pass vacuously', async () => {
    const registry = await readFile(join(REPO_ROOT, 'src/lib/automation/provider/providerDefaults.ts'), 'utf8');
    expect(registry).toContain(MODEL);
    expect(registry).toContain('GEMINI_AGENT_RUN_MODEL');
  });

  it('keeps the plugin exception spelled out where a reader will see it', async () => {
    const plugin = await readFile(join(REPO_ROOT, 'scripts/local-ai-companion-plugin.ts'), 'utf8');
    expect(plugin).toContain('GEMINI_AGENT_RUN_MODEL');
  });
});
