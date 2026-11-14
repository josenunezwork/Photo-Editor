import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { editorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import { askEditorCommands } from './askEditorCommands';
import { commandAliasKeywords } from './commandAliases';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';

interface Item { label: string; commandId?: string; children?: Item[] }
interface Surface { surface: string; menus: { label: string; items: Item[] }[] }
const surfaces = JSON.parse(readFileSync('src/ui/layout/MenuBar.menuTreePin.json', 'utf8')) as Surface[];
const commands: PaletteCommand[] = [];
function visit(items: Item[], group: string) {
  for (const item of items) {
    if (item.children) { visit(item.children, group); continue; }
    if (item.label === '-') continue;
    const title = item.label.replace(/^✓\s*/u, '').replace(/…$/u, '').trim();
    const id = item.commandId ?? editorCommandAutomationMeta(group, title).id;
    commands.push({ id, title, group, keywords: commandAliasKeywords(title), enabled: true, run: () => {} });
  }
}
for (const menu of surfaces.find(surface => surface.surface === 'pro-with-document')!.menus) visit(menu.items, menu.label);
commands.push({ id: 'tool.crop', title: 'Crop', group: 'Tools', keywords: commandAliasKeywords('Crop'), enabled: true, run: () => {} });

const id = (title: string) => commands.find(command => command.title === title)!.id;

describe('Ask editor command offers', () => {
  it.each([
    ['rotate left', [id('Rotate Layer 90° CCW')]],
    ['crop to square', []],
    ['straighten', [id('Free Transform'), 'tool.crop']],
    ['flip it', []],
    ['remove the background', ['editor.select.subject', 'editor.select.background']],
    ['select the subject', ['editor.select.subject']],
    ['blur the background', [id('Gaussian Blur')]],
    ['add a border', [id('Canvas Size')]],
    ['resize for instagram', []],
    ['export as jpeg', []],
    ['add text', [id('Add Text Layer')]],
    ['make it look professional', []],
    ['crop', ['tool.crop']],
    ['rotate', [id('Rotate 90° CW')]],
    ['flip horizontal', [id('Flip Horizontal')]],
    ['image size', [id('Image Size')]],
    ['marketplace', ['editor.file.make-marketplace-ready-images']],
    ['a cat on the moon', []],
    ['', []],
    ['   ', []],
  ])('%s offers only the named ids', (words, expected) => {
    const offered = askEditorCommands(commands, words);
    expect(offered.map(command => command.id)).toEqual(expected);
    if (offered.length) expect(offered[0]).toBe(rankPaletteCommands(commands, words)[0]!.command);
    expect(commands.filter(command => !expected.includes(command.id)).every(command => !offered.includes(command))).toBe(true);
  });

  it('keeps disabled choices and their own reason, without running anything', () => {
    let ran = false;
    const disabled = { ...commands.find(command => command.id === 'editor.select.background')!, enabled: false,
      disabledReason: 'Select a pixel layer', run: () => { ran = true; } };
    expect(askEditorCommands([disabled], 'remove the background')).toEqual([disabled]);
    expect(ran).toBe(false);
  });

  it('caps exact alternatives at three and does not include weaker fuzzy alternatives', () => {
    const base = commands[0]!;
    const exact = Array.from({ length: 5 }, (_, index) => ({ ...base, id: String(index), title: 'Unique', keywords: 'precise phrase' }));
    const fuzzy = { ...base, id: 'fuzzy', title: 'Unrelated', keywords: 'precision phrasing' };
    const result = askEditorCommands([...exact, fuzzy], 'precise phrase');
    expect(result).toHaveLength(3);
    expect(result).not.toContain(fuzzy);
  });
});
