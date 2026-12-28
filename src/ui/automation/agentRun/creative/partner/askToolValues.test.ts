import { describe, expect, it } from 'vitest';

import { editorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import type { PaletteCommand } from '@/lib/command/commandPalette';

import { readToolValues } from './askToolValues';

const id = 'editor.layer.add-text-layer';
const command: PaletteCommand = { id, title: 'Add Text Layer', group: 'Layer', enabled: true, run: () => undefined, automation: editorCommandAutomationMeta('Layer', 'Add Text Layer', { id }) };
const read = (words: string) => readToolValues(command, words, { width: 1500, height: 1000, dpi: 72 }, [command]);

describe('new words on the photo', () => {
  it.each([
    ['write SALE at the top', { words: 'SALE', place: 'top' }, '“SALE”, top'],
    ['write SALE big at the top', { words: 'SALE', size: 200, place: 'top' }, '“SALE”, top'],
    ['put 14 Oak Lane in small letters at the bottom', { words: '14 Oak Lane', size: 50, place: 'bottom' }, '“14 Oak Lane”, bottom'],
    ['write "Hello World" in lower case at the top', { words: 'hello world', place: 'top' }, '“hello world”, top'],
    ['write Hello World, no capitals', { words: 'hello world' }, '“hello world”'],
    ['write hello at the top in upper case and big', { words: 'HELLO', size: 200, place: 'top' }, '“HELLO”, top'],
    ['write hello in all caps at the top', { words: 'HELLO', place: 'top' }, '“HELLO”, top'],
    ['write Jenny Clay in a curve at the bottom', { words: 'Jenny Clay', bend: 'arc', place: 'bottom' }, '“Jenny Clay”, bottom, curve'],
    ['write Jenny Clay in a circle', { words: 'Jenny Clay', bend: 'circle' }, '“Jenny Clay”, circle'],
  ])('reads %s', (words, parameters, label) => {
    const values = read(words);
    expect(values).toMatchObject({ parameters, label });
    // The ink is picked on the photo, so it is given only when it was said.
    expect(values!.parameters).not.toHaveProperty('color');
  });
});
