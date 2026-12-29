/** What stands between this project and a full delivery, each with the number that is true now. */
import { isLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { BrowserStorageEstimate } from '@/lib/library/storageUsage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { showProjectStorageMeter } from '@/ui/projects/detailModel';
import { pendingToDeliver, type ProjectOverview } from '@/ui/projects/overview/projectOverview';

export type ProjectHealthIssue =
  /** The photo's file is on another device or not downloaded, so no export here can hold it. */
  | { readonly kind: 'not-here'; readonly count: number }
  /** The linked file was moved, renamed or deleted. */
  | { readonly kind: 'unreadable'; readonly count: number; readonly firstTitle: string }
  /** Another file lies under the photo's name than the one it was added from. */
  | { readonly kind: 'replaced'; readonly count: number; readonly firstTitle: string }
  | { readonly kind: 'export-short'; readonly missed: number; readonly total: number }
  | { readonly kind: 'run-failed'; readonly jobId: string }
  /** A look run paused because its results have no room left. */
  | { readonly kind: 'results-full'; readonly jobId: string }
  | { readonly kind: 'storage-low'; readonly usedShare: number }
  | { readonly kind: 'unsaved'; readonly count: number };

export interface ProjectHealthInput {
  readonly overview: Pick<ProjectOverview, 'ids' | 'lastExport' | 'toDeliver' | 'readyToDeliver' | 'deliveredEditedOnly'>;
  readonly receipt: ProjectExportReceipt | null;
  /** This project's look runs, in any order. */
  readonly jobs: readonly AutomationJobRecord[];
  readonly storage: BrowserStorageEstimate | null;
  readonly unreadable: readonly Pick<LibraryDocumentRef, 'id' | 'title'>[];
  /** Photos whose file was replaced; see `findReplacedPhotos`. */
  readonly replaced: readonly Pick<LibraryDocumentRef, 'id' | 'title'>[];
  readonly unsaved: ReadonlySet<string>;
}

export function projectHealth({ overview, receipt, jobs, storage, unreadable, replaced, unsaved }: ProjectHealthInput): readonly ProjectHealthIssue[] {
  const issues: ProjectHealthIssue[] = [];
  const { ids, lastExport } = overview;
  const missing = unreadable.filter(ref => ids.chosen.has(ref.id));
  if (missing.length > 0) issues.push({ kind: 'unreadable', count: missing.length, firstTitle: missing[0]!.title });
  // Also a photo that is left out: its next edit would go onto the other file.
  if (replaced.length > 0) issues.push({ kind: 'replaced', count: replaced.length, firstTitle: replaced[0]!.title });
  if (ids.blocked.size > 0) issues.push({ kind: 'not-here', count: ids.blocked.size });
  // Only while something is still undelivered: a later export of those photos settles it.
  if (receipt && pendingToDeliver(overview) > 0
    && (lastExport === 'partial' || lastExport === 'failed' || lastExport === 'stopped'
      || lastExport === 'interrupted' || lastExport === 'unconfirmed')) {
    const missed = lastExport === 'interrupted' ? pendingToDeliver(overview) : receipt.failed + receipt.unrequested;
    issues.push({ kind: 'export-short', missed, total: receipt.total });
  }
  // Only the newest run: a run that worked after a failed one settles it.
  const newest = jobs.reduce<AutomationJobRecord | null>((best, job) => !best || job.createdAt > best.createdAt ? job : best, null);
  if (newest?.status === 'failed') issues.push({ kind: 'run-failed', jobId: newest.id });
  const full = jobs.find(job => job.methodHold?.kind === 'storage-full');
  if (full) issues.push({ kind: 'results-full', jobId: full.id });
  if (storage && showProjectStorageMeter(storage)) issues.push({ kind: 'storage-low', usedShare: storage.usageBytes / storage.quotaBytes });
  const open = [...unsaved].filter(id => ids.chosen.has(id)).length;
  if (open > 0) issues.push({ kind: 'unsaved', count: open });
  return issues;
}

/** Linked files opened at once while looking for missing ones. */
const PARALLEL = 4;

/**
 * Linked photos whose file is gone. Never asks for permission, and a file it may not look at is not called missing.
 * Files in a desktop folder grant are left out: reading one there loads all its bytes.
 */
export async function missingLinkedPhotos(documents: readonly LibraryDocumentRef[], signal: AbortSignal,
  read: typeof readLinkedFile = readLinkedFile): Promise<readonly LibraryDocumentRef[]> {
  const linked = documents.filter(ref => isLinkedSource(ref.source));
  const missing = new Set<string>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, linked.length) }, async () => {
    while (next < linked.length && !signal.aborted) {
      const ref = linked[next++]!;
      const result = await read(ref.source, { mustBe: 'whatever-is-there', prompt: false }).catch(() => null);
      if (result && !result.ok && result.reason === 'missing') missing.add(ref.id);
    }
  }));
  return signal.aborted ? [] : linked.filter(ref => missing.has(ref.id));
}
