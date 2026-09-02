import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { evaluateCommandPaletteArtifact } from './check-command-palette-boundary';

const fixtures: string[] = [];

function makeArtifact(kind: 'hosted' | 'standalone'): string {
  const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-command-palette-'));
  fixtures.push(dist);
  mkdirSync(resolve(dist, 'assets'));
  writeFileSync(resolve(dist, 'assets/CommandPalette-test.js'), 'export {};');
  writeFileSync(resolve(dist, 'assets/CommandPalette-test.js.map'), JSON.stringify({ sources: [
    '../../src/ui/layout/CommandPalette.tsx',
    '../../src/lib/command/commandPalette.ts',
    '../../src/lib/shell/favoriteCommands.ts',
  ] }));
  writeFileSync(resolve(dist, 'assets/index-test.js.map'), JSON.stringify({ sources: ['../../src/lib/command/commandPaletteCore.ts'] }));
  if (kind === 'standalone') {
    writeFileSync(resolve(dist, 'manifest.webmanifest'), '{}');
    writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./assets/CommandPalette-test.js']));
  }
  return dist;
}

afterEach(() => {
  while (fixtures.length > 0) rmSync(fixtures.pop()!, { force: true, recursive: true });
});

describe('command palette built artifact evaluator', () => {
  it('requires the palette asset in a standalone install precache', () => {
    expect(evaluateCommandPaletteArtifact(makeArtifact('standalone'))).toEqual([]);
  });

  it('accepts hosted output without a service-worker precache while retaining sourcemap proof', () => {
    expect(evaluateCommandPaletteArtifact(makeArtifact('hosted'))).toEqual([]);
  });
});
