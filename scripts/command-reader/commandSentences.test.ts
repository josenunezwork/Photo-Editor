import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { openCommandReader } from '@/lib/command/learned/commandReader';
import { commandCertainty, nearestInsteadOfACard, ONLY_BY_NAME, setCommandReader } from '@/lib/command/learned/learnedCommands';
import { sameAction } from './sentences';

it('has sentences for every command of the catalog, and the trained file knows it', () => {
  const folder = new URL('./sentences/', import.meta.url);
  const said = new Set(readdirSync(folder).flatMap(name => readFileSync(new URL(name, folder), 'utf8').split('\n').filter(line => line.startsWith('# ')).map(line => line.slice(2).trim())));
  const file = readFileSync(new URL('../../src/lib/command/learned/commandReader.bin', import.meta.url));
  const known = new Set(openCommandReader(new Uint8Array(file).buffer).ids);
  // To mend: write about 40 sentences under `# <id>` in sentences/, then run scripts/command-reader/train.ts.
  expect(PINNED_EDITOR_COMMANDS.map(({ id }) => id).filter(id => !said.has(id) || !known.has(sameAction(id)))).toEqual([]);
});

it('offers what Undo cannot bring back only when the words name it', () => {
  const undoBringsBack = ['cut-pixels', 'cut-pixels-at-25-percent', 'cut-pixels-at-50-percent', 'cut-pixels-at-75-percent', 'remove-red-eye', 'crop-to-selection', 'flatten-image', 'apply-layer-mask',
    'crop-layer-to-canvas', 'crop-layer-to-selection', 'delete-layer', 'delete-layer-mask', 'delete-selected-layers', 'merge-down', 'rasterize-text-layer'];
  // A new command that takes something away belongs in one of the two lists.
  const takesAway = PINNED_EDITOR_COMMANDS.filter(({ sideEffect }) => sideEffect === 'destructive').map(({ id }) => id);
  expect(takesAway.filter(id => !undoBringsBack.includes(id.split('.').at(-1)!)).sort()).toEqual(Object.keys(ONLY_BY_NAME).sort());
  setCommandReader(openCommandReader(new Uint8Array(readFileSync(new URL('../../src/lib/command/learned/commandReader.bin', import.meta.url))).buffer));
  try {
    expect(commandCertainty('remove the steps')).toBe(0);
    expect(commandCertainty('wipe my history')).toBeGreaterThan(0.6);
  } finally { setCommandReader(null); }
});

it('knows a job of the app where the words read like a wish for a new picture, so that no paid card opens for it', () => {
  const commands = PINNED_EDITOR_COMMANDS.map(({ id, title, group }) => ({ id, title, group, automation: { id }, run: () => undefined })) as unknown as Parameters<typeof nearestInsteadOfACard>[0];
  setCommandReader(openCommandReader(new Uint8Array(readFileSync(new URL('../../src/lib/command/learned/commandReader.bin', import.meta.url))).buffer));
  try {
    const first = (words: string) => nearestInsteadOfACard(commands, words)[0]?.id.split('.').at(-1);
    expect(['hide the solar panels', 'fill it with clouds', 'make it look like portra', 'take the lamp out'].map(first)).toEqual(['content-aware-fill', 'clouds', 'portra-soft', 'content-aware-fill']);
    expect(['put it in space', 'fix her hair', 'add a dog on the sofa'].map(first)).toEqual([undefined, undefined, undefined]);
  } finally { setCommandReader(null); }
});
