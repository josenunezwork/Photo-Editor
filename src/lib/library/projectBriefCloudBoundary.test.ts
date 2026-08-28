import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SYNC_ENGINE_PATH = fileURLToPath(new URL('../hosted/syncEngine.ts', import.meta.url));

function toSyncableProjectSource(): string {
  const source = readFileSync(SYNC_ENGINE_PATH, 'utf8');
  const start = source.indexOf('function toSyncableProject(');
  const end = source.indexOf('\n}\n', start);
  if (start < 0 || end < 0) {
    throw new Error('Could not isolate toSyncableProject in syncEngine.ts.');
  }
  return source.slice(start, end + 2);
}

describe('standing project brief Cloud boundary', () => {
  it('keeps the outbound project projection on its accepted seven-key allowlist', () => {
    const projection = toSyncableProjectSource();
    const returnObject = /\n {2}return \{\n([\s\S]*?)\n {2}\};/u.exec(projection)?.[1];
    if (!returnObject) {
      throw new Error('Could not isolate the toSyncableProject return object.');
    }

    const keys = [...returnObject.matchAll(/^\s*([A-Za-z][A-Za-z0-9]*)(?::|,)/gmu)]
      .map((match) => match[1]);
    expect(keys).toEqual(['id', 'name', 'notes', 'colorTag', 'createdAt', 'updatedAt', 'documents']);
    expect(projection).not.toMatch(/\b(?:brief|decisions)\b/u);
  });
});
