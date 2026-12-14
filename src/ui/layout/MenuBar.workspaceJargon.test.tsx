// @vitest-environment jsdom
//
// P2-15: the Essentials menus leave out developer and specialist rows (Pro keeps them), and no menu label carries a
// parenthesised algorithm name. Rows that leave a menu stay registered, so the command catalog does not move.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface CapturedItem { label: string; children?: CapturedItem[]; commandId?: string; disabledReason?: string; menuOnly?: boolean }
interface RegisteredCommand { id: string; title: string; group: string }

const captured: Array<{ label: string; items: CapturedItem[] }> = [];
let registered: readonly RegisteredCommand[] = [];

function TestDropdown({ items, trigger }: { items: CapturedItem[]; trigger: React.ReactNode }) {
  const children = (trigger as { props?: { children?: unknown } } | null)?.props?.children;
  captured.push({ items, label: typeof children === 'string' ? children : '(unnamed)' });
  return <div />;
}

vi.mock('@/ui/primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/primitives')>()),
  ConfirmDialog: () => null,
  Dialog: () => null,
  DialogButtons: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Dropdown: TestDropdown,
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
  'Canny Edges…', 'Normal Map…', 'SAM 3.1 Object…', 'Stamp Visible', 'Specialist Tools', 'Layered Interchange',
  'Try Sample', 'Try Sample: Editable Type', 'Try Sample: Live Stack', 'Try Sample: Handoff',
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
    expect(ESSENTIALS_HIDDEN.filter((label) => !pro.labels.includes(label))).toEqual([]);
    expect(essentials.labels).toContain('Select Object…');
    expect(essentials.rows.find((row) => row.label === 'Select Object…')?.disabledReason ?? '').not.toMatch(/SAM/u);
    // The rows leave the menus, not the catalog: saved recipes, Ask and search still reach every command.
    expect(essentials.commands).toEqual(pro.commands);
    expect(essentials.commands).toEqual(expect.arrayContaining(['editor.select.sam2', 'editor.view.toggle-performance-hud', 'editor.layer.stamp-visible', 'editor.image.canny-edges']));
  });

  it('shows no parenthesised algorithm name in any menu label, in either workspace', () => {
    for (const mode of ['essentials', 'pro'] as const) {
      const { labels, commands } = renderMenus(mode);
      cleanup();
      expect(labels.filter((label) => ALGORITHM_IN_PARENS.test(label)), mode).toEqual([]);
      expect(labels, mode).toEqual(expect.arrayContaining(['Adaptive Equalize…', 'Denoise…', 'Even Out Lighting…', 'Ink Sketch…', 'Painterly…', 'CRT Scanlines']));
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
        'Copy Full Editor Report', 'Copy Recipes', 'Copy AI Prompt', 'Download Recipes',
        'Edge-Preserving Smooth…', 'Flatten Noise…', 'Stipple…', 'Even Out Lighting…',
      ]));
      if (mode === 'essentials') expect(labels).toEqual(expect.arrayContaining(['Open Scopes in Pro', 'Open Automation in Pro', 'Go to Scopes in Pro']));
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
    for (const label of ['Even Out Lighting…', 'Edge-Preserving Smooth…', 'Flatten Noise…', 'Stipple…', 'Painterly…', 'Ink Sketch…', 'Adaptive Equalize…']) {
      expect(reason(label), label).toBe(sibling);
    }
  });
});
