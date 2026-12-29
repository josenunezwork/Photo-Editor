/** What a project's setup is today, how it reads in one line, and how a new project takes it. */
import { brandKitLook, readBrandKits } from '@/lib/library/brandKitStore';
import { readProjectBrandKit, writeProjectBrandKit } from '@/lib/library/projectBrandKit';
import {
  readBatchExportPresets, readRememberedSeveralPresetIds, writeRememberedSeveralPresetIds,
} from '@/lib/library/batchExportPresets';
import { readProjectLookLabels } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { setLookProposalDismissed } from '@/ui/projects/catalogue-flow/catalogueLookProposalMemory';
import { PROJECT_GRID_VIEW_STORAGE_PREFIX } from '@/ui/projects/projectGridScrollState';
import { readProjectGridView, writeProjectGridView } from '@/ui/projects/projectGridViewState';
import { SETUP_COPY as COPY } from './homeCopy';
import {
  PROJECT_TEMPLATE_LIMITS as LIMITS, readProjectStart, writeProjectStart,
  type ProjectSetupGrid, type ProjectSetupLook, type ProjectSetupV1,
} from './projectTemplateStore';

const label = (name: string) => name.trim().slice(0, LIMITS.maxLabelChars) || 'Untitled';

/** The grid as the person left it; null while it is still what every new project starts with. The filter stays behind: it would hide photos added later. */
function gridOf(projectId: string): ProjectSetupGrid | null {
  try { if (localStorage.getItem(PROJECT_GRID_VIEW_STORAGE_PREFIX + projectId) === null) return null; } catch { return null; }
  const view = readProjectGridView(projectId);
  const grid: ProjectSetupGrid = {
    sort: view.sort, size: view.size as ProjectSetupGrid['size'], square: view.squareExplicit ? view.square : null, groupByProduct: view.groupByProduct,
  };
  return grid.sort === 'added' && grid.size === 1 && grid.square === null && !grid.groupByProduct ? null : grid;
}

export async function captureProjectSetup(project: LibraryProject): Promise<ProjectSetupV1> {
  const saved = (await readProjectLookLabels([project.id])).get(project.id) ?? [];
  // A look or kit this project was started with and has not used yet is still part of its setup.
  const start = readProjectStart(project);
  const looks: readonly ProjectSetupLook[] = saved.length > 0
    ? saved.map(({ methodId, name }) => ({ projectId: project.id, projectCreatedAt: project.createdAt, methodId, name: label(name) }))
    : start?.looks ?? [];
  const { brief } = project;
  const hasBrief = brief && [brief.objective, ...brief.keep, ...brief.avoid, ...brief.successChecks].some(line => line.trim());
  const presets = new Map(readBatchExportPresets().map(preset => [preset.id, preset.name]));
  const usedKitId = readProjectBrandKit(project.id);
  const usedKit = usedKitId ? (() => {
    const read = readBrandKits();
    const kit = read.status === 'ok' ? read.kits.find(entry => entry.id === usedKitId) : undefined;
    return kit ? { id: kit.id, name: label(kit.name) } : null;
  })() : null;
  return {
    looks: looks.slice(0, LIMITS.maxLooks),
    brandKit: usedKit ?? start?.brandKit ?? null,
    instructions: hasBrief ? { objective: brief.objective, keep: [...brief.keep], avoid: [...brief.avoid], successChecks: [...brief.successChecks] } : null,
    grid: gridOf(project.id),
    colorTag: project.colorTag ?? null,
    exportPresets: readRememberedSeveralPresetIds(project.id).flatMap(id => presets.has(id) ? [{ id, name: label(presets.get(id)!) }] : []).slice(0, LIMITS.maxExportPresets),
  };
}

export function setupIsEmpty(setup: ProjectSetupV1): boolean {
  return setup.looks.length === 0 && !setup.brandKit && !setup.instructions && !setup.grid && !setup.colorTag && setup.exportPresets.length === 0;
}

export function gridSummary(grid: ProjectSetupGrid): string {
  const text = [
    grid.groupByProduct ? COPY.grouped : null, grid.square ? COPY.square : null,
    grid.size === 1 ? null : COPY.sizes[grid.size], grid.sort === 'added' ? null : COPY.sorts[grid.sort],
  ].filter(Boolean).join(', ') || COPY.sizes[grid.size];
  return text[0]!.toUpperCase() + text.slice(1);
}

/** One line: everything the setup holds, and nothing it does not. */
export function setupSummary(setup: ProjectSetupV1): string {
  return [
    setup.looks.length === 1 ? COPY.look(setup.looks[0]!.name) : setup.looks.length > 1 ? COPY.looks(setup.looks.length) : null,
    setup.brandKit ? COPY.brandKit(setup.brandKit.name) : null,
    setup.instructions ? COPY.instructions : null,
    setup.grid ? gridSummary(setup.grid) : null,
    setup.colorTag ? COPY.color(setup.colorTag) : null,
    setup.exportPresets.length > 0 ? COPY.presets(setup.exportPresets.length) : null,
  ].filter(Boolean).join(' · ') || COPY.empty;
}

export type SetupLookState = 'ready' | 'stale' | 'missing';
export const setupLookKey = (look: ProjectSetupLook) => JSON.stringify([look.projectId, look.projectCreatedAt, look.methodId]);

/** Null when the saved looks could not be read: then nothing is claimed about them. */
export async function readSetupLookStates(looks: readonly ProjectSetupLook[]): Promise<ReadonlyMap<string, SetupLookState> | null> {
  if (looks.length === 0) return new Map();
  try {
    const labels = await readProjectLookLabels([...new Set(looks.map(look => look.projectId))]);
    const owners = new Map(useLibraryStore.getState().projects.map(project => [project.id, project]));
    return new Map(looks.map(look => {
      const owner = owners.get(look.projectId);
      const found = owner && owner.createdAt === look.projectCreatedAt && owner.deletedAt === undefined
        ? labels.get(look.projectId)?.find(entry => entry.methodId === look.methodId) : undefined;
      return [setupLookKey(look), found ? found.stale ? 'stale' : 'ready' : 'missing'];
    }));
  } catch { return null; }
}

/** What the setup names that this device no longer has, one sentence each. */
export function setupProblems(setup: Pick<ProjectSetupV1, 'looks' | 'brandKit' | 'exportPresets'>, looks: ReadonlyMap<string, SetupLookState> | null): readonly string[] {
  const problems: string[] = [];
  for (const look of setup.looks) {
    const state = looks?.get(setupLookKey(look));
    if (state === 'missing') problems.push(COPY.missingLook(look.name));
    if (state === 'stale') problems.push(COPY.staleLook(look.name));
  }
  const kitProblem = setup.brandKit && brandKitProblem(setup.brandKit);
  if (kitProblem) problems.push(kitProblem);
  if (setup.exportPresets.length > 0) {
    const here = new Set(readBatchExportPresets().map(preset => preset.id));
    const gone = setup.exportPresets.filter(preset => !here.has(preset.id)).length;
    if (gone > 0) problems.push(COPY.missingPresets(gone));
  }
  return problems;
}

/** Why this kit gives no look to start from. Null when it does, or when the kits cannot be read: that is not the same as gone. */
export function brandKitProblem({ id, name }: { readonly id: string; readonly name: string }): string | null {
  const read = readBrandKits();
  if (read.status !== 'ok') return null;
  const kit = read.kits.find(entry => entry.id === id);
  if (kit) return brandKitLook(kit) ? null : COPY.kitWithoutLook(name);
  return read.unreadableCount === 0 ? COPY.missingKit(name) : null;
}

/** The project row is one write; the rest is this device's view settings, written before the project opens. */
export async function createProjectFromSetup(name: string, from: string, setup: ProjectSetupV1): Promise<LibraryProject> {
  const project = await useLibraryStore.getState().createProject(name, [], undefined, {
    ...(setup.instructions ? { brief: setup.instructions } : {}), ...(setup.colorTag ? { colorTag: setup.colorTag } : {}),
  });
  if (setup.grid) {
    const { square, ...grid } = setup.grid;
    writeProjectGridView(project.id, square === null ? grid : { ...grid, square });
  }
  if (setup.exportPresets.length > 0) writeRememberedSeveralPresetIds(project.id, setup.exportPresets.map(preset => preset.id));
  if (setup.brandKit) writeProjectBrandKit(project.id, setup.brandKit.id);
  // The template's look is this project's suggestion, so the automatic one steps back; its band still offers it.
  if (writeProjectStart(project, from, setup) && (setup.looks.length > 0 || (setup.brandKit && !brandKitProblem(setup.brandKit)))) setLookProposalDismissed(project.id, true);
  return project;
}
