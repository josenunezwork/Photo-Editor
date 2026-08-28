import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SYNC_ENGINE_SOURCE = readFileSync(
  fileURLToPath(new URL('../hosted/syncEngine.ts', import.meta.url)),
  'utf8',
);

describe('standing project brief Cloud boundary', () => {
  it('keeps the ADR 0002 projection on its exact seven-key allowlist', () => {
    const functionStart = SYNC_ENGINE_SOURCE.indexOf('function toSyncableProject(');
    const returnStart = SYNC_ENGINE_SOURCE.indexOf('\n  return {', functionStart);
    const returnEnd = SYNC_ENGINE_SOURCE.indexOf('\n  };', returnStart);

    expect(functionStart).toBeGreaterThanOrEqual(0);
    expect(returnStart).toBeGreaterThan(functionStart);
    expect(returnEnd).toBeGreaterThan(returnStart);

    const returnSource = SYNC_ENGINE_SOURCE.slice(returnStart, returnEnd);
    const keys = [...returnSource.matchAll(/^\s{4}([A-Za-z][A-Za-z0-9]*)(?::|,)/gm)]
      .map((match) => match[1]);

    expect(keys).toEqual([
      'id',
      'name',
      'notes',
      'colorTag',
      'createdAt',
      'updatedAt',
      'documents',
    ]);
    expect(returnSource).not.toMatch(/\b(?:brief|decisions)\b/u);
    expect(returnSource).not.toMatch(/\.\.\.\s*project\b/u);
  });
});
