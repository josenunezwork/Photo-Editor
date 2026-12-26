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
import { searchPaletteCommands } from './commandPaletteSearch';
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
];

describe('sixty things a person types into Search Commands', () => {
  it('lists the command they mean first', () => {
    expect(SIXTY).toHaveLength(59);
    expect(SIXTY.map(([query]) => [query, rows(query)[0] ? named(rows(query)[0]!.command) : null])).toEqual(SIXTY);
  });

  it('knows the words for an old print, and does not read "torn" as "turn"', () => {
    const first = (query: string) => named(rows(query)[0]!.command);
    expect(['torn', 'crease', 'fold', 'old photo', 'coffee stain'].map(first)).toEqual(Array(5).fill('Tools > Healing Brush'));
    expect(['yellow', 'neutral', 'earlier', 'make it look like an old photo'].map(first)).toEqual([
      'Image > Color Temperature', 'Image > Auto Color', 'Window > Go to History Panel', 'Looks > Browse Looks']);
    for (const size of ['13x18', '13 X 18 cm']) {
      expect(rows(size).slice(0, 2).map((match) => named(match.command)), size).toEqual(['File > Export Image', 'Tool Options > Crop: 13 × 18 cm (18:13)']);
    }
  });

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

  it('knows where the menus keep a command, submenu and all', () => {
    const place = (title: string, groupNamed = false) => commandPaletteRowPlace(commands.find((command) => command.title === title)!, groupNamed);
    expect(place('Dark')).toBe('View › Appearance');
    expect(place('Dark', true)).toBe('Appearance');
    expect(place('Open')).toBe('File');
    expect(place('Open', true)).toBeNull();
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

  it('understands shorthand, Spanish, typos, toggle states, and says plainly when something does not exist', async () => {
    const search = (query: string, list = commands) => searchPaletteCommands(list, query, [], commandPaletteDisplayTitle);
    const first = (query: string, list = commands) => named(search(query, list).matches[0]!.command);
    expect([
      'make bg white', 'sign', 'merge', 'match colors', 'temperature', 'resize to 1080',
      'burl', 'rezie', 'zoon', 'sav as',
      'quitar fondo', '¿quitar fondo?', 'quitar fondo.', 'pincel', 'blanco y negro', 'blanco/negro', 'deshacer', 'mas brillo', 'guardar como', 'máscara', 'añadir mascara', 'mas',
    ].map((query) => first(query))).toEqual([
      'Select > Replace Background', 'Tools > Brush', 'Layer > Merge Visible', 'Image > Match Color to Reference',
      'Image > Color Temperature', 'Image > Image Size',
      'Filter > Gaussian Blur', 'Image > Image Size', 'Tools > Zoom', 'File > Save Project As',
      'Select > Replace Background', 'Select > Replace Background', 'Select > Replace Background', 'Tools > Brush',
      'Image > Black & White', 'Image > Black & White', 'Edit > Undo', 'Image > Brightness-Contrast',
      'File > Save Project As', 'Layer > Add Mask', 'Layer > Add Mask', 'Layer > Add Mask',
    ]);
    expect(search('fix mascara').matches[0]?.command.title).not.toBe('Add Mask');
    expect(search('smudged mascara').matches[0]?.command.title).not.toBe('Add Mask');

    // View toggles keep working in both states.
    expect(first('snap to grid')).toBe('View > Disable Snap to Guides');
    expect(first('clean view')).toBe('View > Zen Mode');
    const toggled = await listWith({ snapToGuides: false, zenMode: true });
    expect(first('snap to grid', toggled)).toBe('View > Enable Snap to Guides');
    expect(first('clean view', toggled)).toBe('View > Exit Zen Mode');

    for (const [query, nearest] of [
      ['print two on a page', 'File > New from Photos'],
      ['print two photos on a page', 'File > New from Photos'],
      ['print 2 on a page', 'File > New from Photos'],
      ['print picture', 'File > Export Image'],
      ['draw heart', 'Tools > Shape'],
      ['cmyk', 'Image > Selective Color'],
      ['export cmyk', 'Image > Selective Color'],
      ['convert to cmyk', 'Image > Selective Color'],
      ['save as cmyk', 'Image > Selective Color'],
      ['cmyk mode', 'Image > Selective Color'],
      ['add bleed', 'View > New Guide'],
      ['add crop marks', 'View > New Guide'],
      ['measure tool', 'View > Show Rulers'],
      ['use measure tool', 'View > Show Rulers'],
      ['3d', 'Image > Normal Map'],
      ['make 3d', 'Image > Normal Map'],
      ['3d model', 'Image > Normal Map'],
      ['3d text', 'Tools > Text'],
      ['soft proof', 'File > Document Info'],
      ['soft proofing', 'File > Document Info'],
      ['ocr', 'Window > Ask'],
      ['panorama stitch', 'File > New from Photos'],
    ] as const) {
      const result = search(query);
      expect(result.note, query).toBeTruthy();
      expect(result.note, query).not.toContain('No single command');
      expect(named(result.matches[0]!.command), query).toBe(nearest);
    }
    expect(search('3d').note).not.toContain('3D text');
    expect(search('soft proof').matches.slice(0, 2).map((match) => named(match.command))).toEqual(['File > Document Info', 'File > Export Image']);
  }, 60_000);
});
