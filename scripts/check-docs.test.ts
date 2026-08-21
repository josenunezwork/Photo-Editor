import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

import {
  assertSourceDirectoryLayout,
  sourceDirectories,
  sourceDirectoryLayoutDiff,
} from './check-docs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

let agentsSource = '';
let actualDirectories: string[] = [];

beforeAll(async () => {
  [agentsSource, actualDirectories] = await Promise.all([
    readFile(new URL('../AGENTS.md', import.meta.url), 'utf8'),
    sourceDirectories(repoRoot),
  ]);
});

describe('AGENTS.md source-directory contract', () => {
  it('passes against the real repository tree', () => {
    expect(sourceDirectoryLayoutDiff(agentsSource, actualDirectories)).toEqual({
      missingFromDocumentation: [],
      staleInDocumentation: [],
    });
    expect(() => assertSourceDirectoryLayout(agentsSource, actualDirectories)).not.toThrow();
  });

  it('fails closed and names a real directory removed from the documentation', () => {
    const withoutSecurityDirectory = agentsSource.replace(/^\x20{4}security\/.*\n/m, '');
    expect(withoutSecurityDirectory).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withoutSecurityDirectory, actualDirectories)).toThrow(
      /Directories missing from the documented tree:\n\x20{2}- src\/lib\/security/,
    );
  });

  it('covers the extra architectural depth of the automation domains', () => {
    const withoutStudioDomain = agentsSource.replace(/^\x20{6}studio\/.*\n/m, '');
    expect(withoutStudioDomain).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withoutStudioDomain, actualDirectories)).toThrow(
      /Directories missing from the documented tree:\n\x20{2}- src\/lib\/automation\/studio/,
    );
  });

  it('names a documented directory that no longer exists', () => {
    const withRetiredDirectory = agentsSource.replace(
      /^(\x20{2}types\/.*)$/m,
      '$1\n  retired/         ',
    );
    expect(withRetiredDirectory).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withRetiredDirectory, actualDirectories)).toThrow(
      /Documented directories that no longer exist:\n\x20{2}- src\/retired/,
    );
  });

  it('rejects trailing prose on a directory entry instead of ignoring the line', () => {
    const withMalformedDirectory = agentsSource.replace(
      /^(\x20{2}types\/.*)$/m,
      '$1\n  retired/ trailing prose',
    );
    expect(withMalformedDirectory).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withMalformedDirectory, actualDirectories)).toThrow(
      /malformed Directory layout entry:.*retired\/ trailing prose/,
    );
  });

  it('rejects whitespace before a directory slash instead of ignoring the line', () => {
    const withMalformedDirectory = agentsSource.replace(
      /^(\x20{2}types\/.*)$/m,
      '$1\n  retired / # stale fixture entry',
    );
    expect(withMalformedDirectory).not.toBe(agentsSource);

    expect(() => assertSourceDirectoryLayout(withMalformedDirectory, actualDirectories)).toThrow(
      /malformed Directory layout entry:.*retired \/ # stale fixture entry/,
    );
  });
});
