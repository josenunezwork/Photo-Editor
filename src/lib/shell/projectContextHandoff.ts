import { create } from 'zustand';

export interface ProjectContextSelectionV1 {
  readonly projectId: string;
  readonly projectRevision: number;
  readonly records: readonly Readonly<{ id: string; revision: number }>[];
  readonly briefRevision: number | null;
}
export interface ProjectContextHandoffV1 extends ProjectContextSelectionV1 {
  readonly recipient: 'creative-partner-ask-v1';
  readonly id: string;
  readonly mode: 'preview' | 'edit-context' | 'fresh';
}
interface ProjectContextHandoffState {
  readonly pending: ProjectContextHandoffV1 | null;
  /** Presentation guard published by the actual Ask owner; never execution authority. */
  readonly assignmentOccupied: boolean;
}
export const useProjectContextHandoffStore = create<ProjectContextHandoffState>(() => ({ pending: null, assignmentOccupied: false }));

/** One pending recipient-specific selection; no text, image, ticket, grant or executable draft. */
export function publishProjectContextHandoffV1(selection: ProjectContextSelectionV1, mode: ProjectContextHandoffV1['mode']): 'published' | 'pending' | 'invalid' {
  if (!selection.projectId.trim() || selection.projectId.length > 256 || !Number.isSafeInteger(selection.projectRevision) || selection.projectRevision < 0
    || !['preview', 'edit-context', 'fresh'].includes(mode) || selection.records.length > 128
    || (selection.briefRevision !== null && (!Number.isSafeInteger(selection.briefRevision) || selection.briefRevision < 0))
    || selection.records.some(record => !record.id.trim() || record.id.length > 256 || !Number.isSafeInteger(record.revision) || record.revision < 1)
    || new Set(selection.records.map(record => record.id)).size !== selection.records.length) return 'invalid';
  if (useProjectContextHandoffStore.getState().pending !== null) return 'pending';
  useProjectContextHandoffStore.setState({ pending: Object.freeze({ recipient: 'creative-partner-ask-v1', id: crypto.randomUUID(), mode,
    projectId: selection.projectId, projectRevision: selection.projectRevision,
    records: Object.freeze(mode === 'fresh' ? [] : selection.records.map(record => Object.freeze({ id: record.id, revision: record.revision }))),
    briefRevision: mode === 'fresh' ? null : selection.briefRevision }) });
  return 'published';
}

/** The Ask host claims explicitly; claiming does not validate storage or install context. */
export function claimProjectContextHandoffV1(id: string): ProjectContextHandoffV1 | null {
  const pending = useProjectContextHandoffStore.getState().pending;
  if (pending?.id !== id) return null;
  useProjectContextHandoffStore.setState({ pending: null });
  return pending;
}
export function setProjectContextAssignmentOccupiedV1(assignmentOccupied: boolean): void {
  useProjectContextHandoffStore.setState({ assignmentOccupied });
}

/** Retains Project Detail's two-stage first-use boundary. */
export function loadProjectContextReturnMountV1() {
  return import('@/ui/automation/agentRun/creative/partner/context/ProjectContextReturnAdapter')
    .then(module => ({ default: module.ProjectContextReturnMount }));
}
