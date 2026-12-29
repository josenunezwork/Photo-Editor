/**
 * Where a project stands, worked out from what the device already records and never stored: each photo's flag, look
 * state, fixes and versions, and the heads the last exports delivered. The project page and its tile call the same
 * functions, so they cannot show different numbers. Hub code imports this file at start-up: keep it small.
 */
import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { photoStanding } from '@/lib/library/deliverables/photoStanding';
import { withoutSameContent } from '@/lib/library/exportRecord/exportChanged';
import { diffProjectDeliveryState, photoDeliveryHeadWitness, type ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { projectExportReceiptStatus, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import { photoReplacementEpoch, readPhotoReplacement, versionEpochInReplacement } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { projectDeliverableDocuments, projectDeliveryDiffDocuments, wasWholeExport, withoutCulledRejects } from '@/ui/projects/projectDeliverableDocuments';
import { finishedPhotos } from '@/ui/projects/projectExportPlan';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { photoDecided } from './photoDecided';

/** The stages after Added, in order. `blocked` and `todo` are sets beside them: unexportable photos, and chosen photos still untouched. */
export const PROJECT_STAGES = ['chosen', 'edited', 'checked', 'delivered'] as const;
export type ProjectStage = typeof PROJECT_STAGES[number];
export type ProjectStageSet = ProjectStage | 'blocked' | 'todo';
export type ProjectStageIds = Readonly<Record<ProjectStageSet, ReadonlySet<string>>>;

export interface ProjectOverviewInput {
  readonly documents: readonly LibraryDocumentRef[];
  /** The recorded look states exports read, and the same states as the grid shows them (fixed and held included). */
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly resolvedStates: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  readonly fixKinds: ReadonlyMap<string, ProjectMethodFixKind>;
  /** False while the look records are being read, or cannot be: Edited and Checked are then unknown, not zero. */
  readonly looksKnown: boolean;
  /** This project's newest export receipt and delivered heads on this device. */
  readonly receipt: ProjectExportReceipt | null;
  readonly heads: ProjectDeliveryHeads | null;
  /** Photos that would come out the same as they were last written (`useExportRecord`). */
  readonly sameContent?: ReadonlySet<string>;
  /** Photo ids already recorded in the project record for an interrupted export (before settlement). */
  readonly interruptedDelivered?: ReadonlySet<string>;
}

export interface ProjectOverview {
  readonly added: number;
  /** Exactly the photos each number counts; the grid filters by these sets. */
  readonly ids: ProjectStageIds;
  /** Photos whose newest result is a draft nobody has kept. A draft changes no photo, so it is not Edited. */
  readonly drafts: ReadonlySet<string>;
  readonly looksKnown: boolean;
  /** False when an export asked for photos but which ones it delivered is not on record. */
  readonly deliveryKnown: boolean;
  /** Photos the next export would write that no export has written as they are now. */
  readonly toDeliver: number;
  /** Of `toDeliver`, the photos not in `todo` (edited, checked, or ready when untouched photos were not left out). */
  readonly readyToDeliver: number;
  /** True when the recorded delivery left untouched photos out: at least one chosen photo has a delivered head and every one of them is edited or checked. */
  readonly deliveredEditedOnly: boolean;
  /** The newest export's outcome; null when this project was never exported here. */
  readonly lastExport: ReturnType<typeof projectExportReceiptStatus> | null;
}

/** Photos still to export: excludes untouched `todo` photos when the recorded delivery sent edited or checked photos only. */
export function pendingToDeliver(overview: Pick<ProjectOverview, 'toDeliver' | 'readyToDeliver' | 'deliveredEditedOnly'>): number {
  return overview.deliveredEditedOnly ? overview.readyToDeliver : overview.toDeliver;
}

/** Splits a changed-or-new delivery list into photos to export now and untouched `todo` photos left out on purpose. */
export function partitionChangedDelivery<T extends { readonly id: string }>(
  changed: readonly T[] | null | undefined,
  overview: Pick<ProjectOverview, 'deliveredEditedOnly'> & { readonly ids: Pick<ProjectStageIds, 'todo'> },
): { readonly ready: readonly T[]; readonly ids: ReadonlySet<string>; readonly untouched: number } {
  if (!changed?.length) return { ready: [], ids: new Set<string>(), untouched: 0 };
  const ready = overview.deliveredEditedOnly ? changed.filter(ref => !overview.ids.todo.has(ref.id)) : changed;
  return { ready, ids: new Set(ready.map(ref => ref.id)), untouched: changed.length - ready.length };
}

/**
 * The person saved this photo from the editor. A replaced file also shelves a version, but is not an edit. The first save
 * of a photo linked to a file shelves none: that file stays its original.
 */
export function hasOwnEdit(ref: LibraryDocumentRef): boolean {
  const { source } = ref;
  // An Undo shelves the edit it took back: what counts is the photo as it is now, and this one is its original again.
  if (source.kind === 'handle' || source.kind === 'folder') return false;
  if (source.kind === 'snapshot' && source.tileDocumentId === ref.importedSnapshot?.tileDocumentId) return false;
  if (source.kind === 'snapshot' && (ref.originalHandle || ref.originalFolder) && photoReplacementEpoch(ref) === 0) return true;
  const versions = ref.versions ?? [];
  const replacement = readPhotoReplacement(ref);
  if (!replacement) return versions.length > 0;
  const epoch = photoReplacementEpoch(ref);
  return versions.some(version => versionEpochInReplacement(replacement, version.id) === epoch);
}

export function projectOverview(input: ProjectOverviewInput): ProjectOverview {
  const { documents, resolvedStates, receipt, heads } = input;
  const sameContent = input.sameContent ?? new Set<string>();
  const isInterrupted = receipt?.outcome === 'interrupted';
  const interruptedSet = isInterrupted
    ? new Set<string>([
      ...(input.interruptedDelivered ?? []),
      ...(heads && receipt && heads.receiptId === receipt.id
        ? documents.filter(ref => heads.heads[ref.id] === photoDeliveryHeadWitness(ref)).map(ref => ref.id)
        : []),
    ])
    : null;
  const wasWhole = isInterrupted && wasWholeExport(receipt.total, documents, finishedPhotos(documents, input), input);
  const hasInterruptedRecord = wasWhole && (
    (interruptedSet !== null && interruptedSet.size > 0)
    || receipt.requested === 0
  );
  const ids = {
    chosen: new Set<string>(), edited: new Set<string>(), checked: new Set<string>(),
    delivered: new Set<string>(), blocked: new Set<string>(), todo: new Set<string>(),
  };
  const drafts = new Set<string>();
  let recordedDelivered = 0;
  let recordedUntouched = false;
  for (const ref of documents) {
    const { id } = ref;
    const decided = photoDecided(ref, input);
    if (ref.flag === 'reject' || decided === 'left-out') continue;
    ids.chosen.add(id);
    const isBlocked = ref.source.kind === 'placeholder';
    if (isBlocked) ids.blocked.add(id);
    const state = resolvedStates.get(id) ?? 'none';
    const isDraft = state === 'ready' || state === 'held';
    if (isDraft) drafts.add(id);
    const isEdited = hasOwnEdit(ref) || decided === 'kept';
    if (isEdited) ids.edited.add(id);
    // Saving an edit is not a check: only a decision about the photo as it is now counts.
    if (decided) ids.checked.add(id);
    const inInterrupted = hasInterruptedRecord ? (interruptedSet?.has(id) ?? false) : false;
    const hasDeliveredHead = hasInterruptedRecord ? inInterrupted : heads?.heads[id] !== undefined;
    if (hasDeliveredHead) {
      recordedDelivered += 1;
      if (!isEdited && !decided) recordedUntouched = true;
    }
    const isDelivered = hasInterruptedRecord
      ? inInterrupted
      : hasDeliveredHead && (heads!.heads[id] === photoDeliveryHeadWitness(ref) || sameContent.has(id));
    if (isDelivered) ids.delivered.add(id);
    if (!isEdited && !decided && !isDelivered && !isBlocked && !isDraft && state !== 'needs-check' && photoStanding(id, input) !== 'undecided') {
      ids.todo.add(id);
    }
  }
  const deliveredEditedOnly = recordedDelivered > 0 && !recordedUntouched;
  // The band's own count (`useCatalogueDelivery`), so the tile's number is the one Export Changed carries.
  const waiting = hasInterruptedRecord
    ? withoutCulledRejects(projectDeliverableDocuments(documents, input)).documents.filter(ref => !interruptedSet?.has(ref.id))
    : heads
      ? withoutSameContent(diffProjectDeliveryState(projectDeliveryDiffDocuments(documents, input, heads), heads).changedOrNew, sameContent)
      : withoutCulledRejects(projectDeliverableDocuments(documents, input)).documents;
  const readyToDeliver = hasInterruptedRecord || heads
    ? partitionChangedDelivery(waiting, { ids, deliveredEditedOnly }).ready.length
    : waiting.filter(ref => ids.chosen.has(ref.id) && !ids.todo.has(ref.id)).length;
  return {
    added: documents.length, ids, drafts,
    looksKnown: input.looksKnown,
    deliveryKnown: wasWhole ? hasInterruptedRecord : heads !== null || receipt === null || receipt.requested === 0,
    toDeliver: waiting.length,
    readyToDeliver,
    deliveredEditedOnly,
    // Receipts are pruned before heads can be: delivered heads alone still say an export was made.
    lastExport: receipt ? projectExportReceiptStatus(receipt) : heads ? 'complete' : null,
  };
}

/** Delivered of chosen; null while either is unknown or nothing is chosen. */
export function projectProgress({ ids, deliveryKnown }: Pick<ProjectOverview, 'ids' | 'deliveryKnown'>): { readonly done: number; readonly of: number } | null {
  return deliveryKnown && ids.chosen.size > 0 ? { done: ids.delivered.size, of: ids.chosen.size } : null;
}

/** Each chosen photo counted once, at the furthest stage it has reached: the parts add up to Chosen. */
export function projectStageParts(ids: ProjectStageIds): Readonly<Record<ProjectStage, number>> {
  const parts = { chosen: 0, edited: 0, checked: 0, delivered: 0 };
  for (const id of ids.chosen) {
    parts[ids.delivered.has(id) ? 'delivered' : ids.checked.has(id) ? 'checked' : ids.edited.has(id) ? 'edited' : 'chosen'] += 1;
  }
  return parts;
}

/**
 * Sorting is the next step only until work has gone past it: once a photo has a draft or an edit, or an export was made, rejects
 * have done their job (they stay out) and asking about them again would hide what is really left.
 */
export function sortingIsNext(overview: Pick<ProjectOverview, 'ids' | 'drafts' | 'lastExport'>): boolean {
  return overview.ids.edited.size === 0 && overview.drafts.size === 0 && overview.lastExport === null;
}

export type ProjectNextStep =
  | { readonly kind: 'add' | 'done' }
  /** Look work already waiting on the person, or running: the words are the waiting item's own. */
  | { readonly kind: 'work' | 'sort'; readonly waiting: ProjectWaiting }
  | { readonly kind: 'look' | 'export' | 'export-changed'; readonly count: number }
  | { readonly kind: 'finish-export'; readonly count: number | null }
  | { readonly kind: 'todo'; readonly edited: number; readonly todo: number };

/** A look needs this many photos to be suggested from (the page's own rule for Looks…). */
export const LOOK_MIN_PHOTOS = 3;

/**
 * The one thing to do next, first match wins:
 * 1. no photos: add some;
 * 2. a look is running, or its results need the person: that;
 * 3. sorting was started and nothing is edited or exported yet: finish sorting;
 * 4. something was exported before: export what the last try left out, or what changed since, else say what is still to do, else all is delivered;
 * 5. nothing is edited or drafted: suggest a look;
 * 6. some photos are edited and others are still to do: say both;
 * 7. export what is ready (never photos still to do).
 * Null while the records it reads are not known, or when nothing here can be exported.
 */
export function projectNextStep({ overview, waiting, cull }: {
  readonly overview: ProjectOverview;
  readonly waiting: ProjectWaiting | null;
  readonly cull: ProjectWaiting | null;
}): ProjectNextStep | null {
  const { added, ids, drafts, readyToDeliver, lastExport } = overview;
  if (added === 0) return { kind: 'add' };
  if (waiting) return { kind: 'work', waiting };
  if (!overview.looksKnown) return null;
  if (!overview.deliveryKnown) return lastExport === 'interrupted' ? { kind: 'finish-export', count: null } : null;
  if (cull && sortingIsNext(overview)) return { kind: 'sort', waiting: cull };
  if (lastExport !== null) {
    const cutShort = lastExport === 'partial' || lastExport === 'failed' || lastExport === 'stopped'
      || lastExport === 'interrupted' || lastExport === 'unconfirmed';
    const ready = pendingToDeliver(overview);
    if (ready > 0) return { kind: cutShort ? 'finish-export' : 'export-changed', count: ready };
    if (ids.todo.size > 0) return { kind: 'todo', edited: ids.edited.size, todo: ids.todo.size };
    return { kind: 'done' };
  }
  // With every photo rejected or left out there is no photo a look is missing from.
  if (ids.chosen.size > 0 && ids.edited.size === 0 && drafts.size === 0 && ids.checked.size === 0 && added >= LOOK_MIN_PHOTOS) return { kind: 'look', count: ids.chosen.size };
  if ((ids.edited.size > 0 || ids.checked.size > 0) && ids.todo.size > 0) return { kind: 'todo', edited: ids.edited.size, todo: ids.todo.size };
  return readyToDeliver > 0 ? { kind: 'export', count: readyToDeliver } : null;
}
