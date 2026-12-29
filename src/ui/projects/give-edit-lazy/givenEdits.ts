import { getOpDefinition, hasOp, isOpParamValue } from '@/engine/ops/registry';
import { createLocalRecordList, isStoredTime } from '@/lib/library/localRecordList';
import { readPhotoReplacement } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { operationNotificationPolicy, shownEverywhere } from '@/lib/platform/notifications';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CopiedAdjustment, PutOnPhoto } from '@/state/adjustmentClipboardStore';
import { GIVEN_EDITS_KEY, requestGiveEdit } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';

/** The edit a project's photos got last, so a photo that comes later can be offered it. */
export interface GivenEdit {
  readonly projectId: string;
  readonly createdAt: number;
  /** When it was given: a photo added after this has not got it. */
  readonly at: number;
  readonly fromPhotoId: string;
  readonly photoName: string;
  readonly items: readonly CopiedAdjustment[];
  readonly putOn?: readonly PutOnPhoto[];
  /** The newest photo the person was told of, so one arrival is told once. */
  readonly toldUpTo: number;
}

const MAX_PROJECTS = 20;
const SETTLED_MS = 2_500;
const NOTICE_MS = 30_000;
const LATE_NOTICE = 'give-edit-late';

function readNode(value: unknown): AdjustmentNode | null {
  const { id, opacity, params, type } = (value ?? {}) as Partial<Record<string, unknown>>;
  if (typeof id !== 'string' || typeof type !== 'string' || !hasOp(type as AdjustmentNode['type']) || typeof params !== 'object' || params === null) return null;
  if (opacity !== undefined && !(typeof opacity === 'number' && opacity >= 0 && opacity <= 1)) return null;
  const node = { id, type: type as AdjustmentNode['type'], enabled: true, params: params as AdjustmentNode['params'], ...(opacity === undefined ? {} : { opacity }) };
  const specs = new Map(getOpDefinition(node.type).params.map((spec) => [spec.name, spec]));
  return Object.entries(params).every(([name, held]) => isOpParamValue(held, specs.get(name))) ? node : null;
}

function readGiven(value: unknown): GivenEdit | null {
  const { at, createdAt, fromPhotoId, items, photoName, projectId, toldUpTo } = (value ?? {}) as Partial<Record<string, unknown>>;
  if (typeof projectId !== 'string' || typeof fromPhotoId !== 'string' || typeof photoName !== 'string' || !isStoredTime(at) || !isStoredTime(createdAt)
    || !isStoredTime(toldUpTo) || !Array.isArray(items) || items.length === 0) return null;
  const read = items.map((item: unknown): CopiedAdjustment | null => {
    const { label, node: held } = (item ?? {}) as Partial<Record<string, unknown>>;
    const node = readNode(held);
    return node && typeof label === 'string' ? { node, label, bound: null, layer: null } : null;
  });
  return read.includes(null) ? null : { at, createdAt, fromPhotoId, items: read as CopiedAdjustment[], photoName, projectId, toldUpTo };
}

const list = createLocalRecordList<GivenEdit>({ key: GIVEN_EDITS_KEY, field: 'given', limit: MAX_PROJECTS, parse: readGiven, identity: ({ projectId }) => projectId });
/** What cannot be stored as plain settings (a LUT, an adjustment layer's blending, what was put on the photo) is remembered until the tab closes. */
const inThisTab = new Map<string, GivenEdit>();

const isPlain = ({ items, putOn = [] }: GivenEdit): boolean => putOn.length === 0 && items.every(({ layer, lut }) => layer === null && lut === undefined);

export function givenEditOf({ createdAt, id }: Pick<LibraryProject, 'id' | 'createdAt'>): GivenEdit | null {
  const given = inThisTab.get(id) ?? list.read().find(({ projectId }) => projectId === id);
  return given?.createdAt === createdAt ? given : null;
}

export function rememberGivenEdit(given: GivenEdit): void {
  inThisTab.set(given.projectId, given);
  const others = list.read().filter(({ projectId }) => projectId !== given.projectId);
  // An older edit must not come back after a reload in place of one that could not be stored.
  list.write(isPlain(given) ? [{ ...given, items: given.items.map((item) => ({ ...item, bound: null })) }, ...others].sort((a, b) => b.at - a.at) : others);
}

export function forgetGivenEdit(projectId: string): void {
  inThisTab.delete(projectId);
  list.write(list.read().filter((given) => given.projectId !== projectId));
}

const nameKey = ({ title }: LibraryDocumentRef): string => title.trim().toLowerCase();
const isEdited = ({ originalFolder, originalHandle, source, sourceByteHash }: LibraryDocumentRef): boolean =>
  source.kind === 'snapshot' && (sourceByteHash === undefined || originalHandle !== undefined || originalFolder !== undefined);

/** When this photo came to be without the edit: it was added, or a newer file took the place of its saved edit. */
function cameAt(ref: LibraryDocumentRef): number {
  const replacement = readPhotoReplacement(ref);
  const before = replacement && ref.source.kind === 'snapshot' && ref.source.tileDocumentId === replacement.tileDocumentId
    ? ref.versions?.find(({ id }) => id === replacement.archivedVersionId) : undefined;
  return before && before.sourceByteHash === undefined ? Math.max(ref.addedAt, before.savedAt) : ref.addedAt;
}

/**
 * The photos that came after the edit was given and could get it. One that shares its name with an earlier photo is a new
 * shot of it, or another product under its name: it is offered the edit only where the earlier one had it.
 */
export function latePhotos(project: LibraryProject, { at }: GivenEdit): readonly LibraryDocumentRef[] {
  const earlier = new Map(project.documents.filter((ref) => cameAt(ref) <= at).map((ref) => [nameKey(ref), ref]));
  return project.documents.filter((ref) => {
    if (cameAt(ref) <= at || ref.flag === 'reject' || ref.source.kind === 'placeholder') return false;
    const twin = earlier.get(nameKey(ref));
    return !twin || isEdited(twin);
  });
}

function offerLate(project: LibraryProject, given: GivenEdit, showToast: CanvasActions['showToast']): void {
  const late = latePhotos(project, given);
  const newest = Math.max(0, ...late.map(cameAt));
  if (newest <= given.toldUpTo) return;
  rememberGivenEdit({ ...given, toldUpTo: newest });
  showToast(COPY.late(late.length, given.photoName), 'info', { label: COPY.lateGive(late.length), run: () => requestGiveEdit({
    projectId: project.id, fromPhotoId: given.fromPhotoId, copied: { documentId: '', photoName: given.photoName, items: given.items, putOn: given.putOn }, photoIds: late.map(({ id }) => id),
  }) }, undefined, { ...shownEverywhere(operationNotificationPolicy(null, 'info'), LATE_NOTICE), ending: { kind: 'timed', delayMs: NOTICE_MS }, replaceKey: LATE_NOTICE });
}

/** Offers a project's given edit to photos that arrive later, once they have stopped arriving. */
export function watchForLatePhotos(showToast: () => CanvasActions['showToast'] | undefined): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    const show = showToast();
    if (!show) return;
    for (const project of useLibraryStore.getState().projects) {
      const given = project.deletedAt === undefined ? givenEditOf(project) : null;
      if (given) offerLate(project, given, show);
    }
  };
  const wait = () => { clearTimeout(timer); timer = setTimeout(look, SETTLED_MS); };
  const stop = useLibraryStore.subscribe(({ projects }, before) => { if (projects !== before.projects) wait(); });
  wait();
  return () => { stop(); clearTimeout(timer); };
}
