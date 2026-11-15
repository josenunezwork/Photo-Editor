import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  architectureMapDiff,
  architecturePathReferences,
  assertArchitectureMapDiff,
  checkArchitectureMap,
  documentedSourceDirectories,
  invalidArchitecturePathReferences,
  isDirectArchitectureMapEntry,
} from './check-architecture-map';

const fixtureAgents = `
# Contract

## Directory layout
\`\`\`
src/
  model/
  ui/
    panels/
  lib/
    project/
    pixelOps/
  types/
\`\`\`
`;

const documentedDirectories = documentedSourceDirectories(fixtureAgents);
const existingPaths = new Set([
  ...documentedDirectories,
  'scripts/check-one.ts',
  'src/model/Layer.ts',
  'src/ui/panels/Panel.tsx',
]);
const pathExists = (path: string): boolean => existingPaths.has(path);

const passingArchitecture = `
# Architecture fixture

- \`src/\` is the application root.
- \`src/model/\` owns model records; see \`src/model/Layer.ts\`.
- \`src/ui/\` contains presentation and \`src/ui/panels/\` contains panels.
- \`src/lib/\` contains domain helpers; \`src/lib/project/\` owns codecs.
- The uniquely named \`pixelOps/\` directory owns lazy CPU operations.
- \`src/types/\` contains ambient declarations.
- The gate is \`scripts/check-one.ts\`.
`;

describe('architecture directory and path map', () => {
  it('passes a fixture using exact paths and one unambiguous backticked directory name', async () => {
    const diff = await architectureMapDiff(
      passingArchitecture,
      documentedDirectories,
      pathExists,
    );

    expect(diff).toEqual({
      invalidPaths: [],
      missingDirectories: [],
      missingPaths: [],
      staleExemptions: [],
    });
    expect(() => assertArchitectureMapDiff(diff)).not.toThrow();
  });

  it('fails closed and names a documented directory removed from the architecture map', async () => {
    const withoutPanels = passingArchitecture.replace(' and `src/ui/panels/` contains panels', '');
    expect(withoutPanels).not.toBe(passingArchitecture);

    const diff = await architectureMapDiff(withoutPanels, documentedDirectories, pathExists);
    expect(diff.missingDirectories).toEqual(['src/ui/panels']);
    expect(() => assertArchitectureMapDiff(diff)).toThrow(
      /Documented source directories missing from the architecture map:\n\x20{2}- src\/ui\/panels/,
    );
  });

  it('fails closed and names a rooted architecture path absent from disk', async () => {
    const withRetiredPath = `${passingArchitecture}\nFormerly \`src/ui/retired/Panel.tsx\`.`;
    const diff = await architectureMapDiff(withRetiredPath, documentedDirectories, pathExists);

    expect(diff.missingPaths).toEqual(['src/ui/retired/Panel.tsx']);
    expect(() => assertArchitectureMapDiff(diff)).toThrow(
      /Repository paths named by the architecture map that do not exist:\n\x20{2}- src\/ui\/retired\/Panel\.tsx/,
    );
  });

  it('does not let a file reference or a glob imply child-directory coverage', async () => {
    const architecture = passingArchitecture
      .replace('`src/ui/panels/`', '`src/ui/panels/Panel.tsx`')
      .replace('`src/ui/`', '`src/ui/**`');
    const diff = await architectureMapDiff(architecture, documentedDirectories, pathExists);

    expect(diff.missingDirectories).toEqual(['src/ui/panels']);
    expect(diff.missingPaths).toEqual([]);
  });

  it('accepts a backticked basename only when it identifies one documented directory', async () => {
    const directories = ['src', 'src/one', 'src/one/project', 'src/two', 'src/two/project'];
    const architecture = '`src/` `src/one/` `src/two/` `project/`';
    const diff = await architectureMapDiff(
      architecture,
      directories,
      (path) => directories.includes(path),
    );

    expect(diff.missingDirectories).toEqual(['src/one/project', 'src/two/project']);
  });

  it('normalizes prose punctuation and a terminal recursive glob for existence checks', () => {
    expect(architecturePathReferences([
      '`src/model/`.',
      '`src/model/Layer.ts`.',
      '`src/ui/**`',
      '`scripts/check-one.ts`',
    ].join(' '))).toEqual([
      'scripts/check-one.ts',
      'src/model',
      'src/model/Layer.ts',
      'src/ui',
    ]);
  });

  it('rejects unsupported wildcards and invalid path segments without truncating them', async () => {
    const architecture = [
      passingArchitecture,
      '`src/model/?`',
      '`src/model/[retired]/`',
      '`src/model/{old,new}/`',
      '`src/model/../outside`',
      '`src/model/..`',
      '`src/model/.`',
      '`src/model//`',
      '`src/model/./Layer.ts`',
    ].join('\n');
    const invalidPaths = invalidArchitecturePathReferences(architecture);
    const diff = await architectureMapDiff(architecture, documentedDirectories, pathExists);

    expect(invalidPaths).toEqual([
      'src/model/..',
      'src/model/../outside',
      'src/model/.',
      'src/model/./Layer.ts',
      'src/model//',
      'src/model/?',
      'src/model/[retired]/',
      'src/model/{old,new}/',
    ].sort());
    expect(diff.invalidPaths).toEqual(invalidPaths);
    expect(() => assertArchitectureMapDiff(diff)).toThrow(
      /Invalid repository path expressions named by the architecture map:/u,
    );
  });

  it('normalizes fragments and line anchors before Markdown closing punctuation', () => {
    expect(architecturePathReferences([
      '(src/model/Layer.ts#model-record).',
      '(src/ui/panels/Panel.tsx:12:4).',
    ].join(' '))).toEqual([
      'src/model/Layer.ts',
      'src/ui/panels/Panel.tsx',
    ]);
  });

  it('defers directory coverage while keeping missing cited paths red', async () => {
    const options = { architectureSource: '`src/model/Layer.ts`', documentedDirectories, pathExists, completeness: false };
    await expect(checkArchitectureMap(options)).resolves.toBeDefined();
    await expect(checkArchitectureMap({ ...options, completeness: true })).rejects.toThrow('missing from the architecture map');
    await expect(checkArchitectureMap({ ...options, architectureSource: '`src/missing.ts`' })).rejects.toThrow('do not exist');
  });

  it('supports fixture injection through the exported checker', async () => {
    await expect(checkArchitectureMap({
      architectureSource: passingArchitecture,
      documentedDirectories,
      pathExists,
    })).resolves.toEqual({
      documentedDirectoryCount: documentedDirectories.length,
      checkedDirectoryCount: documentedDirectories.length,
      checkedPathCount: 9,
    });
  });
});

describe('architecture checker CLI boundary', () => {
  beforeEach(() => {
    // Undefined arguments use the helper's environment default: model a bare launcher explicitly.
    vi.stubEnv('npm_lifecycle_event', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('runs only for its npm lifecycle or exact entry module', () => {
    const modulePath = fileURLToPath(new URL('./check-architecture-map.ts', import.meta.url));

    expect(isDirectArchitectureMapEntry('docs:check:architecture', '/tmp/vite-node', import.meta.url)).toBe(true);
    expect(isDirectArchitectureMapEntry(undefined, modulePath, new URL('./check-architecture-map.ts', import.meta.url).href)).toBe(true);
    expect(isDirectArchitectureMapEntry(
      undefined,
      '/tmp/vite-node',
      new URL('./check-architecture-map.ts', import.meta.url).href,
      [modulePath],
    )).toBe(true);
    expect(isDirectArchitectureMapEntry(
      undefined,
      '/tmp/vite-node',
      new URL('./check-architecture-map.ts', import.meta.url).href,
      [],
      true,
    )).toBe(false);
    expect(isDirectArchitectureMapEntry(
      undefined,
      '/tmp/vite-node',
      new URL('./check-architecture-map.ts', import.meta.url).href,
      [],
    )).toBe(true);
    expect(isDirectArchitectureMapEntry(
      'npx',
      '/tmp/vite-node',
      new URL('./check-architecture-map.ts', import.meta.url).href,
      [],
    )).toBe(true);
    expect(isDirectArchitectureMapEntry(
      'docs:check',
      '/tmp/vite-node',
      new URL('./check-architecture-map.ts', import.meta.url).href,
      ['scripts/check-docs.ts'],
    )).toBe(false);
    vi.stubEnv('npm_lifecycle_event', 'test:coverage');
    expect(isDirectArchitectureMapEntry(
      undefined,
      '/tmp/vite-node',
      new URL('./check-architecture-map.ts', import.meta.url).href,
      [],
      false,
    )).toBe(false);
  });
});
