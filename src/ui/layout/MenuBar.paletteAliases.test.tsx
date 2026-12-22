// @vitest-environment jsdom
//
// The palette's curated synonym table is a first-use import (see the boot
// comment in `MenuBar.tsx`): ~24 kB of pure search data that used to sit in the
// entry chunk of every cold boot. Evicting it is only honest if the synonyms
// actually arrive, so this test renders the real MenuBar, reads the commands it
// registers before the table resolves, and requires the curated words to appear
// once it has.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { createBlankDocument } from '@/model/Document';
import { forgetProjectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

type TestDropdownItem = {
  children?: TestDropdownItem[];
  commandId?: string;
  disabled?: boolean;
  label: string;
  onSelect?: () => unknown;
};

// The real Radix dropdown only mounts items while open; the registration this
// test reads is built from the menu model, not from the rendered nodes.
function TestDropdown({ items, trigger }: { items: TestDropdownItem[]; trigger: React.ReactNode }) {
  const renderItems = (entries: TestDropdownItem[]): React.ReactNode => entries.map((item, index) => (
    item.label === '-' ? null : (
      <div key={`${item.label}-${index}`}>
        <button data-command-id={item.commandId} disabled={item.disabled} onClick={() => item.onSelect?.()} type="button">{item.label}</button>
        {item.children ? renderItems(item.children) : null}
      </div>
    )
  ));

  return <div>{trigger}{renderItems(items)}</div>;
}

const registrations: Array<readonly EditorCommandSource[]> = [];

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
    registerCommands: vi.fn((commands: readonly EditorCommandSource[]) => {
      registrations.push(commands);
      return { release: vi.fn() };
    }),
  }),
}));
const goToPanel = vi.hoisted(() => (() => {
  const calls: unknown[][] = [];
  const fn = (...args: unknown[]) => { calls.push(args); };
  return Object.assign(fn, { calls });
})());
const paletteSnapshots: Array<readonly PaletteCommand[]> = [];
vi.mock('./usePanelNavigation', () => ({ usePanelNavigation: () => goToPanel }));
vi.mock('@/ui/layout/CommandPalette', () => ({
  CommandPalette: ({ commands }: { commands: readonly PaletteCommand[] }) => {
    paletteSnapshots.push(commands);
    return null;
  },
}));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/ContextualActionBar', () => ({ CONTEXTUAL_ACTION_BAR_PORTAL_ID: 'test-contextual-actions', ContextualActionBar: () => null }));

import { MenuBar } from './MenuBar';
import { commandAliasKeywords } from '@/lib/command/commandAliases';
import { rankPaletteCommands, type PaletteCommand } from '@/lib/command/commandPalette';
import { useEditorStore } from '@/state/editorStore';

// A word that exists ONLY in the curated table, so its presence cannot come
// from a title, a group, or a command's own base keywords.
const CURATED_ONLY_SYNONYM = 'resample';

function keywordsOf(sources: readonly EditorCommandSource[], title: string): string | undefined {
  return sources.find((source) => source.title === title)?.keywords;
}

afterEach(() => {
  cleanup();
  registrations.length = 0;
  paletteSnapshots.length = 0;
});

describe('command palette curated synonyms', () => {
  it('registers commands without the curated table, then re-registers with it once the first-use import lands', async () => {
    expect(commandAliasKeywords('Image Size')).toContain(CURATED_ONLY_SYNONYM);

    useEditorStore.setState({ document: null, experienceMode: 'pro', hubOpen: false, showPanels: true });
    registrations.length = 0;
    render(<MenuBar />);

    const beforeLoad = registrations[registrations.length - 1] ?? [];
    expect(beforeLoad.length).toBeGreaterThan(0);
    expect(keywordsOf(beforeLoad, 'Image Size')).toBeUndefined();
    expect(beforeLoad.some((source) => source.keywords?.includes(CURATED_ONLY_SYNONYM))).toBe(false);
    // Base keywords survive the wait: they never depended on the table.
    expect(keywordsOf(beforeLoad, 'Move')).toBe('tool select');

    await waitFor(() => {
      const latest = registrations[registrations.length - 1] ?? [];
      expect(keywordsOf(latest, 'Image Size')).toContain(CURATED_ONLY_SYNONYM);
    }, { timeout: 3000 });

    const afterLoad = registrations[registrations.length - 1] ?? [];
    expect(keywordsOf(afterLoad, 'Image Size')).toBe(commandAliasKeywords('Image Size'));
    expect(keywordsOf(afterLoad, 'Move')).toContain('tool select');
    expect(afterLoad.length).toBe(beforeLoad.length);
  });
});

describe('command palette aliases for rows that left the menu', () => {
  it('finds the retired Focus Panel commands by title and runs Go to Panel', () => {
    useEditorStore.setState({ document: null, experienceMode: 'pro', hubOpen: false, showPanels: true });
    registrations.length = 0;
    goToPanel.calls.length = 0;
    render(<MenuBar />);

    const sources = registrations[registrations.length - 1] ?? [];
    const focusLayers = sources.find((source) => source.title === 'Focus Layers Panel');
    expect(focusLayers?.group).toBe('Window');
    expect(focusLayers?.automation?.id).toBe('editor.window.focus-layers-panel');
    expect(focusLayers?.enabled).toBe(true);

    void focusLayers?.run();
    expect(goToPanel.calls).toEqual([['layers']]);

    for (const panel of ['properties', 'history', 'color', 'scopes', 'navigator', 'channels', 'project']) {
      expect(sources.some((source) => source.automation?.id === 'editor.window.focus-' + panel + '-panel'), panel).toBe(true);
    }
    expect(sources.some((source) => source.automation?.id === 'editor.window.focus-automation-panel')).toBe(true);
  });

  it('keeps the quick theme flip in the palette after it left the View menu', () => {
    useEditorStore.setState({ document: null, experienceMode: 'pro', hubOpen: false, showPanels: true });
    registrations.length = 0;
    render(<MenuBar />);

    const sources = registrations[registrations.length - 1] ?? [];
    const theme = sources.find((source) => source.automation?.id === 'editor.view.toggle-theme');
    expect(theme?.group).toBe('View');
    expect(theme?.title).toMatch(/^Switch to (Light|Dark) Theme$/);
    const asPalette = sources as readonly PaletteCommand[];
    for (const query of ['dark mode', 'light mode', 'appearance']) {
      expect(rankPaletteCommands(asPalette, query).map((m) => m.command.automation?.id), query).toContain('editor.view.toggle-theme');
    }
  });

  it('attaches ai/assistant keywords to Ask and save-project aliases to Save Project File and Save a Copy as File', async () => {
    const doc = createBlankDocument(32, 32, 'Linked photo');
    rememberProjectDocumentLink(doc.id, { projectId: 'catalogue', refId: 'photo' });
    useEditorStore.setState({ document: doc, experienceMode: 'pro', hubOpen: false, showPanels: true });
    registrations.length = 0;
    paletteSnapshots.length = 0;
    render(<MenuBar />);

    try {
      fireEvent.click(screen.getByRole('button', { name: 'Search Commands…' }));

      await waitFor(() => {
        const latest = paletteSnapshots[paletteSnapshots.length - 1] ?? [];
        expect(latest.find((cmd) => cmd.id === 'editor.file.save-project-as')?.title).toBe('Save a Copy as File');
        expect(latest.find((cmd) => cmd.id === 'editor.file.save-project-as')?.keywords).toContain('gimpshop');
        expect(latest.find((cmd) => cmd.title === 'Save Project File')?.keywords).toContain('gimpshop');
      }, { timeout: 3000 });

      const asPalette = paletteSnapshots[paletteSnapshots.length - 1] ?? [];
      for (const query of ['ai', 'assistant', 'prompt', 'engine']) {
        expect(rankPaletteCommands(asPalette, query).map((m) => m.command.id), query).toContain('editor.window.agent-run');
      }
      expect(rankPaletteCommands(asPalette, 'save project as')[0]?.command.id).toBe('editor.file.save-project-as');
      expect(rankPaletteCommands(asPalette, 'gimpshop').map((m) => m.command.title)).toContain('Save Project File');
    } finally {
      forgetProjectDocumentLink(doc.id);
      useEditorStore.setState({ document: null });
    }
  });
});
