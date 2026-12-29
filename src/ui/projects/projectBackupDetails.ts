/** Reads and saves the parts of a project backup that live outside the project's Library record. */
import type { LibraryProjectDecisionV1 } from '@/lib/library/types';
import { readProjectBackupLooks, writeProjectBackupLooks } from '@/lib/library/projectBackupLooks';
import { looksWithinArchiveLimits, type ProjectArchiveLook, type ProjectArchiveProjectDetails } from '@/lib/project/projectArchiveDetails';
import { createId } from '@/model/Layer';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_GRID_VIEW_STORAGE_PREFIX } from './projectGridScrollState';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';

export interface ProjectBackupExtras {
  readonly details: Pick<ProjectArchiveProjectDetails, 'view' | 'looks'> & { readonly looksLeftOut?: boolean };
  /** Names of saved looks the backup cannot hold. */
  readonly looksLeftOut: readonly string[];
  /** Names of looks in the backup whose lighting match stayed behind: it needs a photo by an id the restored project does not have. */
  readonly lightingLeftOut: readonly string[];
  /** The project's looks could not be read at all. */
  readonly looksUnread: boolean;
  /** Saved looks left out because this build cannot read them. */
  readonly unreadableLooks: number;
}

export async function readProjectBackupExtras(projectId: string): Promise<ProjectBackupExtras> {
  const looks: ProjectArchiveLook[] = [];
  const failed: string[] = [];
  const lightingLeftOut: string[] = [];
  let looksUnread = false;
  let unreadableLooks = 0;
  try {
    const [{ readSavedProjectMethods }, { serializeProjectLookFile }] = await Promise.all([
      import('./project-methods-lazy/projectMethodSavedLooks'),
      import('./project-methods-lazy/projectMethodShare'),
    ]);
    const saved = await readSavedProjectMethods(projectId);
    if (!saved) looksUnread = true;
    unreadableLooks = (saved?.unavailableCount ?? 0) + (saved?.unreadableMethodIds?.length ?? 0);
    for (const method of saved?.methods ?? []) {
      const latest = method.versions.at(-1);
      try {
        if (!latest) continue;
        looks.push({ name: method.name, text: await serializeProjectLookFile(method, latest) });
        const { definition } = latest.version;
        if (definition.schema === 'general-image-method-v6' && definition.artifact.targetProfile.tone.mode === 'reference') lightingLeftOut.push(method.name);
      } catch { failed.push(method.name); }
    }
  } catch { looksUnread = true; }
  // Looks from an earlier backup that were never tried are still the person's; a saved look of the same name replaced one.
  const names = new Set(looks.map(look => look.name));
  looks.push(...readProjectBackupLooks(projectId).filter(look => !names.has(look.name)));
  const { kept, leftOut } = looksWithinArchiveLimits(looks);
  const view = savedGridView(projectId);
  const incomplete = looksUnread || unreadableLooks > 0 || failed.length > 0 || leftOut.length > 0;
  return { details: { ...(view ? { view } : {}), ...(kept.length ? { looks: kept } : {}), ...(incomplete ? { looksLeftOut: true } : {}) }, looksLeftOut: [...failed, ...leftOut],
    lightingLeftOut: lightingLeftOut.filter(name => !leftOut.includes(name)), looksUnread, unreadableLooks };
}

function savedGridView(projectId: string): ProjectArchiveProjectDetails['view'] {
  try {
    if (localStorage.getItem(PROJECT_GRID_VIEW_STORAGE_PREFIX + projectId) === null) return undefined;
  } catch { return undefined; }
  const { sort, size, square, squareExplicit, groupByProduct } = readProjectGridView(projectId);
  // The grid picks square tiles by itself until the person chooses, so only a choice is worth carrying.
  return { sort, size: size as 0 | 1 | 2, groupByProduct, ...(squareExplicit ? { square } : {}) };
}

/** Saves a restored project's details, each by itself, and answers the ones this device could not save. */
export async function saveRestoredProjectDetails(
  projectId: string,
  { brief, decisions, view, looks, record }: ProjectArchiveProjectDetails,
): Promise<readonly (keyof ProjectArchiveProjectDetails)[]> {
  const unsaved: (keyof ProjectArchiveProjectDetails)[] = [];
  const { restoreProjectRecord } = useLibraryStore.getState();
  if (brief) await restoreProjectRecord(projectId, { brief }).catch(() => unsaved.push('brief'));
  if (decisions) {
    const rows: LibraryProjectDecisionV1[] = decisions.map(row => ({ id: createId('library-project-decision'), ...row }));
    await restoreProjectRecord(projectId, { decisions: rows }).catch(() => unsaved.push('decisions'));
  }
  if (record) await restoreProjectRecord(projectId, record).catch(() => unsaved.push('record'));
  if (view) {
    writeProjectGridView(projectId, view);
    const back = readProjectGridView(projectId);
    if ((Object.keys(view) as (keyof typeof view)[]).some(key => back[key] !== view[key])) unsaved.push('view');
  }
  if (looks && !writeProjectBackupLooks(projectId, looks)) unsaved.push('looks');
  return unsaved;
}
