import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';

/**
 * Which photos a project export opens on when asked in words.
 * The project's own Export Photos window opens with that scope chosen; nothing is written until its Export button is pressed.
 */
export type ProjectExportScope = 'changed' | 'all' | 'chosen';

export type ProjectCommandTwinKind = 'export' | 'undo' | 'redo' | 'save' | 'resize';

export interface ProjectCommandTwin {
  readonly kind: ProjectCommandTwinKind;
  /** Editor command ids that map to this twin on a project page. */
  readonly editorCommandIds: readonly string[];
  /** Normalized lower-case menu titles matched during Hub command availability checks. */
  readonly editorTitles: readonly string[];
  /** Command id kept by the switched twin (reuses the registered id so pins stay stable). */
  readonly projectCommandId: string;
  /** Plain title for the project twin. */
  readonly projectTitle: string;
  /** Only `switched: true` twins redirect on a project page; the rest are catalogued here for later lanes. */
  readonly switched: boolean;
  /** Where the project page holds its own twin. */
  readonly projectSurface: string;
}

/**
 * One general table of editor commands that have a twin on a project page.
 * Only `export` switches today; Undo/Redo, Save, and Resize are listed here so future switches extend one table
 * rather than adding per-sentence rules.
 */
export const PROJECT_COMMAND_TWINS: readonly ProjectCommandTwin[] = [
  {
    kind: 'export',
    editorCommandIds: [
      'editor.file.export-as',
      'editor.file.quick-export',
      'editor.file.quick-export-png',
    ],
    editorTitles: ['export for web', 'export as', 'export image', 'quick export', 'quick export png'],
    projectCommandId: 'editor.file.export-as',
    projectTitle: 'Export Photos',
    switched: true,
    projectSurface: 'Project Export Photos dialog (changed, all, or selected scope); writes nothing until Export is pressed.',
  },
  {
    kind: 'undo',
    editorCommandIds: ['editor.edit.undo', 'editor.edit.step-backward'],
    editorTitles: ['undo', 'step backward'],
    projectCommandId: 'project.edit.undo',
    projectTitle: 'Undo Project Change',
    switched: false,
    projectSurface: 'Edit > Undo Project Change (projectUndoMenu.ts).',
  },
  {
    kind: 'redo',
    editorCommandIds: ['editor.edit.redo', 'editor.edit.step-forward'],
    editorTitles: ['redo', 'step forward'],
    projectCommandId: 'project.edit.redo',
    projectTitle: 'Redo Project Change',
    switched: false,
    projectSurface: 'Edit > Redo Project Change (projectUndoMenu.ts).',
  },
  {
    kind: 'save',
    editorCommandIds: ['editor.file.save-project', 'editor.file.save-project-as', 'editor.file.save-all'],
    editorTitles: ['save project', 'save project as', 'save all'],
    projectCommandId: 'project.file.save',
    projectTitle: 'Save Project',
    switched: false,
    projectSurface: 'Project changes save automatically on this device; exporting files lives in Export Photos.',
  },
  {
    kind: 'resize',
    editorCommandIds: ['editor.image.image-size', 'editor.image.canvas-size'],
    editorTitles: ['image size', 'canvas size'],
    projectCommandId: 'editor.file.prepare-image-sizes',
    projectTitle: 'Prepare Image Sizes',
    switched: false,
    projectSurface: 'Prepare Image Sizes, Convert Photos, or Export Photos long-edge sizing.',
  },
];

export const EXPORT_TWIN = PROJECT_COMMAND_TWINS.find(twin => twin.kind === 'export')!;

export interface ProjectExportTwinPort {
  readonly projectId: string;
  readonly changedCount: number;
  readonly selectedCount: number;
  readonly totalCount: number;
  /** Opens the project's Export Photos dialog with `scope` chosen; never writes files before the person confirms there. */
  readonly openExport: (scope: ProjectExportScope) => void;
}

let activeExportTwin: ProjectExportTwinPort | null = null;
const twinListeners = new Set<() => void>();

/** Publishes the open project page's export handler; the returned cleanup withdraws it only if it is still current. */
export function publishProjectExportTwin(port: ProjectExportTwinPort): () => void {
  activeExportTwin = port;
  for (const listener of [...twinListeners]) listener();
  return () => {
    if (activeExportTwin !== port) return;
    activeExportTwin = null;
    for (const listener of [...twinListeners]) listener();
  };
}

export function getProjectExportTwin(): ProjectExportTwinPort | null {
  return activeExportTwin;
}

export function subscribeProjectExportTwin(listener: () => void): () => void {
  twinListeners.add(listener);
  return () => { twinListeners.delete(listener); };
}

/** Test seam: withdraw any published project export twin and pending scope. */
export function resetProjectExportTwin(): void {
  activeExportTwin = null;
  handedScope = null;
  for (const listener of [...twinListeners]) listener();
}

const SCOPE_FRESH_MS = 10_000;
let handedScope: { readonly scope: ProjectExportScope; readonly at: number } | null = null;

/** Hands the requested scope to the project export window opening next; expires so a later manual click starts fresh. */
export function handOverProjectExportScope(scope: ProjectExportScope): void {
  handedScope = { scope, at: Date.now() };
}

export function peekProjectExportScope(): ProjectExportScope | null {
  if (!handedScope || Date.now() - handedScope.at > SCOPE_FRESH_MS) return null;
  return handedScope.scope;
}

export function takeProjectExportScope(): ProjectExportScope | null {
  const scope = peekProjectExportScope();
  handedScope = null;
  return scope;
}

export function clearProjectExportScope(): void {
  handedScope = null;
}

/** True only while the Hub is open over a project page (never in the editor or on Hub Start/Recents). */
export function isProjectPageActive(): boolean {
  if (!useEditorStore.getState().hubOpen) return false;
  if (activeExportTwin !== null) return true;
  const workspace = useAgentWorkspaceStore.getState();
  return workspace.hubAskProjectId !== null || workspace.projectScopeId !== null;
}

const normalizedTitle = (title: string): string => title.trim().toLowerCase().replace(/\s+/gu, ' ');

/** Any twin entry (switched or listed) matching this editor command by id or title. */
export function projectCommandTwinFor(command: { readonly id?: string; readonly title?: string }): ProjectCommandTwin | null {
  const id = command.id;
  const title = command.title ? normalizedTitle(command.title) : null;
  return PROJECT_COMMAND_TWINS.find(twin =>
    (id !== undefined && twin.editorCommandIds.includes(id))
    || (title !== null && twin.editorTitles.includes(title)),
  ) ?? null;
}

/** Only a twin whose switch is turned on (`export` today). */
export function switchedProjectCommandTwinFor(command: { readonly id?: string; readonly title?: string }): ProjectCommandTwin | null {
  const twin = projectCommandTwinFor(command);
  return twin?.switched ? twin : null;
}

export function isSwitchedProjectCommandTwin(command: { readonly id?: string; readonly title?: string }): boolean {
  return switchedProjectCommandTwinFor(command) !== null;
}
