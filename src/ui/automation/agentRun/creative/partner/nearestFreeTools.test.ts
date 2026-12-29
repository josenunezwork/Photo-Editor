// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { renderHook } from '@testing-library/react';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { openCommandReader } from '@/lib/command/learned/commandReader';
import { setCommandReader } from '@/lib/command/learned/learnedCommands';
import { windowsWishedFor } from '@/lib/command/windowWishes';
import { readAskToolOffer, type AskToolOffer } from './askEnginePrompt';
import { nearestFreeTools } from './nearestFreeTools';
import { useAskToolOffer } from './useAskToolOffer';

const commands = PINNED_EDITOR_COMMANDS.map(({ id, title, group }) => ({ id, title, group, enabled: true, automation: { id }, run: () => undefined })) as unknown as PaletteCommand[];
beforeAll(() => setCommandReader(openCommandReader(new Uint8Array(readFileSync('src/lib/command/learned/commandReader.bin')).buffer)));
afterAll(() => setCommandReader(null));

it('finds the free tool in what a stranger writes, and none where only a model can do it or nothing is asked', () => {
  const first = (words: string) => nearestFreeTools(commands, words)[0]?.id.split('.').at(-1);
  expect(first('This is my mother in 1962 and there are spots all over the picture. I would be so grateful if someone could clean it up.')).toBe('restore-old-photo');
  expect(['My boy loves cowboys. Could anybody make it look as if our dog is riding a horse?', 'Could someone please put a spaceship over the street and a few people running away?',
    'We had a lovely day at the lake.', 'don’t change the background'].map(first)).toEqual([undefined, undefined, undefined, undefined]);
});

it('guesses no tool for a question of taste, nor for a word about what the last button made', () => {
  expect(nearestFreeTools(commands, 'Which one would you print for the front cover of the shop flyer?')).toEqual([]);
  const last = { id: 'editor.layer.add-text-layer', title: 'Add Text Layer', group: 'Layer', words: 'write "Summer sale" at the top' };
  const offered = (words: string, after: typeof last | null) => readAskToolOffer(commands, [words], words, false, after).nearest === true;
  const words = 'Could it be in white? The blue is too dark.';
  expect([offered(words, last), offered(words, null)]).toEqual([false, true]);
});

it('shows a window for its own wish, and only one the menu says a person opens', () => {
  const ids = ['image.same-in-another-size', 'file.new-from-photos', 'file.new-calendar', 'file.make-a-film', 'edit.give-edit'].map(id => `editor.${id}`);
  const windows = ids.map(id => ({ id, title: id, group: 'File', enabled: true, humanOnly: true, opensWindow: true, run: () => undefined })) as unknown as PaletteCommand[];
  const wished = (words: string) => windowsWishedFor(windows, words).map(({ id }) => id);
  expect(['I need a square and a tall version of this', 'put these three photos next to each other in one picture', 'turn these into a wall calendar', 'make a short film of our trip', 'do the same to the other photos'].flatMap(wished)).toEqual(ids);
  expect(['what is a collage?', 'make the calendar on the wall brighter', 'make it look like a film still', 'make a square crop'].flatMap(wished)).toEqual([]);
  expect(windowsWishedFor(windows.map(({ opensWindow: _, ...command }) => command), 'make a collage of these')).toEqual([]);
});

it('leaves the buttons under a message in place when the first press has changed the photo', () => {
  const [fill, brush] = ['editor.edit.content-aware-fill', 'editor.tool.heal'].map(id => commands.find(command => command.id === id)!), words = 'take the ladle out';
  const offer = (command: PaletteCommand): AskToolOffer => ({ commands: [command], words: new Map([[command.id, words]]), numbered: false, missed: [], answersMessage: true, complete: true });
  const { result, rerender } = renderHook(({ read, takenUp }) => useAskToolOffer(read, 'message', takenUp, commands).offer?.commands.map(({ id }) => id), { initialProps: { read: offer(fill!), takenUp: false } });
  rerender({ read: { ...offer(brush!), nearest: true }, takenUp: true });
  expect(result.current).toEqual([fill!.id]);
  // An Undo brings Ask's own answer back beside the message, and still no guess takes the place of the click.
  rerender({ read: { ...offer(brush!), nearest: true }, takenUp: false });
  expect(result.current).toEqual([fill!.id]);
});
