import { describe, expect, it } from 'vitest';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { askToolsFor } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { askEditorCommands } from './askEditorCommands';
import { commandAliasKeywords } from './commandAliases';
import type { PaletteCommand } from './commandPalette';
import { isOldPhotoRequest } from './oldPhotoRequest';
import { SEARCH_ONLY_PHRASES } from './searchWords';
import { isSpotHealRequest } from './spotHealRequest';

const commands: PaletteCommand[] = PINNED_EDITOR_COMMANDS.map(({ id, title, group }) => ({
  id, title, group, keywords: commandAliasKeywords(title), enabled: true, run: () => {},
}));

describe('what age did to a print', () => {
  it.each([
    'it is faded', "it's faded", 'the photo looks faded', 'this picture has yellowed', 'it has gone all yellowed', 'the print is a bit faded', 'the old print looks washed out',
    'remove the scratches', 'fix the creases', 'get rid of the folds', 'remove scratches and dust', 'repair the cracks in the photo', 'remove the scratch across this print',
    'crop the photo out of the album page', 'cut the picture out of the page',
    'make this look like new', 'make it look new again', 'make this vintage print look like new', 'bring this back to life', 'bring my family photo back to life',
  ])('%s', words => {
    expect(isOldPhotoRequest(words)).toBe(true);
    expect(isSpotHealRequest(words)).toBe(false);
  });

  it.each([
    'make it faded', 'fade it a little', 'matte look', 'a faded look', 'it is washed out', 'it looks yellow',
    'remove the scratch on the table', 'remove the dust spots', 'remove the scratches on the car', 'add scratches', 'crop the photo', 'cut out the person',
  ])('%s stays as it was', words => expect(isOldPhotoRequest(words)).toBe(false));

  it('routes restoration phrases through Ask without hijacking unrelated yellow or look queries', () => {
    expect(askToolsFor(commands, 'make this look like new', 'make this look like new').map(c => c.id)).toEqual(['editor.image.restore-old-photo']);
    expect(askToolsFor(commands, 'bring my family photo back to life', 'bring my family photo back to life').map(c => c.id)).toEqual(['editor.image.restore-old-photo']);
    expect(askEditorCommands(commands, 'fix the yellow').map(c => c.id)).not.toContain('editor.image.restore-old-photo');
    expect(askEditorCommands(commands, 'fix yellow').map(c => c.id)).not.toContain('editor.image.restore-old-photo');
    for (const phrase of ['new look', 'make a new look', 'make a new photo', 'look like']) {
      expect(askEditorCommands(commands, phrase), phrase).toEqual([]);
    }
    expect(SEARCH_ONLY_PHRASES['glare']).toEqual(['Image > Shadows-Highlights']);
    expect(SEARCH_ONLY_PHRASES['make this look like new']).toEqual(['Image > Restore Old Photo']);
  });
});
