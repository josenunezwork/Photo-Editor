// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { MenuBar } from '@/ui/layout/MenuBar';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import type { PaletteCommand } from './commandPaletteCore';
import { commandPaletteDisplayTitle, commandPaletteRowPlace } from './commandPaletteCopy';
import { commandPaletteAgentOfferCandidateGoal, commandPaletteGroupFilterItems } from './commandPalette';
import { commandPaletteHomeSection, searchPaletteCommands } from './commandPaletteSearch';
import { askToolsFor, readAskToolOffer } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { searchPhraseKey } from './searchWishes';
import { SEARCH_ONLY_PHRASES } from './searchWords';

/**
 * Sixty things a person types, against the very list MenuBar hands Search Commands: the rows only a person may run and
 * the folded panel rows are in it, which the automation registry's list leaves out.
 */
const palette = vi.hoisted(() => ({ latest: [] as readonly unknown[] }));
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/layout/CommandPalette', () => ({
  CommandPalette: ({ commands }: { commands: readonly PaletteCommand[] }) => { palette.latest = commands; return null; },
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/layout/lazyEditorChrome', () => ({ NextStepsStripMount: () => null }));

const original = useEditorStore.getState();
type EditorPatch = Partial<ReturnType<typeof useEditorStore.getState>>;
let commands: readonly PaletteCommand[] = [];
async function listWith(state: EditorPatch): Promise<readonly PaletteCommand[]> {
  palette.latest = [];
  act(() => useEditorStore.setState({ document: createBlankDocument(20, 20), experienceMode: 'pro', hubOpen: false, showPanels: true, ...state }));
  render(<EditorCommandRegistryProvider><MenuBar /></EditorCommandRegistryProvider>);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  const latest = () => palette.latest as readonly PaletteCommand[];
  await waitFor(() => expect(latest().find((command) => command.title === 'Image Size')?.keywords).toContain('resample'), { timeout: 20_000 });
  const list = latest();
  cleanup();
  return list;
}
const collapsed = (open: readonly string[]) => Object.fromEntries(
  Object.keys(original.collapsedPanels).map((panel) => [panel, !open.includes(panel)])) as typeof original.collapsedPanels;
beforeAll(async () => {
  commands = await listWith({ appearance: { ...original.appearance, theme: 'system' }, collapsedPanels: collapsed(['layers', 'properties']) });
}, 60_000);
afterAll(() => act(() => useEditorStore.setState(original)));

const rows = (query: string, list = commands) => searchPaletteCommands(list, query, [], commandPaletteDisplayTitle).matches;
const named = (command: PaletteCommand) => `${command.group} > ${command.title}`;

/** The search, then the command it must list first. */
const SIXTY: ReadonlyArray<readonly [query: string, first: string]> = [
  ['brush', 'Tools > Brush'],
  ['type tool', 'Tools > Text'],
  ['hand tool', 'Tools > Hand'],
  ['dodge', 'Tools > Dodge / Burn'],
  ['quick selection', 'Tools > Quick Selection'],
  ['marquee', 'Tools > Marquee'],
  ['eyedropper', 'Tools > Color Picker'],
  ['spot healing brush', 'Tools > Healing Brush'],
  ['levels', 'Image > Levels'],
  ['curves', 'Image > Curves'],
  ['liquify', 'Tools > Liquify'],
  ['free transform', 'Edit > Free Transform'],
  ['deselect', 'Select > None'],
  ['layer mask', 'Layer > Add Mask'],
  ['clipping mask', 'Layer > Create Clipping Mask'],
  ['blend mode', 'Window > Go to Layers Panel'],
  ['opacity', 'Window > Go to Layers Panel'],
  ['drop shadow', 'Layer > Add Contact Shadow'],
  ['layer style', 'Window > Go to Adjust Panel'],
  ['smart object', 'Layer > Convert to Smart Object'],
  ['color range', 'Select > Color Range'],
  ['content aware fill', 'Edit > Content-Aware Fill'],
  ['select subject', 'Select > Subject'],
  ['merge visible', 'Layer > Merge Visible'],
  ['adjustments', 'Window > Go to Adjust Panel'],
  ['canvas size', 'Image > Canvas Size'],
  ['make smaller', 'Image > Image Size'],
  ['make bigger', 'Image > Image Size'],
  ['dark mode', 'View > Dark'],
  ['light mode', 'View > Light'],
  ['theme', 'View > Light'],
  ['undo', 'Edit > Undo'],
  ['export png', 'File > Quick Export PNG'],
  ['save as jpg', 'File > Export Image'],
  ['remove background', 'Select > Replace Background'],
  ['black and white', 'Image > Black & White'],
  ['rotate left', 'Image > Rotate 90° CCW'],
  ['full screen', 'View > Zen Mode'],
  ['new tab', 'File > New'],
  ['upscale', 'Image > Image Size'],
  ['side by side', 'View > Two Up'],
  ['switch tab', 'Window > Open Documents'],
  ['print', 'File > Print'],
  ['remove person', 'Tools > Healing Brush'],
  ['layers', 'Window > Go to Layers Panel'],
  ['show layers panel', 'Window > Go to Layers Panel'],
  ['history', 'Window > Go to History Panel'],
  ['color panel', 'Window > Go to Color Panel'],
  ['histogram', 'View > Histogram'],
  ['hide panels', 'View > Hide Panels'],
  ['levls', 'Image > Levels'],
  ['exprot', 'File > Export Image'],
  ['tranform', 'Edit > Free Transform'],
  ['brihgtness', 'Image > Brightness-Contrast'],
  ['liqify', 'Tools > Liquify'],
  ['gaus', 'Filter > Gaussian Blur'],
  ['expo', 'Image > Exposure'],
  ['satur', 'Image > Hue-Saturation'],
  ['sel subj', 'Select > Subject'],
  ['match colors', 'Image > Match Color to Reference'],
  ['add labels', 'Layer > Add Badge'],
  ['rezie', 'Image > Image Size'],
  ['invery', 'Image > Invert'],
  ['save look', 'Looks > Save Look'],
  ['my looks', 'Looks > Browse Looks'],
  ['proof', 'File > Print'],
  ['draw line', 'Tool Options > Draw Line'],
  ['line', 'Tool Options > Draw Line'],
  ['straight line', 'Tool Options > Draw Line'],
  ['replace photo', 'File > Replace Contents'],
  ['swap photo', 'File > Replace Contents'],
  ['add layer', 'Layer > New Layer'],
  ['whiten teeth', 'Tools > Dodge / Burn'],
];

describe('sixty things a person types into Search Commands', () => {
  it('lists the command they mean first', () => {
    expect(SIXTY.map(([query]) => [query, rows(query)[0] ? named(rows(query)[0]!.command) : null])).toEqual(SIXTY);
  });

  it('knows the words for an old print, and does not read "torn" as "turn"', () => {
    const first = (query: string) => named(rows(query)[0]!.command);
    expect(['torn', 'crease', 'fold', 'coffee stain'].map(first)).toEqual(Array(4).fill('Tools > Healing Brush'));
    expect(first('old photo')).toBe('Image > Restore Old Photo');
    expect(['yellow', 'neutral', 'earlier', 'make it look like an old photo'].map(first)).toEqual([
      'Image > Color Temperature', 'Image > Auto Color', 'Window > Go to History Panel', 'Looks > Browse Looks']);
    for (const size of ['13x18', '13 X 18 cm']) {
      expect(rows(size).slice(0, 2).map((match) => named(match.command)), size).toEqual(['File > Export Image', 'Tool Options > Crop: 13 × 18 cm (18:13)']);
    }
  });

  it('takes "less faded" for a print to restore, a shiny face for one to touch up, and what is private for something to hide', () => {
    const first = (query: string) => named(rows(query)[0]!.command);
    expect(['make it look less faded', 'the photo is faded'].map(first)).toEqual(Array(2).fill('Image > Restore Old Photo'));
    expect(first('faded')).toBe('Look Presets > Apply Matte Fade Look');
    expect(['take away the shine on her forehead', 'the skin is shiny'].map(first)).toEqual(Array(2).fill('Filter > Touch Up Portrait'));
    expect(['hide what is private', 'hide my address', 'cover up private things'].map(first)).toEqual(Array(3).fill('Edit > Hide Private Details'));
    expect(first('hide the lamp')).toBe('Tools > Healing Brush');
  });

  it('reads Spanish where nothing answers in English, and leaves what is typed in English alone', () => {
    const first = (query: string) => named(rows(query)[0]!.command);
    expect(['¿quitar el fondo?', 'añadir máscara', 'mas brillo', 'blanco y negro'].map(first)).toEqual([
      'Select > Replace Background', 'Layer > Add Mask', 'Image > Brightness-Contrast', 'Image > Black & White']);
    // Half of "add mask", and a word about make-up.
    expect(first('add mas')).toBe('Layer > Add Mask');
    expect(rows('fix mascara').map((match) => named(match.command))).not.toContain('Layer > Add Mask');
  });

  it('finds a switch by the same words whether it is on or off', async () => {
    const other = await listWith({ snapToGuides: false, zenMode: true });
    const first = (query: string) => [commands, other].map((list) => named(rows(query, list)[0]!.command));
    expect(first('snap to grid')).toEqual(['View > Disable Snap to Guides', 'View > Enable Snap to Guides']);
    expect(first('clean view')).toEqual(['View > Zen Mode', 'View > Exit Zen Mode']);
  }, 60_000);

  it('lists each panel once while it is hidden, and Go to above Hide while it is open or folded', async () => {
    const hidden = await listWith({ hiddenPanels: ['history'] });
    act(() => useEditorStore.setState({ hiddenPanels: original.hiddenPanels }));
    const windowRows = (query: string, list = commands) => rows(query, list).filter((match) => match.command.group === 'Window' && match.command.title.endsWith('Panel')).map((match) => match.command.title);
    expect(windowRows('history panel', hidden)).toEqual(['Show History Panel']);
    for (const panel of ['History', 'Layers']) expect(windowRows(panel + ' panel')).toEqual([`Go to ${panel} Panel`, `Hide ${panel} Panel`]);
    for (const query of ['focus history panel', 'go to history panel', 'show history panel']) expect(named(rows(query, hidden)[0]!.command)).toBe('Window > Show History Panel');
  }, 60_000);

  it('dims the appearance in use and says so, whether the app follows the system or not', async () => {
    const inUse = (list: readonly PaletteCommand[]) => list.filter((command) => command.disabledReason === 'Already in use').map((command) => command.title);
    expect(inUse(commands)).toEqual(['System']);
    const dark = await listWith({ appearance: { ...original.appearance, theme: 'dark' } });
    expect(inUse(dark)).toEqual(['Dark']);
    expect(rows('dark mode', dark).slice(0, 2).map((match) => [match.command.title, match.command.enabled])).toEqual([['Dark', false], ['Light', true]]);
  }, 60_000);

  it('never lists a command with its own reason not to run above a runnable one, once past the ones the words name', () => {
    for (const [query] of SIXTY) {
      const listed = rows(query).filter((match) => match.score < 10 && match.score >= 3).map((match) => match.command.enabled);
      expect(listed.lastIndexOf(true) < (listed.includes(false) ? listed.indexOf(false) : listed.length), query).toBe(true);
    }
  });

  it('knows where the menus keep a command, submenu and all, and groups moved look commands under Filter', () => {
    const place = (title: string, groupNamed = false) => commandPaletteRowPlace(commands.find((command) => command.title === title)!, groupNamed);
    expect(place('Dark')).toBe('View › Appearance');
    expect(place('Dark', true)).toBe('Appearance');
    expect(place('Open')).toBe('File');
    expect(place('Open', true)).toBeNull();
    expect(place('Levels')).toBe('Filter › Light');
    expect(place('Levels', true)).toBe('Light');
    expect(place('Retinex (MSRCR)')).toBe('Filter › Light');
    expect(place('Retinex (MSRCR)', true)).toBe('Light');
    const levelsMatch = rows('levels').find((match) => match.command.title === 'Levels')!;
    expect(commandPaletteHomeSection(levelsMatch)).toBe('Filter');
    const chips = commandPaletteGroupFilterItems(rows('color'), null);
    expect(chips.some((chip) => chip.group === 'Filter' && chip.count >= 5)).toBe(true);
  });

  it('lists New Collage from Photos for collage, grid, layout, side by side and before and after', () => {
    for (const query of ['collage', 'grid', 'layout', 'side by side', 'before and after']) {
      expect(rows(query).map((match) => named(match.command)), query).toContain('File > New Collage from Photos');
    }
  });

  it('sends every search-only phrase to a command the menus register', () => {
    const known = new Set(commands.flatMap((command) => [command.title, ...(command.aliasTitles ?? [])].map((title) => searchPhraseKey(command.group, title))));
    const targets = Object.values(SEARCH_ONLY_PHRASES).flat().map((target) => searchPhraseKey(...target.split(' > ') as [string, string]));
    expect(targets.filter((target) => !known.has(target))).toEqual([]);
  });

  it('distinguishes selecting the sky from replacing it while keeping bare sky unchanged', () => {
    const first = (query: string, recent: readonly string[] = []) => named(
      searchPaletteCommands(commands, query, recent, commandPaletteDisplayTitle).matches[0]!.command,
    );
    for (const query of ['select the sky', 'select sky', 'mask the sky', 'sky selection']) {
      expect(first(query), query).toBe('Select > Sky');
    }
    for (const query of ['replace the sky', 'replace sky', 'change the sky', 'new sky', 'sky', 'blue sky']) {
      expect(first(query), query).toBe('Image > Sky');
    }
    expect(first('select the sky', ['editor.image.sky'])).toBe('Select > Sky');
    expect(first('replace the sky', ['editor.select.sky'])).toBe('Image > Sky');
    expect(rows('mask the sky').map((match) => named(match.command))).toContain('Layer > Add Mask');
  });

  it('finds everyday wishes and offers Ask for an unmatched single word of three or more letters', () => {
    const everyday: ReadonlyArray<readonly [query: string, first: string]> = [
      ['sort out bad photos', 'Window > Project Hub'],
      ['delete blurry photos', 'Window > Project Hub'],
      ['pick the best photos', 'Window > Project Hub'],
      ['find duplicates', 'Window > Project Hub'],
      ['photo album', 'File > New Collage from Photos'],
      ['photo book', 'File > New Collage from Photos'],
      ['wallpaper for phone', 'Image > Same in Another Size'],
      ['look younger', 'Filter > Smooth Skin'],
      ['take someone out', 'Tools > Healing Brush'],
      ['fix flash', 'Image > Shadows-Highlights'],
      ['glare on glasses', 'Tools > Healing Brush'],
      ['where is my photo', 'File > Open Recent'],
      ['get deleted photo back', 'File > Open Recent'],
      ['get my photo back', 'File > Open Recent'],
      ['find a photo', 'File > Open Recent'],
      ['too many megabytes', 'File > Export Image'],
      ['photo for job application', 'File > Passport or ID Photo'],
      ['cv photo', 'File > Passport or ID Photo'],
      ['photo for resume', 'File > Passport or ID Photo'],
      ['linkedin photo', 'Image > Same in Another Size'],
      ['turn the photo round', 'Image > Rotate 90° CW'],
      ['turn picture around', 'Image > Rotate 90° CW'],
      ['scan a letter', 'Image > Clean Up a Page'],
      ['christmas letter', 'File > New from a Design'],
      ['certificate', 'File > New from a Design'],
      ['save to desktop', 'File > Export Image'],
      ['make a copy', 'File > Duplicate Document'],
      ['combine into one pdf', 'File > Convert Photos'],
      ['sun behind us', 'Image > Shadows-Highlights'],
      ['put two photos together', 'File > New Collage from Photos'],
      ['smile', 'Edit > Combine Group Photos'],
    ];
    expect(everyday.map(([query]) => [query, rows(query)[0] ? named(rows(query)[0]!.command) : null])).toEqual(everyday);
    expect(searchPaletteCommands(commands, 'find duplicates', [], commandPaletteDisplayTitle).note).toContain('project');
    expect(searchPaletteCommands(commands, 'photo book', [], commandPaletteDisplayTitle).note).toContain('photo books');
    // Unrelated searches stay on their commands: no hijacking from new phrases or NO_COMMAND_FOR entries.
    const unchanged: ReadonlyArray<readonly [query: string, first: string]> = [
      ['where is the brush', 'Tools > Brush'],
      ['where is layers', 'Window > Go to Layers Panel'],
      ['get back my layers', 'Window > Go to Layers Panel'],
      ['album cover', 'Layer > Words on Photo'],
      ['remove glare', 'Image > Shadows-Highlights'],
      ['backlit', 'Image > Add Light'],
      ['improve bad photos', 'Image > Auto Contrast'],
      ['brighten bad photos', 'Image > Make It Brighter'],
      ['link', 'Image > Update Sizes'],
      ['deleted', 'Layer > Delete Layer'],
      ['make a copy of this layer', 'Layer > Duplicate Layer'],
    ];
    expect(unchanged.map(([query]) => [query, rows(query)[0] ? named(rows(query)[0]!.command) : null])).toEqual(unchanged);
    // Ask does not route Search-only wishes ("smile", "look younger", "glare on glasses", "certificate") or alter "photo book" / "make a copy".
    for (const phrase of ['smile', 'look younger', 'glare on glasses', 'certificate']) {
      expect(askToolsFor(commands, phrase, phrase), phrase).toEqual([]);
      expect(readAskToolOffer(commands, [phrase], phrase, false, null).commands, phrase).toEqual([]);
    }
    expect(askToolsFor(commands, 'photo book', 'photo book').map(named)).not.toContain('File > New Collage from Photos');
    expect(askToolsFor(commands, 'make a copy', 'make a copy').map(named)).not.toContain('File > Duplicate Document');
    for (const word of ['zoom', 'blur', 'export', 'smile', 'certificate']) {
      expect(commandPaletteAgentOfferCandidateGoal(word, rows(word)), word).toBeNull();
    }
    expect(commandPaletteAgentOfferCandidateGoal('xqz', rows('xqz'))).toBe('xqz');
    for (const noise of ['xz', '...', '---', '???', '123']) {
      expect(commandPaletteAgentOfferCandidateGoal(noise, rows(noise)), noise).toBeNull();
    }
  });
});
