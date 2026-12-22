// @vitest-environment jsdom
//
// A structural pin on the whole menu tree.
//
// `MenuBar.commandCatalogPin.test.tsx` pins command *ids* and their side-effect
// class — the automation fingerprint. It deliberately says nothing about what
// the operator sees: labels, separators, nesting depth, shortcut hints, checked
// state, and every `disabled` flag can all change with that pin still green.
//
// That gap matters because MenuBar builds its entire tree inside one ~1,500-line
// `useMemo` in a 4,962-line component. Any decomposition of that memo — moving
// menu construction into a pure module, splitting it per menu, changing what it
// closes over — is exactly the kind of refactor that silently drops a separator
// or flips a `disabled` predicate. This test renders the real component across
// four surfaces and pins the resulting tree, so such a refactor has to prove
// itself rather than be trusted.
//
// Regenerate deliberately, and read the diff, with:
//   UPDATE_MENU_TREE_PIN=1 npx vitest run src/ui/layout/MenuBar.menuTreePin.test.tsx
import { cleanup, render } from '@testing-library/react';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface CapturedItem {
  label: string;
  preview?: { show: () => boolean; hide: () => void };
  children?: CapturedItem[];
  checked?: boolean;
  commandId?: string;
  disabled?: boolean;
  disabledReason?: string;
  humanOnly?: boolean;
  menuOnly?: boolean;
  opensDialog?: boolean;
  shortcut?: string;
  sideEffect?: string;
}

interface CapturedMenu {
  label: string;
  items: CapturedItem[];
}

const captured: CapturedMenu[] = [];

interface RegisteredCommand {
  id: string;
  title: string;
  group: string;
  enabled: boolean;
  disabledReason?: string;
}

/** The latest command list MenuBar registered for automation and the palette. */
let registered: readonly RegisteredCommand[] = [];

/**
 * Radix only mounts dropdown items while the menu is open, so the tree is read
 * from the `items` model handed to the primitive rather than from the DOM. The
 * trigger's text is the menu's name.
 */
function TestDropdown({ items, trigger }: { items: CapturedItem[]; trigger: React.ReactNode }) {
  const label = triggerLabel(trigger);

  captured.push({ items, label });

  return <div data-menu={label} />;
}

function triggerLabel(trigger: React.ReactNode): string {
  const node = trigger as { props?: { children?: unknown } } | null;
  const children = node?.props?.children;

  return typeof children === 'string' ? children : '(unnamed)';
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
import { OP_DEFINITIONS } from '@/engine/ops/registry';
import { createBlankDocument, createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

// jsdom's `import.meta.url` is not a file URL, so the pin is resolved from the repo root.
const PIN_PATH = resolve(process.cwd(), 'src/ui/layout/MenuBar.menuTreePin.json');
const REGENERATE_HINT = 'UPDATE_MENU_TREE_PIN=1 npx vitest run src/ui/layout/MenuBar.menuTreePin.test.tsx';

/**
 * Only the fields an operator can perceive or a command can be keyed by. Order
 * is preserved exactly — separators included, because a lost `-` silently
 * reflows a menu into different visual groups.
 */
function serializeItems(items: readonly CapturedItem[]): unknown[] {
  return items.map((item) => {
    const row: Record<string, unknown> = { label: item.label };

    if (item.shortcut !== undefined) row.shortcut = item.shortcut;
    if (item.checked !== undefined) row.checked = item.checked;
    if (item.disabled !== undefined) row.disabled = item.disabled;
    if (item.disabledReason !== undefined) row.disabledReason = item.disabledReason;
    if (item.commandId !== undefined) row.commandId = item.commandId;
    if (item.sideEffect !== undefined) row.sideEffect = item.sideEffect;
    if (item.opensDialog !== undefined) row.opensDialog = item.opensDialog;
    if (item.humanOnly !== undefined) row.humanOnly = item.humanOnly;
    if (item.menuOnly !== undefined) row.menuOnly = item.menuOnly;
    if (item.children !== undefined) row.children = serializeItems(item.children);

    return row;
  });
}

interface Surface {
  name: string;
  apply: () => void;
}

/**
 * Four surfaces, chosen because each one flips a different family of branches:
 * the Essentials/Pro split changes which menus and panel labels exist, and
 * having a document decides most `disabled` predicates in the tree.
 */
const SURFACES: readonly Surface[] = [
  {
    name: 'essentials-no-document',
    apply: () => useEditorStore.setState({ document: null, experienceMode: 'essentials', hubOpen: false, showPanels: true }),
  },
  {
    name: 'pro-no-document',
    apply: () => useEditorStore.setState({ document: null, experienceMode: 'pro', hubOpen: false, showPanels: true }),
  },
  {
    name: 'pro-with-document',
    apply: () => useEditorStore.setState({ document: createDocument({ height: 48, name: 'Pin', width: 64 }), experienceMode: 'pro', hubOpen: false, showPanels: true }),
  },
  {
    name: 'hub-open',
    apply: () => useEditorStore.setState({ document: null, experienceMode: 'pro', hubOpen: true, showPanels: true }),
  },
];

const leafTitle = (label: string) => label.replace(/^✓\s*/u, '').replace(/…$/u, '').trim();

/**
 * Palette-only rows (a menu's `paletteOnly` list in MenuBar) never reach the
 * dropdown, so they are read off the registered commands: a command in a
 * menu's group whose id and title match no rendered row of that menu. The Hub
 * hides most menus while their commands stay registered, so the Hub surface
 * records none.
 */
function paletteOnlyRows(menu: CapturedMenu, hubOpen: boolean): unknown[] {
  if (hubOpen) return [];
  const ids = new Set<string>();
  const titles = new Set<string>();
  const visit = (items: readonly CapturedItem[]) => {
    for (const item of items) {
      if (item.children) { visit(item.children); continue; }
      if (item.commandId) ids.add(item.commandId);
      titles.add(leafTitle(item.label));
    }
  };
  visit(menu.items);

  return registered
    .filter((command) => command.group === menu.label && !ids.has(command.id) && !titles.has(command.title))
    .map((command) => ({
      label: command.title,
      ...(command.enabled ? {} : { disabled: true }),
      ...(command.disabledReason ? { disabledReason: command.disabledReason } : {}),
      commandId: command.id,
    }));
}

function captureSurface(surface: Surface): Record<string, unknown> {
  surface.apply();
  captured.length = 0;
  registered = [];
  render(<MenuBar />);
  cleanup();
  const hubOpen = useEditorStore.getState().hubOpen;

  // A surface renders each menu once; a re-render would append duplicates, so
  // the last occurrence of each label is the settled tree.
  const byLabel = new Map<string, CapturedMenu>();

  for (const menu of captured) {
    byLabel.set(menu.label, menu);
  }

  return {
    menus: [...byLabel.values()].map((menu) => {
      const paletteOnly = paletteOnlyRows(menu, hubOpen);

      return { items: serializeItems(menu.items), label: menu.label, ...(paletteOnly.length ? { paletteOnly } : {}) };
    }),
    surface: surface.name,
  };
}

function captureAll(): unknown {
  return SURFACES.map(captureSurface);
}

afterEach(() => {
  cleanup();
});

describe('MenuBar menu tree', () => {
  it('matches the pinned tree across every surface', () => {
    const live = captureAll();
    const serialized = JSON.stringify(live, null, 2) + '\n';

    if (process.env.UPDATE_MENU_TREE_PIN === '1') {
      writeFileSync(PIN_PATH, serialized);
      expect(true).toBe(true);

      return;
    }

    let pinned: string;

    try {
      pinned = readFileSync(PIN_PATH, 'utf8');
    } catch {
      throw new Error('No menu-tree pin exists yet. Create it with:\n  ' + REGENERATE_HINT);
    }

    expect(
      serialized,
      'The rendered menu tree no longer matches MenuBar.menuTreePin.json.\n\n'
      + 'This pin covers what the operator sees — labels, separators, nesting, shortcut\n'
      + 'hints, checked state, and every disabled flag and reason — none of which the\n'
      + 'command-catalog pin can see. A decomposition of the menus useMemo should leave\n'
      + 'it byte-identical.\n\n'
      + 'If the change is intended, regenerate and read the diff:\n  ' + REGENERATE_HINT,
    ).toBe(pinned);
  });

  it('offers preview only on the four auto corrections and registry effect commands', () => {
    captureSurface(SURFACES[2]!);
    const previewed: string[] = [];
    const visit = (items: CapturedItem[]) => {
      for (const item of items) {
        if (item.children) visit(item.children);
        if (!item.preview) continue;
        expect(item.opensDialog).not.toBe(true);
        expect(item.sideEffect).not.toBe('destructive');
        previewed.push(item.label);
      }
    };
    const menus = new Map(captured.map(menu => [menu.label, menu]));
    for (const menu of menus.values()) visit(menu.items);
    expect(previewed.sort()).toEqual([
      'Auto Levels', 'Auto Color', 'Auto Contrast', 'Auto White Balance',
      // MenuBar shows 'Scanlines (CRT)' as 'CRT Scanlines' (no parenthesised acronyms in menu labels).
      ...OP_DEFINITIONS.filter(op => op.type !== '3d-lut').map(op => (op.label === 'Scanlines (CRT)' ? 'CRT Scanlines' : op.label)),
    ].sort());
  });

  it('pins a tree substantial enough to be worth pinning', () => {
    const live = captureAll() as Array<{ menus: Array<{ items: unknown[] }> }>;

    const countRows = (items: unknown[]): number => items.reduce<number>((total, item) => {
      const children = (item as { children?: unknown[] }).children;

      return total + 1 + (children ? countRows(children) : 0);
    }, 0);

    const rows = live.reduce((total, surface) => total + surface.menus.reduce((sum, menu) => sum + countRows(menu.items), 0), 0);

    // Guards against the capture silently going empty — a broken mock or a
    // renamed prop would otherwise "pass" by pinning nothing.
    expect(rows).toBeGreaterThan(400);
    expect(live.length).toBe(SURFACES.length);
  });

  it('gives every disabled menu item and submenu trigger a disabledReason across all surfaces', () => {
    const live = captureAll() as Array<{ surface: string; menus: Array<{ label: string; items: CapturedItem[]; paletteOnly?: CapturedItem[] }> }>;
    const missing: string[] = [];

    const visit = (surface: string, menu: string, items: readonly CapturedItem[] | undefined) => {
      for (const item of items ?? []) {
        if (item.disabled && !item.disabledReason?.trim()) {
          missing.push(`${surface} :: ${menu} > ${item.label}`);
        }
        if (item.children) visit(surface, menu, item.children);
      }
    };

    for (const surface of live) {
      for (const menu of surface.menus) {
        visit(surface.surface, menu.label, menu.items);
        visit(surface.surface, menu.label + ' (paletteOnly)', menu.paletteOnly);
      }
    }

    expect(missing).toEqual([]);
  });

  it('says "nothing is open" one way on every menu row', () => {
    const live = captureAll() as Array<{ menus: Array<{ items: CapturedItem[]; paletteOnly?: CapturedItem[] }> }>;
    const spellings = new Set<string>();
    const visit = (items: readonly CapturedItem[]) => items.forEach((item) => {
      if (item.disabledReason?.startsWith('Open or create a document')) spellings.add(item.disabledReason);
      visit(item.children ?? []);
    });
    for (const surface of live) for (const menu of surface.menus) { visit(menu.items); visit(menu.paletteOnly ?? []); }
    expect([...spellings]).toEqual(['Open or create a document first']);
  });

  it('explains hidden-layer Contact Shadow and no-document blockers truthfully', () => {
    // Hidden unlocked raster layer: Contact Shadow names visibility, not layer type/lock.
    const doc = createBlankDocument(64, 48, 'Hidden layer');
    const hiddenDoc = {
      ...doc,
      layers: doc.layers.map((layer) => ({ ...layer, visible: false })),
    };
    useEditorStore.setState({ document: hiddenDoc, experienceMode: 'pro', hubOpen: false, showPanels: true });
    captured.length = 0;
    registered = [];
    render(<MenuBar />);
    cleanup();

    const layerMenu = new Map(captured.map((menu) => [menu.label, menu])).get('Layer');
    const contactShadow = layerMenu?.items.find((item) => item.commandId === 'editor.layer.add-contact-shadow');
    expect(contactShadow?.disabled).toBe(true);
    expect(contactShadow?.disabledReason).toBe('Show this layer before adding a contact shadow');

    // No-document surface: Contact Shadow, Gaussian Blur, and Cut Pixels at Scale ask for a document.
    const noDoc = captureSurface(SURFACES[1]!) as { menus: Array<{ label: string; items: CapturedItem[] }> };
    const noDocMenus = new Map(noDoc.menus.map((menu) => [menu.label, menu.items]));
    const findItem = (items: readonly CapturedItem[], label: string): CapturedItem | undefined => {
      for (const item of items) {
        if (item.label === label) return item;
        if (item.children) {
          const found = findItem(item.children, label);
          if (found) return found;
        }
      }
      return undefined;
    };

    expect(findItem(noDocMenus.get('Layer') ?? [], 'Add Contact Shadow')?.disabledReason).toBe('Open or create a document first');
    expect(findItem(noDocMenus.get('Layer') ?? [], 'Add Text Layer…')?.disabledReason).toBe('Open or create a document first');
    expect(findItem(noDocMenus.get('Filter') ?? [], 'Gaussian Blur')?.disabledReason).toBe('Open or create a document first');
    expect(findItem(noDocMenus.get('Edit') ?? [], 'Cut Pixels at Scale')?.disabledReason).toBe('Open or create a document first');
    expect(findItem(noDocMenus.get('Edit') ?? [], 'Copy Composite at Scale')?.disabledReason).toBe('Open or create a document first');
    // File's copy rows are palette-only now; Edit ▸ Copy Composite at Scale is the one menu row.
    expect(findItem(noDocMenus.get('File') ?? [], 'Copy to Clipboard at Scale')).toBeUndefined();
  });
});
