/**
 * Durable Library project operations shared by every automation transport.
 *
 * These used to live inline in {@link import('@/automationRuntime/AutomationBridge').AutomationBridge}
 * and were reachable from the window API only. They are now declared in
 * `AUTOMATION_COMMAND_MANIFEST` with all three transports, so the bridge's
 * DOM-event gateway and the Automation panel's visible Agent Command inbox must
 * run the same code rather than each re-implementing it.
 *
 * This module lives under `src/ui/automation` (next to `librarySummaries` and
 * `automationMutationExecutor`) because it reads the Library store; `src/lib/automation`
 * stays UI-neutral and must not reach into `src/state`.
 */

import { projectRollup } from '@/lib/library/projectStats';
import { snapshotBytesForRefs } from '@/lib/library/projectDocuments';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import {
  AUTOMATION_PROJECT_COLOR_TAGS,
  isProjectColorTag,
  toLibraryProjectSummary,
  type AutomationLibraryProjectSummary,
} from './librarySummaries';

/** Honest, device-local rollup analytics for a project. Never uploaded. */
export interface AutomationProjectAnalytics {
  documentCount: number;
  layerCount: number;
  lastOpenedAt: number | null;
  metadataBytes: number;
  openCount: number;
  snapshotBytes: number | null;
  totalPixels: number;
}

/** Patch accepted by {@link automationUpdateProjectMetadata}. */
export interface AutomationProjectMetadataPatch {
  colorTag?: string | null;
  notes?: string;
}

/** Hydrate the Library cache from IndexedDB once (idempotent) before reading it. */
export async function ensureLibraryHydrated(): Promise<void> {
  if (!useLibraryStore.getState().hydrated) {
    await useLibraryStore.getState().hydrateLibrary();
  }
}

/** Reads the ephemeral sync busy label for a project (drives the summary syncState). */
function projectBusyLabel(projectId: string): string | undefined {
  return useLibraryStore.getState().syncBusy[projectId];
}

/** Maps a project to its serializable summary, threading its current busy label. */
function automationProjectSummary(
  project: Parameters<typeof toLibraryProjectSummary>[0],
): AutomationLibraryProjectSummary {
  return toLibraryProjectSummary(
    project,
    projectBusyLabel(project.id),
    projectSyncAuthorityProjection(useLibraryStore.getState(), project.id) === 'enabled',
  );
}

function requireProject(projectId: string, context: string): Parameters<typeof toLibraryProjectSummary>[0] {
  const project = useLibraryStore.getState().projects.find((candidate) => candidate.id === projectId);

  if (!project) {
    throw new Error('Library project "' + projectId + '" was not found' + context + '.');
  }

  return project;
}

/** Durable Library projects, in store order, as serializable summaries. */
export async function automationListProjects(): Promise<AutomationLibraryProjectSummary[]> {
  await ensureLibraryHydrated();

  return useLibraryStore.getState().projects.map(automationProjectSummary);
}

/** Create + persist a new empty Library project; returns its serializable summary. */
export async function automationCreateProject(name: string): Promise<AutomationLibraryProjectSummary> {
  await ensureLibraryHydrated();

  const project = await useLibraryStore.getState().createProject(name);

  return automationProjectSummary(project);
}

/**
 * Sets a project's notes and/or color tag. The color tag is validated against
 * the closed 8-value set here (`null` clears it) because this is the execution
 * boundary; command parsers only shape-check it.
 */
export async function automationUpdateProjectMetadata(
  projectId: string,
  patch: AutomationProjectMetadataPatch,
): Promise<AutomationLibraryProjectSummary> {
  await ensureLibraryHydrated();

  const store = useLibraryStore.getState();

  requireProject(projectId, '');

  if (patch.colorTag !== undefined) {
    if (patch.colorTag !== null && !isProjectColorTag(patch.colorTag)) {
      throw new Error(
        'Invalid project color tag "' + patch.colorTag + '". Expected null or one of: '
          + AUTOMATION_PROJECT_COLOR_TAGS.join(', ') + '.',
      );
    }

    await store.setProjectColor(projectId, patch.colorTag);
  }

  if (patch.notes !== undefined) {
    await store.setProjectNotes(projectId, patch.notes);
  }

  return automationProjectSummary(requireProject(projectId, ' after the metadata update'));
}

/** Honest, device-local rollup analytics for a project (never uploaded). */
export async function automationProjectAnalytics(projectId: string): Promise<AutomationProjectAnalytics> {
  await ensureLibraryHydrated();

  const project = requireProject(projectId, '');
  const rollup = projectRollup(project);
  const snapshotBytes = await snapshotBytesForRefs(project.documents);

  return {
    documentCount: rollup.documentCount,
    layerCount: rollup.layerCount,
    totalPixels: rollup.totalPixels,
    metadataBytes: rollup.metadataBytes,
    snapshotBytes,
    lastOpenedAt: rollup.lastOpenedAt,
    openCount: rollup.openCount,
  };
}

/** Reuses Ask's local evidence and duplicate decisions without changing picks, selection or document History. */
export async function automationProjectPhotoMeasurements(projectId: string) {
  await ensureLibraryHydrated();
  requireProject(projectId, '');
  const { readProjectPhotoEvidence } = await import('@/ui/projects/projectPhotoSubjectEvidence');
  const { triageProjectPhotos } = await import('@/lib/library/projectPhotoTriageRun');
  const photos = await readProjectPhotoEvidence(projectId);
  const duplicates = triageProjectPhotos(photos, { kind: 'duplicates' });
  const groups = new Map<string, string[]>();
  for (const photo of duplicates.photos) {
    if (!photo.duplicateOf) continue;
    const group = groups.get(photo.duplicateOf) ?? [photo.duplicateOf];
    group.push(photo.id); groups.set(photo.duplicateOf, group);
  }
  return { projectId, photos, duplicateGroups: [...groups.values()], limitations: { closedEyes: 'unavailable', portraits: photos.some(photo => photo.evidence?.faceDetected === null) ? 'partly unavailable' : 'face presence only', subject: 'local selfie or plain-background matte when confident; otherwise unavailable' } };
}
