import { Suspense, useEffect, useMemo, useRef, useState } from 'react';

import type { PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type {
  BatchExportReviewRequest,
  ConfirmedBatchExportReview,
} from '@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog';
import { projectUnsavedPhotoIds } from './projectEditorSession';
import { finishedPhotos, withoutLeftOut } from './projectExportPlan';
import { useProjectPhotoLookSnapshot } from './useProjectPhotoLookStates';

// Export Selected's settings review loads when an export is requested, not with Projects (ADR 0148).
const ProjectBatchExportReviewDialog = retryableSurface(async () => {
  const module = await import('@/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog');
  await (await import('@/lib/library/projectExportSettings')).settleOldExportSettings();
  return { default: module.ProjectBatchExportReviewDialog };
}, 'Export Photos', 'dialog', { widthClass: 'w-[min(640px,calc(100vw-2rem))]', rows: 6, title: null });

const UnsavedExportQuestion = retryableSurface(async () => {
  const module = await import('@/ui/projects/batch-export-review-lazy/UnsavedExportQuestion');
  return { default: module.UnsavedExportQuestion };
}, 'Export Photos', 'dialog', { widthClass: 'w-[min(440px,calc(100vw-2rem))]', rows: 3, title: null });

/**
 * The photos whose open, unsaved edits this export would leave out. An export of the project counts every photo but
 * the rejects, so "Export 4 Changed" also names the fifth that is changed and not saved yet. A look's export names its
 * unsaved photos in its settings alone: saving over a kept result would make it another photo than the one reviewed.
 */
function unsavedInExport({ documents, scopeOptions, unsavedPhotoIds, lookName }: BatchExportReviewRequest): readonly LibraryDocumentRef[] {
  if (!unsavedPhotoIds?.size || lookName) return [];
  const all = scopeOptions?.find(option => option.id === 'all')?.documents.filter(ref => ref.flag !== 'reject') ?? [];
  return [...new Map([...documents, ...all].map(ref => [ref.id, ref])).values()].filter(ref => unsavedPhotoIds.has(ref.id));
}

/** The same export over the photos as the project holds them now: `asked` may have been saved since it was built. */
function requestAsSavedNow(request: BatchExportReviewRequest, projectId: string, asked: readonly LibraryDocumentRef[]): BatchExportReviewRequest {
  const project = useLibraryStore.getState().projects.find(entry => entry.id === projectId);
  if (!project) return request;
  const stored = new Map(project.documents.map(ref => [ref.id, ref]));
  const now = (refs: readonly LibraryDocumentRef[]) => refs.flatMap(ref => stored.get(ref.id) ?? []);
  const { tabs, activeTabId } = useDocumentTabsStore.getState();
  const { document, dirty } = useEditorStore.getState();
  const unsavedPhotoIds = projectUnsavedPhotoIds(project, tabs, activeTabId, document, dirty);
  // A photo saved just now is a changed photo.
  const changed = request.scopeOptions?.find(option => option.id === 'changed')?.documents;
  const added = changed ? asked.filter(ref => !unsavedPhotoIds.has(ref.id) && !changed.some(own => own.id === ref.id)) : [];
  const withAdded = (refs: readonly LibraryDocumentRef[]) => now(refs === changed || refs === request.documents && request.documents === changed ? [...refs, ...added] : refs);
  return {
    ...request, unsavedPhotoIds, documents: withAdded(request.documents),
    ...(request.namingUniverse ? { namingUniverse: now(request.namingUniverse) } : {}),
    ...(request.scopeOptions ? { scopeOptions: request.scopeOptions.map(option => ({ ...option, documents: withAdded(option.documents) })) } : {}),
  };
}

function refreshedScopeOptions(
  options: BatchExportReviewRequest['scopeOptions'],
  decisions: PhotoDecisions,
): BatchExportReviewRequest['scopeOptions'] {
  const all = options?.find(option => option.id === 'all');
  if (!all || !options) return options;
  // The menu and appearance must use the same ledger while retaining the export's captured photos and order.
  return options.map(option => option.id === 'edited-kept' ? {
    ...option,
    documents: finishedPhotos(all.documents, decisions),
  } : option);
}

interface ReviewProps {
  readonly request: BatchExportReviewRequest;
  readonly projectId: string;
  readonly projectName: string;
  readonly onSettle: (review: ConfirmedBatchExportReview | null) => void;
}

function Review({ request, projectId, projectName, onSettle }: ReviewProps) {
  return (
    <Suspense fallback={null}>
      <ProjectBatchExportReviewDialog
        {...request}
        onCancel={() => onSettle(null)}
        onConfirm={onSettle}
        onLoadClose={() => onSettle(null)}
        open
        projectId={projectId}
        projectName={projectName}
      />
    </Suspense>
  );
}

/**
 * The request's own photos, order and names, with the picture each photo has now. A photo kept while the window was open
 * has a new saved picture; the export refuses the one captured before it as changed, and would leave the photo out.
 */
function withLivePhotos(request: BatchExportReviewRequest, project: LibraryProject): BatchExportReviewRequest {
  const stored = new Map(project.documents.map(ref => [ref.id, ref]));
  const saved = ({ source }: LibraryDocumentRef) => source.kind === 'snapshot' ? source.tileDocumentId : null;
  const now = (ref: LibraryDocumentRef) => {
    const current = stored.get(ref.id);
    return current && saved(current) !== null && saved(current) !== saved(ref) ? { ...current, title: ref.title, product: ref.product } : ref;
  };
  const live = (refs: readonly LibraryDocumentRef[]) => {
    const next = refs.map(now);
    return next.some((ref, index) => ref !== refs[index]) ? next : refs;
  };
  return {
    ...request, documents: live(request.documents),
    ...(request.namingUniverse ? { namingUniverse: live(request.namingUniverse) } : {}),
    ...(request.scopeOptions ? { scopeOptions: request.scopeOptions.map(option => ({ ...option, documents: live(option.documents) })) } : {}),
  };
}

function LiveProjectReview({ project, request: asked, ...props }: ReviewProps & { project: LibraryProject }) {
  const request = useMemo(() => withLivePhotos(asked, project), [asked, project]);
  const snapshot = useProjectPhotoLookSnapshot(project);
  const { status } = snapshot;
  // Until this reader has its own look records, both come from the page: which answers still settle a photo depends on them.
  const loading = status === 'loading' && snapshot.states.size === 0;
  const lookStates = loading ? request.lookStates : snapshot.states;
  const fixKinds = loading && request.fixKinds ? request.fixKinds : snapshot.fixKinds;
  const current = useMemo(() => {
    const live = withoutLeftOut({ ...request, lookStates, fixKinds });
    return { ...live, scopeOptions: refreshedScopeOptions(live.scopeOptions, { lookStates, fixKinds }) };
  }, [fixKinds, lookStates, request]);
  return <Review {...props} request={{ ...current, lookStatus: status }} />;
}

function ProjectReview(props: ReviewProps) {
  const project = useLibraryStore(state => state.projects.find(entry => entry.id === props.projectId));
  return project ? <LiveProjectReview {...props} project={project} /> : <Review {...props} />;
}

export function useProjectBatchExportReview(projectId: string, projectName: string) {
  const [pendingState, setPendingState] = useState<BatchExportReviewRequest | null>(null);
  const [unsaved, setUnsaved] = useState<readonly LibraryDocumentRef[]>([]);
  const resolverRef = useRef<((review: ConfirmedBatchExportReview | null) => void) | null>(null);

  useEffect(
    () => () => {
      resolverRef.current?.(null);
      resolverRef.current = null;
    },
    [projectId],
  );

  const settle = (review: ConfirmedBatchExportReview | null) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setPendingState(null);
    resolve?.(review);
  };

  return {
    showing: pendingState !== null,
    review: (request: BatchExportReviewRequest) =>
      new Promise<ConfirmedBatchExportReview | null>((resolve) => {
        resolverRef.current?.(null);
        resolverRef.current = resolve;
        setUnsaved(unsavedInExport(request));
        setPendingState(request);
      }),
    dialog: pendingState && unsaved.length > 0
      ? <Suspense fallback={null}>
        <UnsavedExportQuestion onCancel={() => settle(null)} onLoadClose={() => settle(null)} photos={unsaved} projectId={projectId}
          onContinue={() => { setPendingState(requestAsSavedNow(pendingState, projectId, unsaved)); setUnsaved([]); }} />
      </Suspense>
      : pendingState
      ? <ProjectReview onSettle={settle} projectId={projectId} projectName={projectName} request={pendingState} />
      : null,
  };
}
