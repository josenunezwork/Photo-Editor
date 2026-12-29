import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { readAskToolOffer } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { runWithValues } from '@/ui/automation/agentRun/creative/partner/askToolValues';
import { hasNamedLayerAskOffer, offerThatAnswersAll } from '@/ui/automation/agentRun/creative/partner/useAskToolOffer';
import { askEditorCommands } from './askEditorCommands';
import { readCommandFollowUp } from './commandFollowUp';
import type { PaletteCommand } from './commandPaletteCore';
import { layerCommandLine, readLayerCommandId, type LayerPage } from './layerNames';
import { sayFollowUpInFull } from './steps/sayFollowUpInFull';
import { readTextLayerValues } from './values/textLayerWishes';

const command = (id: string, title: string, group = 'Layer'): PaletteCommand => ({ id, title, group, enabled: true, run: () => undefined });
const commands = [
  command('editor.layer.delete-layer', 'Delete Layer'),
  command('editor.layer.align-layer-left', 'Align Layer Left'),
  command('editor.layer.align-layer-top', 'Align Layer Top'),
  command('editor.layer.snap-layer-to-canvas-bottom-right', 'Snap Layer to Canvas Bottom Right'),
  command('editor.layer.snap-layer-to-canvas-top-left', 'Snap Layer to Canvas Top Left'),
  command('editor.layer.center-text-in-canvas', 'Center Text in Canvas'),
  command('editor.layer.change-text', 'Change Text'),
  command('editor.layer.add-text-layer', 'Add Text Layer'),
  command('editor.layer.toggle-layer-lock', 'Lock Layer'),
  command('editor.edit.free-transform', 'Free Transform', 'Edit'),
  command('editor.edit.move-a-thing', 'Move a Thing', 'Edit'),
  command('editor.image.image-size', 'Image Size', 'Image'),
  command('editor.view.zoom-in', 'Zoom In', 'View'),
];
const layer = (id: string, name: string, size: number, more = {}) => ({ ...createRasterLayer({ id, name, width: size, height: size }), ...more });
const textLayer = (id: string, name: string, content: string, more: Partial<ReturnType<typeof createTextContent>> = {}) =>
  layer(id, name, 1000, { text: { ...createTextContent(1000, 1000), content, fontSize: 60, color: '#ffffff', bold: false, fontWeight: 400, ...more } });
const page: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [
  layer('photo', 'lamp.jpg', 1000), layer('words', 'Text', 1000, { text: { ...createTextContent(1000, 1000), content: 'Summer Sale' } }),
  layer('low', 'Badge', 100), layer('high', 'Badge', 100), layer('held', 'Logo', 100, { locked: true })] };
const offers = (words: string, on: LayerPage = page) => askEditorCommands(commands, words, true, on).map(({ id, title, enabled }) => ({ ...readLayerCommandId(id), title, enabled }));

describe('a layer called by its name', () => {
  it('deletes the layer that was named, not the active one', () => {
    expect(offers('delete the headline')).toEqual([{ commandId: 'editor.layer.delete-layer', layerId: 'words', title: 'Delete “Summer Sale”', enabled: true }]);
  });
  it('offers both layers of one name, the upper one first', () => {
    expect(offers('delete the badge').map(({ layerId }) => layerId)).toEqual(['high', 'low']);
  });
  it('does not move a locked layer, and offers to unlock it', () => {
    expect(offers('move the logo to the left')).toEqual([
      { commandId: 'editor.layer.align-layer-left', layerId: 'held', title: 'Move “Logo” to the left edge', enabled: false },
      { commandId: 'editor.layer.toggle-layer-lock', layerId: 'held', title: 'Unlock “Logo”', enabled: true },
    ]);
  });
  it('leaves a thing in the photo to Move a Thing, also when the file is called after it', () => {
    for (const words of ['move the lamp to the left', 'move the cup to the left']) {
      expect(offers(words)).toEqual([{ commandId: 'editor.edit.move-a-thing', layerId: null, title: 'Move a Thing', enabled: true }]);
    }
  });
});

describe('everyday names for text layers on the page', () => {
  it('targets a single text layer for color, size, place, weight, complaints, and spelling', () => {
    const one: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'May 12, 2026')] };
    expect(offers('make the words black', one)).toEqual([{ commandId: 'editor.layer.change-text', layerId: 't1', title: 'Make “May 12, 2026” black', enabled: true }]);
    expect(readTextLayerValues(one, 't1', 'make the words black')?.textPatch).toEqual({ color: '#000000' });

    expect(offers('the text is too small', one)).toEqual([{ commandId: 'editor.layer.change-text', layerId: 't1', title: 'Make “May 12, 2026” bigger', enabled: true }]);
    expect(readTextLayerValues(one, 't1', 'the text is too small')?.textPatch).toEqual({ fontSize: 75 });

    expect(offers('make the title bold', one)).toEqual([{ commandId: 'editor.layer.change-text', layerId: 't1', title: 'Make “May 12, 2026” bold', enabled: true }]);
    expect(readTextLayerValues(one, 't1', 'make the title bold')?.textPatch).toEqual({ bold: true, fontWeight: 700 });

    expect(offers('move the date to the bottom right', one)).toEqual([
      { commandId: 'editor.layer.snap-layer-to-canvas-bottom-right', layerId: 't1', title: 'Move “May 12, 2026” to the bottom right corner', enabled: true },
    ]);

    const numbered: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Est. 2410')] };
    expect(offers('2140, not 2410', numbered)).toEqual([{ commandId: 'editor.layer.change-text', layerId: 't1', title: 'Change “2410” to “2140”', enabled: true }]);
    expect(readTextLayerValues(numbered, 't1', '2140, not 2410')?.textPatch).toEqual({ content: 'Est. 2140' });
    const alreadyNumbered: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Est. 2140')] };
    expect(offers('2140, not 2410', alreadyNumbered)).toEqual([{ commandId: 'editor.layer.change-text', layerId: 't1', title: 'Change “2410” to “2140”', enabled: false }]);

    const named: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Happy Birthday Catherine')] };
    expect(offers("it's spelled Katherine", named)).toEqual([{ commandId: 'editor.layer.change-text', layerId: 't1', title: 'Change “Catherine” to “Katherine”', enabled: true }]);
    expect(readTextLayerValues(named, 't1', "it's spelled Katherine")?.textPatch).toEqual({ content: 'Happy Birthday Katherine' });
    // Quoted digits in an earlier text command are words, never a figure to scale on "bigger".
    expect(sayFollowUpInFull('bigger', 'write "Route 2410" at the top')).toBeNull();
    // Mixed enabled/disabled layer buttons stay actionable.
    expect(layerCommandLine([
      { ...command('editor.layer.change-text@layer:t2', 'Make “Katherine” black'), enabled: false },
      { ...command('editor.layer.change-text@layer:t1', 'Make “Route 2410” black'), enabled: true },
    ])).toBe('One press does it.');
  });

  it('offers buttons with the first words of each text layer when several exist, and stays quiet without any text layer', () => {
    const two: LayerPage = {
      width: 1000, height: 1000, activeLayerId: 'photo',
      layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Summer Sale'), textLayer('t2', 'Text 2', 'Open Daily')],
    };
    expect(offers('make the words black', two).map(({ layerId, title }) => [layerId, title])).toEqual([
      ['t2', 'Make “Open Daily” black'],
      ['t1', 'Make “Summer Sale” black'],
    ]);

    const none: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000)] };
    expect(offers('make the words black', none)).toEqual([]);
    expect(offers('the text is too small', none)).toEqual([]);
    expect(offers('2140, not 2410', none)).toEqual([]);
    expect(offers("it's spelled Katherine", none)).toEqual([]);
  });

  it('puts words that are there already in small letters or capitals', () => {
    const doc = createDocument({ name: 'Photo', width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Fresh Coffee')] });
    for (const [wish, content] of [['make it lowercase', 'fresh coffee'], ['make the title all lowercase', 'fresh coffee'], ['no capitals please', 'fresh coffee'],
      ['all caps', 'FRESH COFFEE'], ['put the words in capital letters', 'FRESH COFFEE'], ['make the text uppercase', 'FRESH COFFEE']] as const) {
      expect(offers(wish, doc).map(({ layerId }) => layerId), wish).toEqual(['t1']);
      expect(readTextLayerValues(doc, 't1', wish), wish).toMatchObject({ textPatch: { content } });
    }
    expect(readTextLayerValues(doc, 't1', 'make the words small')?.textPatch?.content).toBeUndefined();
    expect(readTextLayerValues(doc, 't1', 'use small caps')?.textPatch?.content).toBeUndefined();
  });

  it('treats "bigger" right after words were put on as the words, and keeps everything else on one-step Undo', () => {
    const doc = createDocument({
      name: 'Photo', width: 1000, height: 1000, activeLayerId: 't1',
      layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Catherine', { color: '#ffffff', fontSize: 60, bold: false, fontWeight: 400 })],
    });
    useEditorStore.getState().setDocument(doc);
    // Active text layer + bare "bigger"
    expect(offers('bigger', doc)).toEqual([{ commandId: 'editor.layer.change-text', layerId: 't1', title: 'Make “Catherine” bigger', enabled: true }]);
    // Follow-up right after Add Text Layer
    const followed = readCommandFollowUp(commands, 'bigger', { id: 'editor.layer.add-text-layer', title: 'Add Text Layer', group: 'Layer', words: 'add text "Catherine"' }, words => askEditorCommands(commands, words, true, doc));
    expect(followed?.commands.map(({ id }) => readLayerCommandId(id))).toEqual([{ commandId: 'editor.layer.change-text', layerId: 't1' }]);

    // Color, size, weight, and spelling all apply synchronously in one History step and one Undo restores everything.
    const changeTextCmd = commands.find(c => c.id === 'editor.layer.change-text')!;
    for (const [wish, expected] of [
      ['make the words black', { color: '#000000' }],
      ['bigger', { fontSize: 75 }],
      ['make the words bold', { bold: true, fontWeight: 700 }],
      ["it's spelled Katherine", { content: 'Katherine' }],
    ] as const) {
      const vals = readTextLayerValues(useEditorStore.getState().document!, 't1', wish);
      expect(vals?.textPatch, wish).toBeTruthy();
      runWithValues(changeTextCmd, vals, useEditorStore.getState().document);
      expect(useEditorStore.getState().document!.layers[1]!.text, wish).toMatchObject(expected);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers[1]!.text).toMatchObject({ content: 'Catherine', color: '#ffffff', fontSize: 60, bold: false, fontWeight: 400 });
    }
  });

  it('handles styled runs, multi-word/unmatched spelling, compound wishes, out-of-range limits, and safe noun/tone boundaries', () => {
    // Styled runs: base is black/60px/bold, visible full-text run is red/120px/regular
    const styledDoc = createDocument({
      name: 'Photo', width: 1000, height: 1000, activeLayerId: 't1',
      layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Route 2410', {
        color: '#000000', fontSize: 60, bold: true, fontWeight: 700,
        runs: [{ start: 0, end: 10, style: { color: '#ff0000', fontSize: 120, bold: false, fontWeight: 400 } }],
      })],
    });
    useEditorStore.getState().setDocument(styledDoc);
    expect(offers('make the words black', styledDoc)[0]?.enabled).toBe(true);
    expect(offers('make the words bold', styledDoc)[0]?.enabled).toBe(true);
    expect(offers('make the words 60 px', styledDoc)[0]?.enabled).toBe(true);
    expect(offers('make the words #ff0000', styledDoc)[0]?.enabled).toBe(false);
    const bigRunValues = readTextLayerValues(styledDoc, 't1', 'make the words bigger');
    runWithValues(commands.find(c => c.id === 'editor.layer.change-text')!, bigRunValues, useEditorStore.getState().document);
    expect(useEditorStore.getState().document!.layers[1]!.text?.runs?.[0]?.style.fontSize).toBe(150);

    // Multi-word spelling keeps surrounding words; unmatched spelling never wipes out an unrelated layer
    const multi: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Happy Birthday Marie Jane')] };
    expect(readTextLayerValues(multi, 't1', "it's spelled Mary Jane")?.textPatch).toEqual({ content: 'Happy Birthday Mary Jane' });
    const unrelated: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Warm Summer Sale')] };
    expect(offers("it's spelled Katherine", unrelated)).toEqual([]);
    // Unquoted photo-tone and background pairs never edit text layers; quoted literal edits still work
    expect(offers('cooler, not warm', unrelated)).toEqual([]);
    const blackCoffee: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Black Coffee')] };
    expect(offers('white background, not black', blackCoffee)).toEqual([]);
    expect(readTextLayerValues(unrelated, 't1', '"Cooler", not "Warm"')?.textPatch).toEqual({ content: 'Cooler Summer Sale' });

    // Physical photo nouns ("sign", "label") do not hijack unrelated text layers
    const openDaily: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Open Daily')] };
    expect(offers('remove the sign', openDaily)).toEqual([]);
    expect(offers('make the sign red', openDaily)).toEqual([]);
    expect(offers('make the label black', openDaily)).toEqual([]);

    // Out-of-range size is disabled with explanation; "half the size" scales by 50%
    const plainDoc = createDocument({
      name: 'Photo', width: 1000, height: 1000, activeLayerId: 't1',
      layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Route 2410', { color: '#ffffff', fontSize: 60, bold: false, fontWeight: 400 })],
    });
    useEditorStore.getState().setDocument(plainDoc);
    const tooLarge = askEditorCommands(commands, 'make the words 5000 px', true, plainDoc);
    expect(tooLarge[0]).toMatchObject({ enabled: false, alreadySatisfied: false, disabledReason: 'Text size goes from 6 to 2,000 px.' });
    expect(readTextLayerValues(plainDoc, 't1', 'make the words 5000 px')).toBeNull();
    expect(readTextLayerValues(plainDoc, 't1', 'make the text half the size')?.textPatch).toEqual({ fontSize: 30 });

    // Compound text wishes combine into one button and apply in one Undo step
    for (const wish of ['make the words black and bigger', 'make the words black and bold', 'make the words black and make the words bigger']) {
      const offer = readAskToolOffer(commands, [wish], wish, false, null);
      expect(offer.commands).toHaveLength(1);
      expect(offer.missed).toEqual([]);
      expect(offer.commands[0]!.title).toContain('black and');
    }
    const compoundValues = readTextLayerValues(plainDoc, 't1', 'make the words black and bold');
    runWithValues(commands.find(c => c.id === 'editor.layer.change-text')!, compoundValues, useEditorStore.getState().document);
    expect(useEditorStore.getState().document!.layers[1]!.text).toMatchObject({ color: '#000000', bold: true, fontWeight: 700 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers[1]!.text).toMatchObject({ color: '#ffffff', bold: false, fontWeight: 400 });
  });

  it('takes a whole wish for the text on the photo as said, whichever button came before it', () => {
    const priced = createDocument({ name: 'Photo', width: 1000, height: 1000, activeLayerId: 't1', layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', '24 €')] });
    useEditorStore.getState().setDocument(priced);
    const added = { id: 'editor.layer.add-text-layer', title: 'Add Text Layer', group: 'Layer', words: 'write 24 € in the top left' };
    const changed = { id: 'editor.layer.change-text@layer:t1', title: 'Make “24 €” bold', group: 'Layer', words: 'make the price bold' };
    for (const last of [added, changed]) for (const wish of ['make the price bigger and red', 'make it bigger and red']) {
      expect(readAskToolOffer(commands, [wish], wish, false, last).commands.map(({ title }) => title)).toEqual(['Make “24 €” bigger and red']);
    }
  });

  it('takes a size on a photo of that shape as a size, also after a crop button', () => {
    useEditorStore.getState().setDocument(createDocument({ name: 'Photo', width: 1000, height: 1000, activeLayerId: 'photo', layers: [layer('photo', 'Photo', 1000)] }));
    const withCrop = [...commands, command('tool:crop', 'Crop', 'Tools'), command('tool-options:crop:square', 'Crop 1:1', 'Tools')];
    const last = { id: 'tool:crop', title: 'Crop', group: 'Tools', words: 'crop closer around the mug' };
    const ids = (wish: string) => readAskToolOffer(withCrop, [wish], wish, false, last).commands.map(({ id }) => id);
    expect(ids('make it 2000 x 2000')).toEqual(['editor.image.image-size']);
    expect(ids('make it 1600 x 900')).not.toContain('editor.image.image-size');
  });

  it('does not take a color layer named after the photo for the thing in it', () => {
    const white = createAdjustmentLayer({ id: 'white', name: 'cat-mug', width: 1000, height: 1000, effects: [] });
    const mug = { ...page, layers: [layer('photo', 'cat-mug', 1000), white] } as LayerPage;
    expect(offers('move the mug to the left', mug).filter(({ layerId }) => layerId !== null)).toEqual([]);
  });

  it('keeps follow-ups, needs-area overrides, held headers, and paired-engine routing on device', () => {
    const twoDoc = createDocument({
      name: 'Photo', width: 1000, height: 1000, activeLayerId: 't2',
      layers: [layer('photo', 'Photo', 1000), textLayer('t1', 'Text 1', 'Route 2410'), textLayer('t2', 'Text 2', 'Catherine')],
    });
    useEditorStore.getState().setDocument(twoDoc);
    const addedLast = { id: 'editor.layer.add-text-layer', title: 'Add Text Layer', group: 'Layer', words: 'write "Catherine" at the bottom' };
    // Right after Add Text Layer with 2 layers, follow-ups narrow to the active layer and never re-offer Add Text Layer
    expect(readAskToolOffer(commands, ['too small'], 'too small', false, addedLast).commands.map(({ id }) => readLayerCommandId(id))).toEqual([
      { commandId: 'editor.layer.change-text', layerId: 't2' },
    ]);
    expect(readAskToolOffer(commands, ['move it to the top'], 'move it to the top', false, addedLast).commands.map(({ id }) => readLayerCommandId(id))).toEqual([
      { commandId: 'editor.layer.align-layer-top', layerId: 't2' },
    ]);
    expect(readAskToolOffer(commands, ['bigger'], 'bigger', false, addedLast).commands.map(({ id }) => readLayerCommandId(id))).toEqual([
      { commandId: 'editor.layer.change-text', layerId: 't2' },
    ]);
    // "again" and "a bit more" after a text edit keep the layer target and recompute parameters
    const editedLast = { id: 'editor.layer.change-text@layer:t1', title: 'Make “Route 2410” bigger', group: 'Layer', words: 'make the words bigger' };
    expect(readAskToolOffer(commands, ['again'], 'again', false, editedLast).commands.map(({ id }) => readLayerCommandId(id))).toEqual([
      { commandId: 'editor.layer.change-text', layerId: 't1' },
    ]);
    expect(readAskToolOffer(commands, ['a bit more'], 'a bit more', false, editedLast).commands.map(({ id }) => readLayerCommandId(id))).toEqual([
      { commandId: 'editor.layer.change-text', layerId: 't1' },
    ]);
    // Text-layer edits take precedence over needs-area recolor hints and stay on device when engine is paired
    const needsAreaView = { currentDraft: null, decision: null, refusal: 'needs-target', reply: { kind: 'hint', reason: 'needs-area', text: 'Click or brush' } } as never;
    const areaOffer = offerThatAnswersAll(needsAreaView, null, commands, 'make the text black', null);
    expect(areaOffer?.commands.map(({ id }) => readLayerCommandId(id))).toEqual([
      { commandId: 'editor.layer.change-text', layerId: 't2' },
      { commandId: 'editor.layer.change-text', layerId: 't1' },
    ]);
    for (const wish of ['make the words black', 'make the words bigger', 'the text is too small', 'make the text bold', '2140, not 2410', "it's spelled Katherine", 'move the date to the bottom right', 'bigger']) {
      expect(hasNamedLayerAskOffer(twoDoc, commands, wish), wish).toBe(true);
    }
    expect(hasNamedLayerAskOffer(twoDoc, commands, 'replace the background with marble')).toBe(false);
    // Held post-apply header says "Done.", not "This can’t be done yet."
    const alreadyBtn = { ...command('editor.layer.change-text@layer:t1', 'Make “Route 2410” black'), enabled: false, alreadySatisfied: true };
    expect(layerCommandLine([alreadyBtn], true)).toBe('Done.');
    expect(layerCommandLine([alreadyBtn], false)).toBe('Nothing to change.');
    expect(layerCommandLine([{ ...alreadyBtn, alreadySatisfied: false }], false)).toBe('This can’t be done yet.');
  });
});
