import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { openCommandReader } from '@/lib/command/learned/commandReader';
import { sameAction } from './sentences';

it('has sentences for every command of the catalog, and the trained file knows it', () => {
  const folder = new URL('./sentences/', import.meta.url);
  const said = new Set(readdirSync(folder).flatMap(name => readFileSync(new URL(name, folder), 'utf8').split('\n').filter(line => line.startsWith('# ')).map(line => line.slice(2).trim())));
  const file = readFileSync(new URL('../../src/lib/command/learned/commandReader.bin', import.meta.url));
  const known = new Set(openCommandReader(new Uint8Array(file).buffer).ids);
  // To mend: write about 40 sentences under `# <id>` in sentences/, then run scripts/command-reader/train.ts.
  expect(PINNED_EDITOR_COMMANDS.map(({ id }) => id).filter(id => !said.has(id) || !known.has(sameAction(id)))).toEqual([]);
});
