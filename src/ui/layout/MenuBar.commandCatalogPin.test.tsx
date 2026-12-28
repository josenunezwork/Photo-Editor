// @vitest-environment jsdom
//
// The editor-command catalog's pin test.
//
// Command ids are a fingerprint: saved recipes, procedures, and agent
// transcripts reference them by string, and `sideEffect` decides
// `requiresConfirmation` — the only gate between an agent and a destructive or
// externally-visible command. Both used to be *derived* from the English menu
// title, so a label rename could silently re-key a command or downgrade its
// danger class with nothing failing.
//
// This test renders the real `MenuBar` on a fixed baseline surface, reads the
// commands it registers, and asserts they still match
// `editorCommandCatalogPin.ts` byte for byte. Any refactor of the inference or
// of the menu definitions must keep this green.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';

type TestDropdownItem = {
  children?: TestDropdownItem[];
  commandId?: string;
  disabled?: boolean;
  disabledReason?: string;
  label: string;
  onSelect?: () => unknown;
};

// The real Radix dropdown only mounts its items while open, so the pin would
// see an empty menu. This stand-in renders every leaf eagerly; the registration
// the pin reads is built from the menu model, not from the rendered nodes.
function TestDropdown({ items, trigger }: { items: TestDropdownItem[]; trigger: React.ReactNode }) {
  const renderItems = (entries: TestDropdownItem[]): React.ReactNode => entries.map((item, index) => (
    item.label === '-' ? null : (
      <div key={`${item.label}-${index}`}>
        <button data-command-id={item.commandId} disabled={item.disabled} type="button">{item.label}</button>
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
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/layout/lazyEditorChrome', () => ({ NextStepsStripMount: () => null }));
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
import { editorCommandDescriptor, executePreparedEditorCommand, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { closeLayerUngroupQuestion, useLayerUngroupQuestion } from '@/ui/dialogs/layerUngroupQuestion';
import { PINNED_EDITOR_COMMANDS, type PinnedEditorCommand } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { resolveThemeMode } from '@/lib/platform/appearance';
import { useEditorStore } from '@/state/editorStore';
import { personCommands } from '@/ui/layout/menuBar/personCommands';

const PIN_MODULE = 'src/lib/automation/recipe/editorCommandCatalogPin.ts';
const REGENERATE_ENV = 'UPDATE_EDITOR_COMMAND_PIN';
const REGENERATE_HINT = REGENERATE_ENV + '=1 npx vitest run src/ui/layout/MenuBar.commandCatalogPin.test.tsx';

/**
 * The one formatter shared by the assertion and the regeneration writer, so a
 * row printed in a failure message is byte-identical to the row that belongs in
 * the pin module.
 */
function pinLine(command: PinnedEditorCommand): string {
  return '  { group: ' + JSON.stringify(command.group)
    + ', id: ' + JSON.stringify(command.id)
    + ', requiresConfirmation: ' + String(command.requiresConfirmation)
    + ', requiresInput: ' + String(command.requiresInput)
    + ', sideEffect: ' + JSON.stringify(command.sideEffect)
    + ', title: ' + JSON.stringify(command.title)
    + ' },';
}

/**
 * The baseline the pin describes: the default Essentials editor surface with no
 * document open and the Project Hub closed.
 *
 * Titles are state-dependent (Hide vs Show Layer, Switch to Light vs Dark
 * Theme, Disable vs Enable Snap to Guides, and the Pro-workspace panel labels),
 * so the surface is fixed here rather than inherited from whatever ran before.
 * Ids must NOT be state-dependent — the Pro-surface test below is the proof.
 */
function renderBaselineSources(experienceMode: 'essentials' | 'pro' = 'essentials'): readonly EditorCommandSource[] {
  useEditorStore.setState({ document: null, experienceMode, hubOpen: false, showPanels: true });
  registrations.length = 0;
  render(<MenuBar />);

  return registrations[registrations.length - 1] ?? [];
}

function renderBaselineSurface(experienceMode: 'essentials' | 'pro' = 'essentials'): PinnedEditorCommand[] {
  return renderBaselineSources(experienceMode)
    .map((source) => {
      const descriptor = editorCommandDescriptor(source);

      return {
        group: descriptor.group,
        id: descriptor.id,
        requiresConfirmation: descriptor.requiresConfirmation,
        requiresInput: descriptor.requiresInput,
        sideEffect: descriptor.sideEffect,
        title: descriptor.title,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function describeDrift(live: readonly PinnedEditorCommand[]): string | null {
  const pinnedById = new Map(PINNED_EDITOR_COMMANDS.map((command) => [command.id, command]));
  const liveById = new Map(live.map((command) => [command.id, command]));

  const added = live.filter((command) => !pinnedById.has(command.id));
  const removed = PINNED_EDITOR_COMMANDS.filter((command) => !liveById.has(command.id));
  const changed = live.flatMap((command) => {
    const pinned = pinnedById.get(command.id);

    return pinned && pinLine(pinned) !== pinLine(command) ? [{ live: command, pinned }] : [];
  });

  if (added.length === 0 && removed.length === 0 && changed.length === 0) {
    return null;
  }

  const sections: string[] = [
    'The registered editor-command catalog no longer matches ' + PIN_MODULE + '.',
    '',
    'Command ids are referenced by saved recipes and agent transcripts, and sideEffect',
    'decides requiresConfirmation. Decide what each difference below means, then',
    'regenerate the pin deliberately with:',
    '  ' + REGENERATE_HINT,
    '',
  ];

  if (removed.length > 0) {
    sections.push(
      'BREAKING — ' + removed.length.toString() + ' pinned command id(s) disappeared. Any saved recipe naming one',
      'of these will now fail to resolve. Confirm the rename/removal is intended and',
      'coordinated before regenerating:',
      ...removed.map((command) => '  - ' + command.id + '  (' + command.group + ' / ' + command.title + ')'),
      '',
    );
  }

  if (added.length > 0) {
    sections.push(
      added.length.toString() + ' new command id(s): ' + added.map((command) => command.id).join(', ') + '.',
      'Add each row below to the PINNED_EDITOR_COMMANDS array in ' + PIN_MODULE + ' (sorted by id),',
      'or run the regenerate command above. Check each one\'s sideEffect first — a destructive or',
      'external command that lands here as reversible-edit/view/read is an ungated command:',
      ...added.map((command) => '  + ' + pinLine(command).trim()),
      '',
    );
  }

  if (changed.length > 0) {
    const gateChanges = changed.filter((entry) => entry.live.requiresConfirmation !== entry.pinned.requiresConfirmation);

    sections.push(
      changed.length.toString() + ' pinned command(s) drifted:',
      ...changed.flatMap((entry) => [
        '  - was: ' + pinLine(entry.pinned).trim(),
        '  + now: ' + pinLine(entry.live).trim(),
      ]),
      '',
    );

    if (gateChanges.length > 0) {
      sections.push(
        'SAFETY — ' + gateChanges.length.toString() + ' of those changed requiresConfirmation:',
        ...gateChanges.map((entry) => (
          '  ! ' + entry.live.id + ': ' + String(entry.pinned.requiresConfirmation) + ' -> ' + String(entry.live.requiresConfirmation)
          + (entry.live.requiresConfirmation ? '  (now gated — may break existing recipes)' : '  (NO LONGER GATED — an agent can run it unconfirmed)')
        )),
        '',
      );
    }
  }

  return sections.join('\n');
}

async function regeneratePin(live: readonly PinnedEditorCommand[]): Promise<void> {
  const { readFileSync, writeFileSync } = await import('node:fs');
  // `import.meta.url` is root-relative under the jsdom environment, so resolve
  // from the runner's cwd (the repository root) instead.
  const path = process.cwd() + '/' + PIN_MODULE;
  const source = readFileSync(path, 'utf8');
  const marker = 'export const PINNED_EDITOR_COMMANDS: readonly PinnedEditorCommand[] = [';
  const markerIndex = source.indexOf(marker);
  const markerLineEnd = source.indexOf('\n', markerIndex);
  if (markerIndex < 0 || markerLineEnd < 0) {
    throw new Error('Unable to locate the editor-command pin array marker.');
  }
  const head = source.slice(0, markerLineEnd + 1);

  writeFileSync(path, head + live.map(pinLine).join('\n') + '\n];\n');
}

// The label-flip test deliberately leaves the workspace in a non-default state,
// so restore the surface the pin describes rather than leaving the next test to
// inherit it.
const BASELINE_WORKSPACE = {
  compareEffectsEnabled: false,
  showGuides: true,
  showPanels: true,
  showPerfHud: false,
  showPixelGrid: false,
  showRulers: true,
  snapToGuides: true,
  zenMode: false,
} as const;

afterEach(() => {
  cleanup();
  closeLayerUngroupQuestion();
  useEditorStore.setState({ ...BASELINE_WORKSPACE });

  if (resolveThemeMode(useEditorStore.getState().appearance.theme) === 'light') {
    useEditorStore.getState().toggleAppearanceTheme();
  }
});

describe('editor command catalog pin', () => {
  it('requires human UI input for Ungroup and opens review without a headless mutation', async () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10, opacity: 0.5 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    useEditorStore.getState().setDocument(createDocument({ name: 'Ungroup input', width: 10, height: 10, layers: [child, group], activeLayerId: group.id }));
    useEditorStore.setState({ experienceMode: 'essentials', hubOpen: false });
    registrations.length = 0;
    render(<MenuBar />);
    const sources = registrations.at(-1) ?? [];
    const source = sources.find((entry) => editorCommandDescriptor(entry).id === 'editor.layer.ungroup-layer');
    expect(source).toBeDefined();
    expect(editorCommandDescriptor(source!)).toMatchObject({ id: 'editor.layer.ungroup-layer', requiresInput: true, sideEffect: 'reversible-edit', requiresConfirmation: false });
    const before = useEditorStore.getState();
    expect(prepareEditorCommandExecution(sources, { id: 'editor.layer.ungroup-layer' }).refusals).toContain('input-required');
    expect(prepareEditorCommandExecution(sources, { id: 'editor.layer.ungroup-layer', parameters: { layerId: group.id } }).refusals).toContain('params-unknown-key');
    // With its values given it still may not decide for the person: this group's opacity would be lost.
    await expect(executePreparedEditorCommand(prepareEditorCommandExecution(sources, { id: 'editor.layer.ungroup-layer', parameters: { layer: 0 } }))).rejects.toThrow('50% opacity');
    expect(useEditorStore.getState().document).toBe(before.document);
    await act(async () => {
      await executePreparedEditorCommand(prepareEditorCommandExecution(sources, { id: 'editor.layer.ungroup-layer', allowUi: true }));
    });
    expect(useLayerUngroupQuestion.getState().asked).toMatchObject({ groupId: group.id });
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('registers exactly the pinned commands, with their pinned ids and side effects', async () => {
    const live = renderBaselineSurface();

    if (process.env[REGENERATE_ENV] === '1') {
      await regeneratePin(live);
      return;
    }

    const drift = describeDrift(live);

    expect(drift ?? '').toBe('');
    expect(live.map(pinLine)).toEqual(PINNED_EDITOR_COMMANDS.map(pinLine));
  });

  it('keeps every command id unique, since saved recipes address commands by id alone', () => {
    const live = renderBaselineSurface();
    const seen = new Map<string, PinnedEditorCommand[]>();

    for (const command of live) {
      seen.set(command.id, [...(seen.get(command.id) ?? []), command]);
    }

    const collisions = [...seen.entries()].filter(([, commands]) => commands.length > 1);

    expect(collisions.map(([id, commands]) => id + ' <- ' + commands.map((command) => command.group + ' / ' + command.title).join(', '))).toEqual([]);
  });

  it('registers none of the windows Ask may show a person, and marks no command that acts at once as one', () => {
    const registered = new Set(renderBaselineSurface().map((command) => command.id));
    const windows = personCommands.get().filter((command) => command.opensWindow);

    expect(windows.map((command) => command.id)).toContain('editor.file.new-from-photos');
    expect(windows.filter((command) => registered.has(command.id) || !command.humanOnly || command.automation)).toEqual([]);
    expect(windows.some((command) => /save-all|close-all|revert-to-saved|make-shop-ready/u.test(command.id))).toBe(false);
  });

  it('covers the whole registered surface rather than a sampled subset', () => {
    const live = renderBaselineSurface();

    expect(live.length, 'registered commands vs rows in PINNED_EDITOR_COMMANDS (' + PIN_MODULE + '); the pin test above names the ids')
      .toBe(PINNED_EDITOR_COMMANDS.length);
    expect(live.length).toBeGreaterThan(300);
    expect(new Set(PINNED_EDITOR_COMMANDS.map((command) => command.group)).size).toBeGreaterThan(10);
  });

  // The guard that stops the original hazard from returning. Inference reads an
  // English menu title, so a command that reaches a confirmation-requiring class
  // by inference alone is one rename away from being ungated. Declaring the
  // class at the definition site takes the label out of the safety path.
  it('requires every confirmation-gated command to declare its side effect at the definition site', () => {
    const undeclared = renderBaselineSources()
      .map((source) => ({ automation: source.automation, descriptor: editorCommandDescriptor(source) }))
      .filter((entry) => entry.descriptor.requiresConfirmation && entry.automation?.sideEffectSource !== 'declared')
      .map((entry) => (
        entry.descriptor.id + ' (' + entry.descriptor.group + ' / ' + entry.descriptor.title + ')'
        + ' is ' + entry.descriptor.sideEffect + ' only because its title reads that way.'
        + " Add sideEffect: '" + entry.descriptor.sideEffect + "' to its menu item."
      ));

    expect(undeclared).toEqual([]);
  });

  // The retirement of `stableCommandTitle`'s Show/Hide, Enable/Disable,
  // Lock/Unlock, Zen Mode, theme, and Undo/Redo special cases rested on those
  // commands declaring an explicit `commandId`. This is the proof: flip every
  // piece of state that rewrites one of those labels and the ids must not move.
  it('keeps ids stable when editor state flips the labels that used to drive them', () => {
    const before = renderBaselineSurface();
    cleanup();

    useEditorStore.setState({
      compareEffectsEnabled: true,
      showGuides: false,
      showPanels: false,
      showPerfHud: true,
      showPixelGrid: true,
      showRulers: false,
      snapToGuides: false,
      zenMode: true,
    });
    useEditorStore.getState().toggleAppearanceTheme();
    registrations.length = 0;
    render(<MenuBar />);

    const flipped = (registrations[registrations.length - 1] ?? [])
      .map((source) => editorCommandDescriptor(source))
      .sort((a, b) => a.id.localeCompare(b.id));

    const relabelled = flipped.filter((command) => (
      before.some((other) => other.id === command.id && other.title !== command.title)
    ));

    // Rulers, guides, guide snapping, the pixel grid, before/after compare,
    // panels, the performance HUD, Zen Mode, and the theme switch all relabel.
    expect(relabelled.length).toBeGreaterThanOrEqual(9);
    expect(flipped.map((command) => command.id)).toEqual(before.map((command) => command.id));
  });

  it('keeps ids and gates identical on the Pro surface, where several labels differ', () => {
    const essentials = renderBaselineSurface('essentials');
    cleanup();
    const pro = renderBaselineSurface('pro');

    // Pro relabels the workspace panel commands ("Open Scopes Panel in Pro
    // Workspace" -> "Show Scopes Panel") and the pin only captures Essentials
    // titles, so this is the direct demonstration that a label swap does not
    // move a command's identity or its confirmation gate.
    expect(pro.some((command) => essentials.some((other) => other.id === command.id && other.title !== command.title))).toBe(true);
    expect(pro.map((command) => command.id)).toEqual(essentials.map((command) => command.id));
    expect(pro.map((command) => command.id + ' ' + command.sideEffect + ' ' + String(command.requiresConfirmation)))
      .toEqual(essentials.map((command) => command.id + ' ' + command.sideEffect + ' ' + String(command.requiresConfirmation)));
  });
});
