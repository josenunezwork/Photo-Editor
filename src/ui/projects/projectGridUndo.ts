import { create } from 'zustand';
import type { ProductListSaveReceipt } from '@/lib/library/organization-lazy/productListMatch';
import type { PhotoRenameRequest } from '@/lib/library/projectPhotoNames';
import type { ReviewMarkReceipt } from '@/lib/library/projectReviewMarks';
import type { TriageFlagChange } from '@/lib/library/projectTriageFlags';
import type { LibraryProductFamilyOverride } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

export interface ProductFamilyReceipt {
  readonly projectId: string;
  readonly createdAt: number;
  readonly changes: readonly { readonly id: string; readonly before: LibraryProductFamilyOverride | null; readonly after: LibraryProductFamilyOverride | null }[];
}

/** One saved change the project page can take back. Each receipt holds the earlier and the written value, so Undo never overwrites a newer one. */
export type ProjectGridChange =
  | { readonly kind: 'mark'; readonly receipt: ReviewMarkReceipt }
  | { readonly kind: 'product'; readonly receipt: ProductListSaveReceipt }
  | { readonly kind: 'family'; readonly receipt: ProductFamilyReceipt }
  | { readonly kind: 'rename'; readonly receipt: PhotoRenameRequest }
  | { readonly kind: 'triage'; readonly receipt: { readonly projectId: string; readonly createdAt: number; readonly change: TriageFlagChange } };
/** The kinds {@link undoProjectGridChange} writes; a rename and Ask's photo review each undo through their own all-or-nothing write. */
export type StoredGridChange = Extract<ProjectGridChange, { kind: 'mark' | 'product' | 'family' }>;

const MAX_CHANGES = 100;
const NONE: readonly ProjectGridChange[] = [];

/**
 * The one undo order of a project page, newest first. Every writer records here once its write has landed, even
 * when the person has left the page by then, so the order is the order of the saves. Kept in memory for this tab.
 */
const useChanges = create<ReadonlyMap<string, readonly ProjectGridChange[]>>(() => new Map());

export function recordProjectGridChange(change: ProjectGridChange): void {
  const { projectId, createdAt } = change.receipt;
  useChanges.setState(changes => new Map(changes).set(projectId,
    [change, ...(changes.get(projectId) ?? NONE).filter(entry => entry.receipt.createdAt === createdAt)].slice(0, MAX_CHANGES)), true);
}

/** Records a rating or flag write's receipt; a write that changed nothing has none. */
export function recordProjectGridMark(receipt: ReviewMarkReceipt | null | undefined): void {
  if (receipt) recordProjectGridChange({ kind: 'mark', receipt });
}

export function retireProjectGridChange(change: ProjectGridChange): void {
  const { projectId } = change.receipt;
  useChanges.setState(changes => new Map(changes).set(projectId, (changes.get(projectId) ?? NONE).filter(entry => entry !== change)), true);
}

export function useProjectGridChanges(projectId: string): readonly ProjectGridChange[] {
  return useChanges(changes => changes.get(projectId) ?? NONE);
}

/** The change Undo takes back next. Review flags count only while the review still offers their Undo (Keep flags and close ends it). */
export function newestProjectGridChange(projectId: string, createdAt: number): ProjectGridChange | null {
  return useChanges.getState().get(projectId)?.find(({ kind, receipt }) => receipt.createdAt === createdAt
    && (kind !== 'triage' || useProjectTriageStore.getState().view?.undo === receipt.change)) ?? null;
}

/** Takes one change back and returns what to tell the person. A write that fails throws and keeps the change for another try. */
export async function undoProjectGridChange(change: StoredGridChange): Promise<string> {
  let message: string;
  if (change.kind === 'mark') {
    const { status } = await useLibraryStore.getState().undoDocumentsMark(change.receipt);
    message = status === 'changed' ? COPY.marksUndone : COPY.marksNothingToUndo;
  } else if (change.kind === 'product') {
    const { undoSelectedProductDetails } = await import('@/ui/projects/organization-lazy/ProjectProductListDialog');
    message = await undoSelectedProductDetails(change.receipt) ? COPY.productDetailsUndone : COPY.productDetailsNothingToUndo;
  } else {
    const { PRODUCT_FAMILY_COPY } = await import('./families-lazy/productFamilyCopy');
    const { status } = await useLibraryStore.getState().setDocumentsProductFamily(change.receipt.projectId,
      change.receipt.changes.map(({ id, before, after }) => ({ refId: id, productFamily: before, expected: after })));
    message = status === 'changed' ? PRODUCT_FAMILY_COPY.undoneCorrection : PRODUCT_FAMILY_COPY.nothingToUndo;
  }
  retireProjectGridChange(change);
  return message;
}
