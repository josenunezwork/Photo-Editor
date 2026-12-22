// @vitest-environment jsdom
//
// P2-15: the Essentials menus leave out developer and specialist rows (Pro keeps them), and no menu label carries a
// parenthesised algorithm name. Rows that leave a menu stay registered, so the command catalog does not move.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { commandPaletteDisplayTitle } from '@/lib/command/commandPaletteCopy';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { DOCUMENT_TAB_STRIP_COPY } from '@/ui/layout/documentTabStripCopy';

interface CapturedItem { label: string; children?: CapturedItem[]; commandId?: string; disabledReason?: string; menuOnly?: boolean; onSelect?: () => void }
interface RegisteredCommand { id: string; title: string; group: string; run?: () => void }

const captured: Array<{ label: string; items: CapturedItem[] }> = [];
let registered: readonly RegisteredCommand[] = [];

function TestDropdown({ items, trigger }: { items: CapturedItem[]; trigger: React.ReactNode }) {
  const children = (trigger as { props?: { children?: unknown } } | null)?.props?.children;
  captured.push({ items, label: typeof children === 'string' ? children : '(unnamed)' });
  return <div />;
}

vi.mock('@/ui/primitives/ConfirmDialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/ConfirmDialog')>()),
  ConfirmDialog: () => null,
}));
vi.mock('@/ui/primitives/Dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Dialog')>()),
  Dialog: () => null,
}));
vi.mock('@/ui/primitives/dialogLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/dialogLayout')>()),
  DialogButtons: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/primitives/Dropdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Dropdown')>()),
  Dropdown: TestDropdown,
}));
vi.mock('@/ui/primitives/Tooltip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives/Tooltip')>()),
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(),
    getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn((commands: readonly RegisteredCommand[]) => {
      registered = commands;
      return { release: vi.fn() };
    }),
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));
vi.mock('@/ui/dialogs/DocumentSizeDialog', () => ({ DocumentSizeDialog: () => null }));
vi.mock('@/ui/dialogs/ExportDialog', () => ({ ExportDialog: () => null }));
vi.mock('@/ui/dialogs/NewLayerDialog', () => ({ NewLayerDialog: () => null }));
vi.mock('@/ui/dialogs/NewGroupDialog', () => ({ NewGroupDialog: () => null }));
vi.mock('@/ui/dialogs/DuplicateLayerDialog', () => ({ DuplicateLayerDialog: () => null }));
vi.mock('@/ui/dialogs/RenameLayerDialog', () => ({ RenameLayerDialog: () => null }));
vi.mock('@/ui/dialogs/TextLayerDialog', () => ({ TextLayerDialog: () => null }));
vi.mock('@/ui/dialogs/SizeOnlyDialog', () => ({ SizeOnlyDialog: () => null }));
vi.mock('@/ui/dialogs/NewGuideDialog', () => ({ NewGuideDialog: () => null }));
vi.mock('@/ui/dialogs/RecentFilesDialog', () => ({ RecentFilesDialog: () => null }));
vi.mock('@/ui/dialogs/SelectionAdjustDialog', () => ({ SelectionAdjustDialog: () => null }));

import { MenuBar } from './MenuBar';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const ESSENTIALS_HIDDEN = [
  'Inspect Pixel Provenance', 'Copy Navigator View Summary', 'Copy Workspace Summary', 'Performance HUD',
  'Canny Edges…', 'Normal Map…', 'Stamp Visible', 'Specialist Tools', 'Export Layered File',
  'Samples', 'Try Sample', 'Try Sample: Editable Type', 'Try Sample: Live Stack', 'Try Sample: Text as Code', 'Try Sample: Handoff',
  'Cut Pixels at Scale', 'Copy Composite at Scale', 'Share Details', 'Color Palette',
];
const ALGORITHM_IN_PARENS = /\([^)]*\b[A-Z]{3,}\b[^)]*\)|\((?:Non-Local Means|Anisotropic Kuwahara)\)/u;

function renderMenus(experienceMode: 'essentials' | 'pro') {
  useEditorStore.setState({ document: createDocument({ height: 48, name: 'Jargon', width: 64 }), experienceMode, hubOpen: false, showPanels: true });
  captured.length = 0;
  registered = [];
  render(<MenuBar />);
  const menus = new Map(captured.map((menu) => [menu.label, menu.items]));
  const labels: CapturedItem[] = [];
  const visit = (items: CapturedItem[]) => items.forEach((item) => { labels.push(item); if (item.children) visit(item.children); });
  for (const items of menus.values()) visit(items);
  return { rows: labels, labels: labels.map((item) => item.label), commands: registered.map((command) => command.id).sort() };
}

afterEach(() => cleanup());

describe('MenuBar workspace jargon', () => {
  it('leaves developer and specialist rows out of Essentials and keeps them in Pro', () => {
    const essentials = renderMenus('essentials');
    cleanup();
    const pro = renderMenus('pro');

    expect(ESSENTIALS_HIDDEN.filter((label) => essentials.labels.includes(label))).toEqual([]);
    expect(ESSENTIALS_HIDDEN.filter((label) => label !== 'Try Sample: Handoff' && !pro.labels.includes(label))).toEqual([]);
    for (const { labels, rows } of [essentials, pro]) {
      expect(labels).toContain('Select Object…');
      expect(labels).not.toContain('SAM 3.1 Object…');
      expect(rows.find((row) => row.label === 'Select Object…')?.disabledReason ?? '').not.toMatch(/SAM/u);
    }
    expect(commandPaletteDisplayTitle({ title: 'SAM 3.1 Object' })).toBe('Select Object');
    // The rows leave the menus, not the catalog: saved recipes, Ask and search still reach every command.
    expect(essentials.commands).toEqual(pro.commands);
    expect(essentials.commands).toEqual(expect.arrayContaining(['editor.select.sam2', 'editor.view.toggle-performance-hud', 'editor.layer.stamp-visible', 'editor.image.canny-edges']));
  });

  it('keeps Essentials ▸ Edit to the everyday rows, with every row that left still registered', () => {
    const { rows, commands } = renderMenus('essentials');
    const edit = captured.filter((menu) => menu.label === 'Edit').at(-1)!.items.map((item) => item.label);
    expect(rows.length).toBeGreaterThan(0);
    expect(edit.map((label) => label.replace(/^(Undo|Redo) .+$/u, '$1'))).toEqual([
      'Search Commands…', '-', 'Undo', 'Redo', 'Clear History', '-', 'Cut Pixels', 'Copy Composite', 'Paste Photo', '-',
      'Content-Aware Fill', 'Smooth Fill', 'Remove Red-eye', '-', 'Free Transform', '-', 'Preferences…',
    ]);
    expect(commands).toEqual(expect.arrayContaining([
      'editor.edit.cut-pixels-at-50-percent', 'editor.edit.copy-composite-at-50-percent',
      'editor.edit.copy-editor-handoff-pack', 'editor.edit.clear-recent-colors',
    ]));
  });

  it('names the palette row Search Commands… and the checked mask row Quick Mask, keeping both registered ids', () => {
    for (const mode of ['essentials', 'pro'] as const) {
      const { labels, commands } = renderMenus(mode);
      cleanup();
      expect(labels, mode).toEqual(expect.arrayContaining(['Search Commands…', 'Quick Mask']));
      expect(labels, mode).not.toContain('Command Palette…');
      expect(labels, mode).not.toContain('Toggle Quick Mask');
      expect(commands, mode).toContain('editor.select.toggle-quick-mask');
    }
  });

  it('calls the blank canvas New Canvas in File, Search Commands, Start and the tab strip, keeping the registered id', () => {
    const start = emptyCanvasActionMeta('new').label;
    expect(start).toBe('New Canvas…');
    expect(DOCUMENT_TAB_STRIP_COPY.newTab + '…').toBe(start);
    expect(commandPaletteDisplayTitle({ title: 'New' }) + '…').toBe(start);
    for (const mode of ['essentials', 'pro'] as const) {
      const { labels, commands } = renderMenus(mode);
      cleanup();
      expect(labels, mode).toContain(start);
      expect(labels, mode).not.toContain('New…');
      expect(commands, mode).toContain('editor.file.new');
    }
  });

  it('drops the parent\'s words from Layer ▸ Labels and New Adjustment Layer rows without moving their registered titles', () => {
    const { rows } = renderMenus('pro');
    const childLabels = (parent: string) => rows.find((row) => row.label === parent)?.children?.filter((row) => !row.label.startsWith('-')).map((row) => row.label);
    expect(childLabels('Labels')).toEqual(['None', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Gray']);
    expect(childLabels('New Adjustment Layer')).toEqual(['Curves', 'Levels', 'Exposure', 'Hue-Saturation', 'White Balance']);
    const titles = registered.map((command) => command.title);
    expect(titles).toEqual(expect.arrayContaining(['Label: Red', 'Label: None', 'New Curves Adjustment Layer', 'New White Balance Adjustment Layer']));
  });

  it('names Window ▸ Panels rows by the panel alone, with Ask… above them as the menu\'s first row', () => {
    for (const [mode, expected, title] of [
      ['essentials', ['Layers', 'Adjust', 'History', 'Color', 'Automation in Pro', 'Scopes in Pro', 'Navigator in Pro', 'Channels in Pro', 'Project in Pro'], 'Open Layers Panel'],
      ['pro', ['Layers', 'Adjust', 'History', 'Color', 'Automation', 'Scopes', 'Navigator', 'Channels', 'Project'], 'Hide Layers Panel'],
    ] as const) {
      renderMenus(mode);
      const items = captured.filter((menu) => menu.label === 'Window').at(-1)!.items;
      const titles = registered.map((command) => command.title);
      cleanup();
      expect(items[0]?.commandId, mode).toBe('editor.window.agent-run');
      expect(items.find((item) => item.label === 'Panels')?.children?.map((item) => item.label), mode).toEqual(expected);
      expect(titles.some((item) => item === title || item === 'Show Layers Panel'), mode).toBe(true);
    }
  });

  it('shows no parenthesised algorithm name in any menu label, in either workspace', () => {
    for (const mode of ['essentials', 'pro'] as const) {
      const { labels, commands } = renderMenus(mode);
      cleanup();
      expect(labels.filter((label) => ALGORITHM_IN_PARENS.test(label)), mode).toEqual([]);
      expect(labels, mode).toEqual(expect.arrayContaining(['Local Contrast…', 'Denoise…', 'Even Out Lighting…', 'Ink Sketch…', 'Painterly…', 'CRT Scanlines']));
      // The registered ids keep their old titles' spelling.
      expect(commands, mode).toEqual(expect.arrayContaining(['editor.image.adaptive-equalize-clahe', 'editor.image.denoise-non-local-means', 'editor.image.retinex-msrcr', 'editor.image.ink-sketch-xdog', 'editor.image.painterly-anisotropic-kuwahara', 'editor.filter.scanlines-crt']));
    }
  });

  it('names layer rotation by direction and drops internal pack names and the long Pro panel rows, keeping every title', () => {
    for (const mode of ['essentials', 'pro'] as const) {
      const { labels } = renderMenus(mode);
      const titles = registered.map((command) => command.title);
      cleanup();
      expect(labels.filter((label) => /\bLayer 90° C?CW\b|Handoff Pack|Recipe Pack|\bLLM\b|Panel in Pro Workspace|Anisotropic|Voronoi|Total Variation|Retinex/u.test(label)), mode).toEqual([]);
      expect(labels, mode).toEqual(expect.arrayContaining([
        'Rotate Layer 90° Left', 'Rotate Layer 90° Right',
        // Edit ▸ Share Details is a Pro submenu; Essentials finds these four in Search Commands.
        ...(mode === 'pro' ? ['Copy Full Editor Report', 'Copy Recipes', 'Copy AI Prompt', 'Download Recipes'] : []),
        'Edge-Preserving Smooth…', 'Flatten Noise…', 'Stipple…', 'Even Out Lighting…',
      ]));
      if (mode === 'essentials') expect(labels).toEqual(expect.arrayContaining(['Scopes in Pro', 'Automation in Pro', 'Go to Scopes in Pro']));
      // Registered titles are what saved recipes, Ask and the automation catalog read; they keep the old words.
      expect(titles, mode).toEqual(expect.arrayContaining([
        'Rotate Layer 90° CCW', 'Rotate Layer 90° CW',
        'Copy Editor Handoff Pack', 'Copy Automation Recipe Pack', 'Copy LLM Automation Prompt', 'Download Automation Recipe Pack',
        'Edge-Preserving Smooth (Anisotropic)', 'Total Variation Denoise', 'Stipple (Weighted Voronoi)', 'Retinex (MSRCR)',
      ]));
      if (mode === 'essentials') expect(titles).toContain('Open Scopes Panel in Pro Workspace');
    }
  });

  it('gives a plain-label row the disabled reason of its registered title, like its siblings', () => {
    const { rows } = renderMenus('pro');
    const reason = (label: string) => rows.find((row) => row.label === label)?.disabledReason;
    // The document has no layers, so every whole-layer filter is off for the same reason.
    const sibling = reason('Dehaze…');
    expect(sibling).toBeTruthy();
    for (const label of ['Even Out Lighting…', 'Edge-Preserving Smooth…', 'Flatten Noise…', 'Stipple…', 'Painterly…', 'Ink Sketch…', 'Local Contrast…', 'Remove Specks…', 'Reduce Colors…', 'Cell Mosaic…']) {
      expect(reason(label), label).toBe(sibling);
    }
  });

  // u-menuwords4: three filter names and the Handoff sample read plainly; titles and ids do not move. (The Image
  // rotate rows say Right and Left as the Layer rows do.)
  const PLAIN_ROWS: ReadonlyArray<readonly [label: string, title: string, id: string]> = [
    ['Remove Specks…', 'Median Filter', 'editor.image.median-filter'],
    ['Reduce Colors…', 'Quantize Colors', 'editor.image.quantize-colors'],
    ['Cell Mosaic…', 'Superpixel Mosaic', 'editor.image.superpixel-mosaic'],
    ['Rotate Image 90° Right', 'Rotate 90° CW', 'editor.image.rotate-90-cw'],
    ['Rotate Image 90° Left', 'Rotate 90° CCW', 'editor.image.rotate-90-ccw'],
    ['Local Contrast…', 'Adaptive Equalize (CLAHE)', 'editor.image.adaptive-equalize-clahe'],
  ];

  it('shows the plain Image labels as menu-only rows over the commands registered under the old titles, in either workspace', () => {
    for (const mode of ['essentials', 'pro'] as const) {
      const { rows, labels } = renderMenus(mode);
      const commands = registered;
      cleanup();
      expect(labels.filter((label) => /^Rotate 90° C|^Median Filter|^Quantize Colors|^Superpixel Mosaic|^Adaptive Equalize|^Try Sample: Handoff$/u.test(label)), mode).toEqual([]);
      for (const [label, title, id] of PLAIN_ROWS) {
        const row = rows.find((item) => item.label === label);
        expect(row?.menuOnly, `${mode} ${label}`).toBe(true);
        expect(typeof row?.onSelect, `${mode} ${label}`).toBe('function');
        // Registered titles are what saved recipes, Ask and the automation catalog read.
        expect(commands.find((item) => item.title === title && item.group === 'Image')?.id, `${mode} ${title}`).toBe(id);
      }
      expect(commands.map((command) => command.title), mode).toContain('Try Sample: Handoff');
    }
  });

  it('names the Handoff sample by what it shows in Pro, keeping the Try Sample prefix and its title', () => {
    const { rows } = renderMenus('pro');
    const commands = registered;
    const row = rows.find((item) => item.label === 'Try Sample: Text as Code');
    const command = commands.find((item) => item.title === 'Try Sample: Handoff');
    expect(row?.menuOnly).toBe(true);
    expect(command?.id).toBe('editor.file.try-sample-handoff');
    expect(row?.onSelect).toBe(command?.run);
  });
});
