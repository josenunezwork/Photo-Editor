import type { ContextDependencyV1, ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { ProjectContextSelectionV1 } from '@/lib/shell/projectContextHandoff';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';
import type { ProjectContextControllerSnapshot } from './projectContextController';
import { contextDependenciesContain } from './contextPresentationTypes';

export type ContextSelectionRow = ContextDependencyV1 & Readonly<{ eligible: boolean; selected: boolean }>;
export interface ContextSelectionBasis {
  readonly projectId: string;
  readonly projectRevision: number;
  readonly rows: readonly ContextSelectionRow[];
  readonly briefRevision: number | null;
  readonly briefWitness: WeakRef<LibraryProjectBriefV1> | null;
  readonly briefSelected: boolean;
  readonly manifest: ProjectContextManifestV1 | null;
}

/** Only bounded identity metadata is detached; content and previews stay with the controller. */
export function canReviewContextSelection(state: ProjectContextControllerSnapshot): boolean {
  const inventory = state.inventory;
  return inventory?.code === 'ready' && !inventory.paused && !state.busy && state.project?.id === inventory.projectId
    && inventory.records.length <= 24 && inventory.records.every(record => state.dependencies[record.id] !== undefined)
    && (state.includedManifest === null || state.includedManifest.projectId === inventory.projectId);
}

export function reviewContextSelection(state: ProjectContextControllerSnapshot, previous?: ContextSelectionBasis): ContextSelectionBasis | null {
  const inventory = state.inventory;
  if (!canReviewContextSelection(state) || inventory?.code !== 'ready') return null;
  const manifest = state.includedManifest;
  return {
    projectId: inventory.projectId, projectRevision: inventory.projectRevision, manifest,
    rows: inventory.records.map(record => {
      const dependency = state.dependencies[record.id];
      const eligible = record.disposition === 'usable' || record.disposition === 'unresolved';
      return { ...dependency, eligible, selected: eligible && (previous
        ? previous.rows.some(row => row.id === record.id && row.selected)
        : manifest?.dependencies.some(item => item.kind !== 'project-brief' && item.id === record.id) === true) };
    }),
    briefRevision: inventory.brief?.updatedAt ?? null,
    briefWitness: inventory.brief ? new WeakRef(inventory.brief) : null,
    briefSelected: inventory.brief !== null && (previous ? previous.briefSelected
      : manifest?.dependencies.some(item => item.kind === 'project-brief' && item.id === inventory.projectId) === true),
  };
}

export function contextSelectionBriefIsCurrent(basis: ContextSelectionBasis, state: ProjectContextControllerSnapshot): boolean {
  const inventory = state.inventory;
  const brief = basis.briefWitness?.deref();
  return inventory?.code === 'ready' && (inventory.brief?.updatedAt ?? null) === basis.briefRevision
    && (basis.briefWitness === null ? inventory.brief === null : brief !== undefined && inventory.brief !== null
      && brief.objective === inventory.brief.objective
      && (['keep', 'avoid', 'successChecks'] as const).every(field => brief[field].length === inventory.brief?.[field].length
        && brief[field].every((line, index) => line === inventory.brief?.[field][index])));
}

export function contextSelectionContentIsCurrent(basis: ContextSelectionBasis, state: ProjectContextControllerSnapshot): boolean {
  const inventory = state.inventory;
  return inventory?.code === 'ready' && !inventory.paused && inventory.projectId === basis.projectId
    && state.project?.id === basis.projectId && inventory.projectRevision === basis.projectRevision
    && inventory.records.length === basis.rows.length && contextSelectionBriefIsCurrent(basis, state)
    && basis.rows.every(row => {
      const record = inventory.records.find(item => item.id === row.id), dependency = state.dependencies[row.id];
      return record !== undefined && dependency !== undefined && record.revision === row.revision
        && dependency.kind === row.kind && dependency.revision === row.revision && dependency.digest === row.digest
        && (record.disposition === 'usable' || record.disposition === 'unresolved') === row.eligible;
    });
}

export function contextSelectionReviewIsCurrent(basis: ContextSelectionBasis, state: ProjectContextControllerSnapshot): boolean {
  return contextSelectionContentIsCurrent(basis, state) && state.includedManifest === basis.manifest;
}

export function contextSelectionRequest(basis: ContextSelectionBasis): ProjectContextSelectionV1 {
  return { projectId: basis.projectId, projectRevision: basis.projectRevision,
    records: basis.rows.filter(row => row.selected).map(row => ({ id: row.id, revision: row.revision })),
    briefRevision: basis.briefSelected ? basis.briefRevision : null };
}

/** Exact dependency equality labels inclusion; the unchanged controller owns admission. */
export function contextSelectionManifestMatches(basis: ContextSelectionBasis, state: ProjectContextControllerSnapshot): boolean {
  const manifest = state.includedManifest, rows = basis.rows.filter(row => row.selected);
  if (!contextSelectionContentIsCurrent(basis, state)) return false;
  if (manifest === null) return rows.length === 0 && !basis.briefSelected && !state.needsContextReset;
  return manifest.projectId === basis.projectId && manifest.projectRevision === basis.projectRevision
    && manifest.dependencies.length === rows.length + (basis.briefSelected ? 1 : 0)
    && rows.every(row => contextDependenciesContain(manifest.dependencies, row))
    && (!basis.briefSelected || manifest.dependencies.some(item => item.kind === 'project-brief'
      && item.id === basis.projectId && item.revision === basis.briefRevision));
}

export function contextSelectionChanges(basis: ContextSelectionBasis) {
  const included = basis.manifest?.dependencies ?? [];
  const additions = basis.rows.filter(row => row.selected && !contextDependenciesContain(included, row)).length
    + (basis.briefSelected && !included.some(item => item.kind === 'project-brief' && item.revision === basis.briefRevision) ? 1 : 0);
  const removals = included.filter(item => item.kind === 'project-brief' ? !basis.briefSelected || item.revision !== basis.briefRevision
    : !basis.rows.some(row => row.selected && row.kind === item.kind && row.id === item.id && row.revision === item.revision && row.digest === item.digest)).length;
  return { additions, removals, selected: basis.rows.filter(row => row.selected).length + (basis.briefSelected ? 1 : 0) };
}

export function contextSelectionChangedChoices(basis: ContextSelectionBasis, state: ProjectContextControllerSnapshot): readonly string[] {
  const inventory = state.inventory;
  return basis.rows.filter(row => row.selected && (inventory?.code !== 'ready'
    || !inventory.records.some(record => record.id === row.id && record.revision === row.revision
      && (record.disposition === 'usable' || record.disposition === 'unresolved'))
    || state.dependencies[row.id]?.digest !== row.digest)).map(row => row.id);
}
