import { lastUsedExport, projectExportPresets, readProjectExportSettings, type ChangedPreset, type LastUsedExport } from '@/lib/library/projectExportSettings';
import type { BatchExportPreset } from '@/lib/library/batchExportPresets';
import type { BatchExportSettings } from '@/lib/library/batchExportSettings';
import { useLibraryStore } from '@/state/libraryStore';
import { startingSecondEdge } from './twoSizeExport';

export interface ProjectExportStart {
  /** The project's own settings, or null: then nobody has chosen any for it. */
  readonly settings: BatchExportSettings | null;
  readonly secondEdge: number | null;
  /** Two or more, or none. */
  readonly presets: readonly BatchExportPreset[];
  /** Not empty: a preset is no longer what this project went out with, so only the window may export. */
  readonly changed: readonly ChangedPreset[];
}

/** The one answer to "with what does this project go out?": the band's press and the export window both ask here. */
export function projectExportStart(projectId: string): ProjectExportStart {
  const settings = readProjectExportSettings(projectId);
  const secondEdge = startingSecondEdge(undefined, projectId);
  if (secondEdge !== null) return { settings, secondEdge, presets: [], changed: [] };
  const { presets, changed } = projectExportPresets(projectId);
  return { settings, secondEdge, presets: presets.length > 1 ? presets : [], changed };
}

/** What another project went out with last and what that project is called, or null when this one has something of its own. */
export function lastUsedElsewhere(projectId: string): (LastUsedExport & { readonly from?: string }) | null {
  const { presets, changed } = projectExportStart(projectId);
  if (presets.length + changed.length > 0) return null;
  const projects = useLibraryStore.getState().projects.filter(project => project.deletedAt === undefined);
  const last = lastUsedExport(projectId, projects.map(project => project.id));
  return last && { ...last, from: projects.find(project => project.id === last.projectId)?.name };
}
