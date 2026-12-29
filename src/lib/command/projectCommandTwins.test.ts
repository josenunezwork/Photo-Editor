import { afterEach, describe, expect, it, vi } from 'vitest';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { hubPaletteCommandAvailability } from '@/lib/shell/menuCommands';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { useEditorStore } from '@/state/editorStore';
import { askEditorCommands, sureCommands } from './askEditorCommands';
import { commandAliasKeywords } from './commandAliases';
import type { PaletteCommand } from './commandPaletteCore';
import { commandForFigures, readCommandValues } from './commandValues';
import {
  PROJECT_COMMAND_TWINS,
  clearProjectExportScope,
  peekProjectExportScope,
  projectCommandTwinFor,
  publishProjectExportTwin,
  resetProjectExportTwin,
  switchedProjectCommandTwinFor,
  takeProjectExportScope,
  type ProjectExportScope,
} from './projectCommandTwins';
import { readProjectExportScope } from './projectExportWish';

const editorPhoto = { width: 4000, height: 3000, dpi: 254 };

function hubCatalog(editorRun = vi.fn()): PaletteCommand[] {
  return PINNED_EDITOR_COMMANDS.filter(({ group }) => group !== 'Tools' && group !== 'Tool Options').map(({ id, title, group }) => ({
    id,
    title,
    group,
    keywords: commandAliasKeywords(title),
    enabled: false,
    disabledReason: menuCommandsCopy.returnToEditor,
    run: editorRun,
  }));
}

function editorCatalog(editorRun = vi.fn()): PaletteCommand[] {
  return PINNED_EDITOR_COMMANDS.filter(({ group }) => group !== 'Tools' && group !== 'Tool Options').map(({ id, title, group }) => ({
    id,
    title,
    group,
    keywords: commandAliasKeywords(title),
    enabled: true,
    run: editorRun,
  }));
}

const initialHubOpen = useEditorStore.getState().hubOpen;
const initialHubAskProjectId = useAgentWorkspaceStore.getState().hubAskProjectId;
const initialProjectScopeId = useAgentWorkspaceStore.getState().projectScopeId;

afterEach(() => {
  resetProjectExportTwin();
  clearProjectExportScope();
  useEditorStore.setState({ hubOpen: initialHubOpen });
  useAgentWorkspaceStore.setState({ hubAskProjectId: initialHubAskProjectId, projectScopeId: initialProjectScopeId });
});

describe('project command twins table', () => {
  it('lists export, undo, redo, save, and resize in one table and switches only export', () => {
    expect(PROJECT_COMMAND_TWINS.map(twin => twin.kind)).toEqual(['export', 'undo', 'redo', 'save', 'resize']);
    expect(PROJECT_COMMAND_TWINS.filter(twin => twin.switched).map(twin => twin.kind)).toEqual(['export']);
    expect(switchedProjectCommandTwinFor({ id: 'editor.file.export-as', title: 'Export for Web' })?.kind).toBe('export');
    for (const unswitched of [
      { id: 'editor.edit.undo', title: 'Undo' },
      { id: 'editor.edit.redo', title: 'Redo' },
      { id: 'editor.file.save-project', title: 'Save Project' },
      { id: 'editor.image.image-size', title: 'Image Size' },
    ]) {
      expect(projectCommandTwinFor(unswitched)).not.toBeNull();
      expect(switchedProjectCommandTwinFor(unswitched)).toBeNull();
    }
  });

  it('unblocks switched export twins on an open project page without changing Hub Start or unswitched twins', () => {
    const exportCmd = { id: 'editor.file.export-as', group: 'File', title: 'Export for Web', enabled: true };
    const undoCmd = { id: 'editor.edit.undo', group: 'Edit', title: 'Undo', enabled: true };
    const saveCmd = { id: 'editor.file.save-project', group: 'File', title: 'Save Project', enabled: true };
    const resizeCmd = { id: 'editor.image.image-size', group: 'Image', title: 'Image Size', enabled: true };

    // On a project page, export switches on; Undo, Save, and Resize remain unswitched.
    expect(hubPaletteCommandAvailability(exportCmd, true, true, true)).toEqual({ enabled: true });
    expect(hubPaletteCommandAvailability(exportCmd, true, false, true)).toEqual({ enabled: true });
    for (const unswitched of [undoCmd, saveCmd, resizeCmd]) {
      expect(hubPaletteCommandAvailability(unswitched, true, true, true)).toEqual({
        enabled: false,
        disabledReason: menuCommandsCopy.returnToEditor,
      });
    }

    // Outside a project page (Hub Start), export still requires returning to the editor.
    expect(hubPaletteCommandAvailability(exportCmd, true, true, false)).toEqual({
      enabled: false,
      disabledReason: menuCommandsCopy.returnToEditor,
    });
    expect(hubPaletteCommandAvailability(exportCmd, true, false, false)).toEqual({
      enabled: false,
      disabledReason: menuCommandsCopy.openOrCreateDocument,
    });

    // In the editor, nothing changes.
    expect(hubPaletteCommandAvailability(exportCmd, false, true, true)).toEqual({ enabled: true });
  });
});

const PROJECT_EXPORT_WORDINGS: ReadonlyArray<readonly [string, ProjectExportScope]> = [
  // Changed scope (5)
  ['export only the photos I changed', 'changed'],
  ['export what changed', 'changed'],
  ['download the edited photos', 'changed'],
  ['save only the photos I updated', 'changed'],
  ['export the ones I modified', 'changed'],
  // All scope (5)
  ['download the photos', 'all'],
  ['export all the photos', 'all'],
  ['export everything in this project', 'all'],
  ['export the whole project', 'all'],
  ['save all project photos as jpg', 'all'],
  // Chosen scope (5)
  ['export the photos I chose', 'chosen'],
  ['export the selected photos', 'chosen'],
  ['download my picks', 'chosen'],
  ['export these photos', 'chosen'],
  ['save only the flagged photos', 'chosen'],
];

const EDITOR_ONLY_WORDINGS: readonly string[] = [
  'export as jpeg',
  'download as jpg',
  'save as png',
  'export for web',
  'export for Etsy',
];

describe('project export twin routing by wording', () => {
  it('covers fifteen project wordings across changed, all, and chosen scopes and five editor wordings', () => {
    expect(PROJECT_EXPORT_WORDINGS).toHaveLength(15);
    expect(new Set(PROJECT_EXPORT_WORDINGS.map(([w]) => w)).size).toBe(15);
    expect(EDITOR_ONLY_WORDINGS).toHaveLength(5);
  });

  it.each(PROJECT_EXPORT_WORDINGS)(
    'on a project page, %j routes to the project export twin with scope %s and opens without writing',
    (words, expectedScope) => {
      const editorRun = vi.fn();
      const openExport = vi.fn();
      const commands = hubCatalog(editorRun);
      useEditorStore.setState({ hubOpen: true });
      publishProjectExportTwin({ projectId: 'proj-1', changedCount: 2, selectedCount: 3, totalCount: 6, openExport });

      const offered = askEditorCommands(commands, words, true, null);
      const sure = sureCommands(commands, words);
      expect(offered).toHaveLength(1);
      expect(sure).toHaveLength(1);

      const twin = offered[0]!;
      expect(twin.id).toBe('editor.file.export-as');
      expect(twin.enabled).toBe(true);
      expect(twin.disabledReason).toBeUndefined();
      expect(twin.opensWindow).toBe(true);
      expect(readProjectExportScope(words)).toBe(expectedScope);
      expect(readCommandValues(twin, words, editorPhoto, commands)?.projectExport).toEqual({ scope: expectedScope });

      // Nothing runs or opens before the person presses the button.
      expect(openExport).not.toHaveBeenCalled();
      expect(editorRun).not.toHaveBeenCalled();

      // Pressing opens the project's own export window with that scope preselected; editor export never runs.
      twin.run();
      expect(openExport).toHaveBeenCalledExactlyOnceWith(expectedScope);
      expect(peekProjectExportScope()).toBe(expectedScope);
      expect(takeProjectExportScope()).toBe(expectedScope);
      expect(takeProjectExportScope()).toBeNull();
      expect(editorRun).not.toHaveBeenCalled();
    },
  );

  it('matches the visible band count when changed photos exist and leaves unswitched twins alone', () => {
    const openExport = vi.fn();
    const commands = hubCatalog();
    useEditorStore.setState({ hubOpen: true });
    publishProjectExportTwin({ projectId: 'proj-1', changedCount: 2, selectedCount: 3, totalCount: 6, openExport });

    expect(askEditorCommands(commands, 'export only the photos I changed', true, null)[0]?.title).toBe('Export 2 Changed');
    expect(askEditorCommands(commands, 'export the selected photos', true, null)[0]?.title).toBe('Export 3 Selected');
    expect(askEditorCommands(commands, 'download the photos', true, null)[0]?.title).toBe('Export Photos');

    // Unswitched twins (Undo, Save, Resize) are not redirected on a project page.
    expect(askEditorCommands(commands, 'undo', true, null)[0]?.title).toBe('Undo');
    expect(askEditorCommands(commands, 'save project', true, null)[0]?.title).toBe('Save Project');
    expect(askEditorCommands(commands, 'image size', true, null)[0]?.title).toBe('Image Size');

    // Non-photo exports, negations, and compound requests are not hijacked.
    expect(askEditorCommands(commands, "don't export the photos", true, null)).toEqual([]);
    expect(askEditorCommands(commands, 'export the photos and brighten them', true, null)).toEqual([]);
    expect(askEditorCommands(commands, 'export as psd', true, null)[0]?.id).not.toBe('editor.file.export-as');
  });

  it('switches figure-driven export sentences on a project page through the same twin table', () => {
    const commands = hubCatalog();
    useEditorStore.setState({ hubOpen: true });
    publishProjectExportTwin({ projectId: 'proj-1', changedCount: 2, selectedCount: 1, totalCount: 4, openExport: vi.fn() });

    const byFigures = commandForFigures(commands, 'export as jpg');
    expect(byFigures?.id).toBe('editor.file.export-as');
    expect(byFigures?.title).toBe('Export Photos');
    expect(byFigures?.enabled).toBe(true);
    expect(byFigures?.opensWindow).toBe(true);
  });

  it.each(EDITOR_ONLY_WORDINGS)(
    'in the editor, %j stays on the editor Export for Web command unchanged',
    (words) => {
      const editorRun = vi.fn();
      const openExport = vi.fn();
      const commands = editorCatalog(editorRun);
      useEditorStore.setState({ hubOpen: false });
      // Even if a project twin port were still registered, the editor never switches.
      publishProjectExportTwin({ projectId: 'proj-1', changedCount: 2, selectedCount: 3, totalCount: 6, openExport });

      const offered = askEditorCommands(commands, words, true, null);
      expect(offered[0]?.id).toBe('editor.file.export-as');
      expect(offered[0]?.title).toBe('Export for Web');
      expect(readCommandValues(offered[0]!, words, editorPhoto, commands)?.projectExport).toBeUndefined();

      offered[0]!.run();
      expect(editorRun).toHaveBeenCalledTimes(1);
      expect(openExport).not.toHaveBeenCalled();
    },
  );
});
