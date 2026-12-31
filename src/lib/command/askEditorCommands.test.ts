import { describe, expect, it, vi } from 'vitest';
import { CROP_PRESETS } from '@/tools/cropPresets';
import { TOOL_LABELS } from '@/model/toolRegistry';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { askEditorCommands, sureCommands } from './askEditorCommands';
import { imageEngineFallbackKind } from './imageEngineFallbackKind';
import { commandPaletteToolTitle } from './commandPaletteCore';
import { commandAliasKeywords, isJpegRepairRequest } from './commandAliases';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';
import { searchPaletteCommands } from './commandPaletteSearch';

// The words are matched against the menu commands MenuBar really registers, as the catalog pin records them.
// Tools and crop presets come from their own registries below, under the ids Ask looks up.
const commands: PaletteCommand[] = PINNED_EDITOR_COMMANDS.filter(({ group }) => group !== 'Tools' && group !== 'Tool Options').map(({ id, title, group }) => (
  { id, title, group, keywords: commandAliasKeywords(title), enabled: true, run: () => {} }));
// The pin is sorted by id, but equal matches are offered in menu order: these rows stand above the ones they tie with.
const aboveTheirTies = ['editor.file.save-project', 'editor.select.subject', 'editor.image.normal-map'];
commands.sort((a, b) => Number(aboveTheirTies.includes(b.id)) - Number(aboveTheirTies.includes(a.id)));
for (const [tool, title] of Object.entries(TOOL_LABELS)) {
  commands.push({ id: 'tool.' + tool, title: commandPaletteToolTitle(tool, title), group: 'Tools', keywords: commandAliasKeywords(title), enabled: true, run: () => {} });
}

for (const preset of CROP_PRESETS.filter(preset => preset.value !== 'free')) {
  commands.push({ id: 'tool-options:crop:' + preset.id, title: preset.title, group: 'Tool Options', enabled: true, run: () => {} });
}

const id = (title: string) => commands.find(command => command.title === title)!.id;

describe('Ask editor command offers', () => {
  it('turns and mirrors the whole photo without asking a model, and leaves every other sentence alone', () => {
    const sure = (words: string): readonly string[] => sureCommands(commands, words).map(command => command.id);
    expect(['Turn left.', 'please rotate the photo to the right', 'rotate 90 degrees clockwise', 'turn it upside down', 'mirror my photo', 'flip it vertically'].map(sure)).toEqual([['editor.image.rotate-90-ccw'], ['editor.image.rotate-90-cw'], ['editor.image.rotate-90-cw'], ['editor.image.rotate-180'], ['editor.image.flip-horizontal'], ['editor.image.flip-vertical']]);
    for (const words of ['turn the mug to the left', 'turn left and make it brighter', 'rotate 45 degrees', 'rotate 90 degrees', 'flip it', 'mirror the logo', 'turn it right side up and crop']) expect(sure(words), words).toEqual([]);
  });

  it('never offers a switch that would do the opposite', () => {
    const rulers = commands.find(command => command.id === 'editor.view.toggle-rulers')!;
    const reads = (title: string, words: string) => askEditorCommands([{ ...rulers, title, enabled: true }], words, true).map(command => [command.title, command.enabled]);
    for (const words of ['hide the rulers', 'please turn off the rulers']) expect([reads('Hide Rulers', words), reads('Show Rulers', words)], words).toEqual([[['Hide Rulers', true]], [['Hide Rulers', false]]]);
    expect([reads('Show Rulers', 'show the rulers'), reads('Hide Rulers', 'show the rulers')]).toEqual([[['Show Rulers', true]], [['Show Rulers', false]]]);
  });

  it.each([
    ['rotate left', [id('Rotate 90° CCW'), id('Rotate Layer 90° CCW')]],
    ['crop to square', ['tool-options:crop:square', 'tool.crop']],
    ['straighten', [id('Free Transform'), 'tool.transform', 'tool.crop']],
    ['flip it', [id('Flip Horizontal'), id('Flip Vertical')]],
    ['remove the background', ['editor.select.subject', 'editor.select.background']],
    ['select the subject', ['editor.select.subject']],
    ['blur the background', [id('Background Blur')]],
    ['add a border', [id('Canvas Size')]],
    ['resize for instagram', [id('Prepare Image Sizes')]],
    ['export as jpeg', [id('Export for Web')]],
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

  it('offers Print when asked to print, not filters that mention printing', () => {
    expect(commands.some(command => command.title === 'Print')).toBe(true);
    expect(askEditorCommands(commands, 'print').map(command => command.id)).toEqual(['editor.file.print']);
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

const phrases: ReadonlyArray<readonly [string, string | null]> = [
  ['crop to square', 'Crop: Square (1:1)'], ['square crop', 'Crop: Square (1:1)'], ['crop 1:1', 'Crop: Square (1:1)'],
  ['crop 16:9', 'Crop: 16:9'], ['crop for instagram', 'Crop: Square (1:1)'], ['crop it for Instagram', 'Crop: Square (1:1)'], ['crop', 'Crop'],
  ['flip it', 'Flip Horizontal'], ['flip', 'Flip Horizontal'], ['mirror it', 'Flip Horizontal'],
  ['flip horizontal', 'Flip Horizontal'], ['flip vertical', 'Flip Vertical'],
  ['resize for instagram', 'Prepare Image Sizes'], ['resize for facebook', 'Prepare Image Sizes'],
  ['resize for web', 'Prepare Image Sizes'], ['resize for email', 'Prepare Image Sizes'],
  ['export as jpeg', 'Export for Web'], ['export as jpg', 'Export for Web'],
  ['export as png', 'Export for Web'], ['export as webp', 'Export for Web'],
  ['save as jpeg', 'Export for Web'], ['download as jpg', 'Export for Web'],
  ['rotate left', 'Rotate 90° CCW'], ['rotate right', 'Rotate 90° CW'], ['turn it', 'Rotate 90° CW'],
  ['add text', 'Add Text Layer'], ['write on it', 'Add Text Layer'],
  ['add a border', 'Canvas Size'], ['frame it', 'Canvas Size'],
  ['make it smaller', 'Image Size'], ['shrink it', 'Image Size'], ['image size', 'Image Size'],
  ['text', 'Text'], ['texture', 'Normal Map'], ['film grain', 'Film Grain'],
  ['blur', 'Gaussian Blur'], ['blur brush', 'Blur / Sharpen Brush'], ['blur and sharpen', 'Blur / Sharpen Brush'],
  ['sharpen the eyes', 'Blur / Sharpen Brush'], ['reduce noise', 'Denoise (Non-Local Means)'], ['reduce the noise', 'Denoise (Non-Local Means)'],
  ['undo', 'Undo'], ['redo', 'Redo'], ['zoom in', 'Zoom In'], ['zoom out', 'Zoom Out'],
  ['fit to screen', 'Fit on Screen'], ['fit on screen', 'Fit on Screen'],
  ['compare', 'Show Before and After'], ['before and after', 'Show Before and After'],
  ['save', 'Save Project'], ['actual size', 'Actual Size'], ['straighten', 'Free Transform'], ['straighten it', 'Free Transform'],
  ['remove the background', 'Subject'], ['select the subject', 'Subject'], ['blur the background', 'Background Blur'],
  ['make it look professional', null], ['make it better', null], ['nice', null],
  ['hello', null], ['what can you do', null], ['remove the car', null], ['remove the person', 'Subject'], ['delete the sky', null], ['warmer', null], ['golden hour', null],
  ['noir', null], ['cooler', null], ['cinematic', null], ['vintage', null],
  ['moody', null], ['dreamy', null], ['more dramatic', null], ['soft and romantic', null],
  ['fix this', null], ['fix that', null], ['fix the photo', null], ['make this better', null],
  ['improve it', null], ['make it look good', null], ['remove', null], ['delete', null],
  ['clean it up for my shop', null], ['clean this up for the store', null],
  ['clean this up for the listing', null], ['clean this up for the website', null],
];

describe('everyday tool requests', () => {
  it('keeps at least sixty distinct phrases, including at least fifteen requests without tool offers', () => {
    expect(phrases.length).toBeGreaterThanOrEqual(60);
    expect(new Set(phrases.map(([phrase]) => phrase)).size).toBe(phrases.length);
    expect(phrases.filter(([, title]) => title === null).length).toBeGreaterThanOrEqual(15);
  });
  it.each(phrases)('%s first offers %s', (phrase, title) => {
    expect(askEditorCommands(commands, phrase)[0]?.title ?? null).toBe(title);
    if (title) expect(rankPaletteCommands(commands, phrase)[0]?.command.title).toBe(title);
  });
});

it('keeps layer rotation as the fallback when the image command is unavailable', () => {
  const layer = commands.find(command => command.title === 'Rotate Layer 90° CCW')!;
  expect(askEditorCommands([layer], 'rotate left')).toEqual([layer]);
});

it('keeps photo rotation and horizontal flipping first even if registration order changes', () => {
  const reversed = [...commands].reverse();
  expect(askEditorCommands(reversed, 'rotate left').map(command => command.title)).toEqual(['Rotate 90° CCW', 'Rotate Layer 90° CCW']);
  expect(askEditorCommands(reversed, 'flip').map(command => command.title)).toEqual(['Flip Horizontal', 'Flip Vertical']);
});

it('offers Print if that exact command is registered', () => {
  const print = { id: 'print', title: 'Print', group: 'File', enabled: true, run: () => {} };
  expect(askEditorCommands([print], 'print')).toEqual([print]);
});

const cropPhrases = [
  ['crop to square', 'square'], ['square crop', 'square'], ['crop 1:1', 'square'],
  ['make it square', 'square'], ['crop for instagram', 'square'],
  ['crop 16:9', '16-9'], ['widescreen crop', '16-9'], ['instagram portrait', '4-5'],
  ['story', '9-16'], ['reel', '9-16'], ['crop 3:2', '3-2'], ['crop 4:3', '4-3'],
  ['crop 4:5', '4-5'], ['crop 9:16', '9-16'], ['crop to original ratio', 'original'], ['crop 13x18', '18-13'],
];
it.each(cropPhrases)('%s offers the exact crop then plain Crop regardless of registration order', (phrase, preset) => {
  for (const catalog of [commands, [...commands].reverse()]) {
    expect(askEditorCommands(catalog, phrase).map(command => command.id)).toEqual(['tool-options:crop:' + preset, 'tool.crop']);
  }
});

it('never offers texture filters for text when the text tool names the request', () => {
  const offered = askEditorCommands(commands, 'text');
  expect(offered.map(command => command.title)).toEqual(['Text']);
  expect(offered.some(command => command.title === 'Normal Map' || command.title === 'Film Grain')).toBe(false);
  expect(askEditorCommands(commands, 'texture').some(command => command.title === 'Normal Map')).toBe(true);
});

it('keeps an unavailable exact Undo offer ahead of incidental runnable history commands', () => {
  const undo = { ...commands.find(command => command.title === 'Undo')!, enabled: false, disabledReason: 'Nothing to undo' };
  const summary = commands.find(command => command.title === 'Copy History Summary')!;
  expect(askEditorCommands([summary, undo], 'undo')[0]).toBe(undo);
  expect(askEditorCommands([summary, undo], 'undo')[0]?.enabled).toBe(false);
});


describe('Ask mask commands', () => {
  const titles = ['Add Mask', 'Hide All', 'Reveal Selection', 'Hide Selection', 'Show Mask Alone', 'Invert Mask', 'Disable Layer Mask', 'Mask to Selection', 'Copy Mask to Layer'];
  const masked = titles.map((title, index) => ({ id: title, title, group: 'Layer', enabled: index >= 4, run: () => {} }));
  it('offers enabled mask inspection and editing before unavailable creation commands', () => {
    expect(askEditorCommands(masked, 'mask').map(command => command.title)).toEqual(['Show Mask Alone', 'Invert Mask', 'Disable Layer Mask']);
    expect(askEditorCommands(masked.map(command => ({ ...command, enabled: !command.enabled })), 'mask')[0]?.title).toBe('Add Mask');
  });
  it.each([
    ['invert the mask', 'Invert Mask'], ['hide the mask', 'Disable Layer Mask'],
    ['turn the mask into a selection', 'Mask to Selection'], ['copy the mask to this layer', 'Copy Mask to Layer'],
  ])('offers %s without executing it', (words, title) => {
    expect(askEditorCommands(masked, words)[0]?.title).toBe(title);
  });
});

it.each(['remove the spot', 'remove this blemish', 'clean up the dust'])('hands %s to the existing heal tool', words => {
  expect(askEditorCommands(commands, words).map(command => command.id)).toEqual(['tool.heal']);
});

it.each([
  'remove the red promotional text',
  'remove the logo in the corner',
  'erase the watermark',
  'delete the stamp',
  'remove the label',
  'remove that object',
])('offers Heal and Clone in deterministic order for %s', words => {
  for (const catalog of [commands, [...commands].reverse()]) {
    expect(askEditorCommands(catalog, words).map(command => command.id)).toEqual(['tool.heal', 'tool.clone']);
  }
  const colonCatalog: PaletteCommand[] = [
    { id: 'tool:clone', title: 'Clone', group: 'Tools', enabled: true, run: () => {} },
    { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: () => {} },
  ];
  expect(askEditorCommands(colonCatalog, words).map(command => command.id)).toEqual(['tool:heal', 'tool:clone']);
});

it.each(['reduce the noise', 'reduce a noise', 'reduce an noise', 'reduce noise', 'make it less grainy', 'less grain', 'clean up the noise', 'denoise'])('offers the same denoise command for %s', words => {
  expect(askEditorCommands(commands, words).map(command => command.title)).toEqual(['Denoise (Non-Local Means)']);
});

it.each([
  ['add the text', 'Add Text Layer'], ['export as a jpeg', 'Export for Web'],
  ['turn the mask into the selection', 'Mask to Selection'], ['crop to a square', 'Crop: Square (1:1)'],
])('ignores articles consistently for %s', (words, title) => {
  expect(askEditorCommands(commands, words)[0]?.title).toBe(title);
});

it.each(['remove the car', 'reduce noise only in the sky', 'make a grain silo', 'add the text and remove the car'])('preserves unmatched meaning in %s', words => {
  expect(askEditorCommands(commands, words)).toEqual([]);
});

it.each([['the curves', 'Curves'], ['a vibrance', 'Vibrance'], ['an exposure', 'Exposure']])('ignores articles for uncurated command titles in %s', (words, title) => {
  expect(askEditorCommands(commands, words)[0]?.title).toBe(title);
});

it('offers Straighten ahead of Free Transform when the Straighten tool command is registered', () => {
  const straighten = {
    id: 'tool-options:crop:straighten',
    title: 'Straighten',
    group: 'Tool Options',
    keywords: commandAliasKeywords('Straighten'),
    enabled: true,
    run: () => {},
  };
  for (const phrase of ['straighten', 'straghten', 'straighten it', 'level the horizon', 'fix the horizon']) {
    expect(askEditorCommands([...commands, straighten], phrase)[0]?.id).toBe('tool-options:crop:straighten');
  }
});

it.each(['extend to square and fill naturally', 'extend canvas to square and fill naturally', 'expand the image to the left'])('offers Canvas Size instead of a crop for %s without invoking it', words => {
  const run = vi.fn();
  const canvas = { ...commands.find(command => command.title === 'Canvas Size')!, run };
  expect(askEditorCommands([...commands.filter(command => command.title !== 'Canvas Size'), canvas], words)).toEqual([canvas]);
  expect(run).not.toHaveBeenCalled();
});

it.each(['replace the background with a sunlit kitchen counter', 'add soft morning light from left and realistic cast shadow'])('does not guess an unrelated tool for %s', words => {
  expect(askEditorCommands(commands, words)).toEqual([]);
});

it.each([['add my logo in the corner', 'editor.file.place-as-layer'], ['put our shop logo on it', 'editor.file.place-as-layer'],
  ['export for a marketplace', 'editor.file.export-as'], ['save it for Etsy', 'editor.file.export-as']])('names the one command that does “%s”', (words, id) => {
  expect(askEditorCommands(commands, words).map(command => command.id)).toEqual([id]);
});

describe('an arrow on the photo', () => {
  const arrow: PaletteCommand = { id: 'tool-options:arrow', title: 'Draw Arrow', group: 'Tool Options',
    keywords: 'arrow add arrow pointer arrowhead line callout point at shape', enabled: true, run: () => {} };
  const offered = (words: string) => askEditorCommands([...commands, arrow], words).map(command => command.id);

  it.each(['draw an arrow to the handle', 'add an arrow', 'Please draw an arrow to the handle', 'put a red arrow pointing at the lid',
    'draw a big red arrow to the handle and the lid', 'can you point an arrow at the lock?', 'draw arrow',
    'make an arrow to the lid', 'make me a red arrow', 'give it an arrow', 'add arrows', 'add red arrow above the text'])('offers the editor’s own arrow for “%s”', words => {
    expect(offered(words)).toEqual([arrow.id]);
  });

  it.each(['remove the arrow', 'make the arrow bigger', 'draw an arrow to the handle and brighten the photo',
    'make arrow bigger', 'make arrows red', 'add text above arrow', 'make this arrow red', 'make an arrow bigger', 'put a label near an arrow', 'add text under arrows'])('does not offer it for “%s”', words => {
    expect(offered(words)).not.toContain(arrow.id);
  });
});

it.each([
  ['blur the back', 'editor.filter.background-blur'],
  ['qr', 'editor.layer.add-qr-code'],
  ['add a barcode', 'editor.layer.add-qr-code'],
  ['id photo', 'editor.file.passport-photo'],
  ['2x2 headshot', 'editor.file.passport-photo'],
  ['curved text', 'tool.text'],
  ['text along a path', 'tool.pen'],
  ['stitch photos', 'editor.file.join-panorama'],
  ['move the cup', 'editor.edit.move-a-thing'],
  ['rearrange the mug', 'editor.edit.move-a-thing'],
  ['fix a typo in the photo', 'editor.edit.change-words-in-photo'],
  ['blur license plate', 'editor.edit.hide-private-details'],
  ['fix blinking in group photo', 'editor.edit.combine-group-photos'],
  ['turn photos into pdf', 'editor.file.convert-photos'],
  ['fix dark circles', 'editor.filter.touch-up-portrait'],
  ['relight the face', 'editor.image.add-light'],
  ['show variations', 'editor.image.choose-by-eye'],
  ['clean up a receipt', 'editor.image.clean-up-page'],
  ['fix faded family picture', 'editor.image.restore-old-photo'],
  ['better sky', 'editor.image.sky'],
  ['change the sky', 'editor.image.sky'],
  ['add person from another photo', 'editor.layer.add-from-another-photo'],
  ['vectorize logo', 'editor.layer.turn-into-shapes'],
  ['magazine cover headline', 'editor.layer.words-on-photo'],
  ['speech bubble', 'tool.shape'],
  ['draw a heart', 'tool.shape'],
])('routes recent tool wording “%s” to %s', (words, expectedId) => {
  expect(askEditorCommands(commands, words).map(command => command.id)).toEqual([expectedId]);
});

it.each([
  ['please bring back the selection I had before, reselect it', []],
  ['fether the selection by 10 pixels', ['editor.select.feather']],
  ['feather the mask 20 px so it looks softer', ['editor.layer.mask-feather']],
  ['roate 90 degrees left', ['editor.image.rotate-90-ccw']],
])('reads the command out of a whole sentence: %s', (words, ids) => {
  expect(askEditorCommands(commands, words, true).map(command => command.id).slice(0, 1)).toEqual(ids);
});

it('keeps select the sky on Select > Sky after merging recent tool aliases', () => {
  expect(askEditorCommands(commands, 'select the sky').map(command => command.id)).toContain('editor.select.sky');
});

it.each([
  ['remove the qr code', 'editor.layer.add-qr-code'],
  ['erase the barcode', 'editor.layer.add-qr-code'],
  ['brighten this group photo', 'editor.edit.combine-group-photos'],
  ['crop the group photo to 4:5', 'editor.edit.combine-group-photos'],
  ['make my passport photo brighter', 'editor.file.passport-photo'],
  ['change the text color to red', 'editor.edit.change-words-in-photo'],
  ['edit the text layer', 'editor.edit.change-words-in-photo'],
  ['flatten the document', 'editor.image.clean-up-page'],
  ['move to front', 'editor.edit.move-a-thing'],
  ['move to back', 'editor.edit.move-a-thing'],
  ['move the guide', 'editor.edit.move-a-thing'],
  ['move it', 'editor.edit.move-a-thing'],
  ['replace the sky with a sunset', 'editor.image.sky'],
  ['new sky', 'editor.image.sky'],
  ['make a new sky', 'editor.image.sky'],
  ['new sky with stars', 'editor.image.sky'],
  ['blur the background and make it warmer', 'editor.filter.background-blur'],
  ['fix the old photo and make it warmer', 'editor.image.restore-old-photo'],
  ['blur faces and crop to square', 'editor.edit.hide-private-details'],
  ['add a title and brighten', 'editor.layer.words-on-photo'],
  ['relight from the left and make it warmer', 'editor.image.add-light'],
  // The verb, the place and the number each make it another command.
  ['hide the qr code', 'editor.layer.add-qr-code'],
  ['rotate the photo 3 degrees to the left', 'editor.image.rotate-90-ccw'],
  ['send this to my friend as a jpg', 'editor.file.export-as'],
  ['the crop came out nice', 'tool.crop'],
  ['make a new one', 'editor.file.new'],
])('does not hijack “%s” to %s', (words, wrongId) => {
  expect(askEditorCommands(commands, words, true).map(command => command.id)).not.toContain(wrongId);
});

describe('JPEG square repair phrases and tool fallback', () => {
  it.each([
    'remove the jpeg artifacts',
    'fix the jpeg squares',
    'compression artifacts',
    "it's pixelated",
    'blocky',
  ])('offers Denoise (not Pixel Art) for “%s”', (words) => {
    const offered = askEditorCommands(commands, words).map((command) => command.title);
    expect(offered).toEqual(['Denoise (Non-Local Means)']);
  });

  it.each([
    'remove the square',
    'remove the squares',
    'hide the square',
    'remove the block',
    'hide the blocks',
    'pixelate this',
  ])('does not match ordinary object-removal or mosaic wording “%s” as JPEG repair', (words) => {
    expect(isJpegRepairRequest(words)).toBe(false);
  });
});

describe('sky moods, room light casts, and search rankings', () => {
  it.each([
    'replace the gray sky with a clear blue sky',
    'replace this gray sky with a clear blue sky',
    'replace the dull sky with a clear blue sky',
    'replace the overcast sky with a sunny sky',
    'replace the washed out sky with a clear blue sky',
    'replace the sky with a clear blue sky',
    'replace the gray sky with a believable better one',
    'make the dull sky brighter',
    'make this gray sky clearer',
  ])('routes natural sky improvement “%s” on device to Sky without engine fallback', (words) => {
    expect(imageEngineFallbackKind(words)).toBeNull();
    expect(sureCommands(commands, words).map(c => c.id)).toEqual(['editor.image.sky']);
    expect(askEditorCommands(commands, words).map(c => c.id)).toEqual(['editor.image.sky']);
  });

  it.each([
    'replace the gray sky with a starry night sky',
    'replace the gray sky with fireworks',
    'replace the gray sky with a galaxy',
    'replace the sky with a sunset',
  ])('keeps invented sky “%s” on the engine background fallback', (words) => {
    expect(imageEngineFallbackKind(words)).toBe('background');
    expect(sureCommands(commands, words)).toEqual([]);
    expect(askEditorCommands(commands, words, true).map(c => c.id)).not.toContain('editor.image.sky');
  });

  it.each([
    'remove the yellow cast from this photo',
    'remove this yellow lamp light from the room',
    'fix the yellow lamp light in this room',
    'fix this blue light in the bathroom',
    'fix the blue light in this bathroom',
    'remove the yellow lamp light and make it look like daylight',
  ])('routes room lamp-cast “%s” to Auto White Balance', (words) => {
    expect(sureCommands(commands, words).map(c => c.id)).toEqual(['editor.image.auto-white-balance']);
  });

  it('includes Auto White Balance for yellow and ranks Print/Collage for a4 in palette search', () => {
    const titleOf = (command: PaletteCommand) => command.title;
    const collage: PaletteCommand = { id: 'editor.file.new-from-photos', title: 'New Collage from Photos', group: 'File', enabled: true, run: () => {} };
    expect(searchPaletteCommands(commands, 'yellow', [], titleOf).matches.map(r => r.command.id)).toContain('editor.image.auto-white-balance');
    expect(searchPaletteCommands([...commands, collage], 'a4', [], titleOf).matches.slice(0, 2).map(r => r.command.id)).toEqual(
      ['editor.file.print', 'editor.file.new-from-photos'],
    );
  });
});
