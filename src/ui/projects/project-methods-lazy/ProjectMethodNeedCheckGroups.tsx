/**
 * Collapsible reason-grouped view for look results that need a check.
 *
 * Contract: every card displays either a rendered result draft or the original's thumbnail
 * labelled "Original" (with a text fallback when no thumbnail is readable, never an empty box).
 * Group actions only navigate to scoped settings or select photos in the project grid; nothing
 * here keeps, alters or flags a photo.
 *
 * Pointer: grouping and near-miss ordering live in `./projectMethodNeedCheckModel`.
 */
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { queryOnlyReadPermission } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { runLocalMethod, type LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryThumbnailVisibility } from '@/ui/projects/LibraryThumbnailImage';
import { useLibraryThumbnail } from '@/ui/projects/useLibraryThumbnailSource';
import type { ProjectMethodResultRow, ProjectMethodSourceReader } from './projectMethodFlow';
import { groupNeedCheckRows, needCheckCardDetail, type ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';
import { formatMethodResultCardMarks, PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON } from './projectMethodsStyles';
import { downscaleRgba, RgbaView, type RgbaPixels } from './RgbaView';

const CARD = 'grid min-w-0 grid-cols-1 content-start gap-2 rounded border border-border bg-panel-raised p-3';
const FRAME = 'flex h-28 items-center justify-center overflow-hidden rounded border border-border bg-input';
const DRAFT_PREVIEW_EDGE = 360;

const defaultReadSource: ProjectMethodSourceReader = (project, id) =>
  readProjectMethodSource(project, id, { ensureReadPermission: queryOnlyReadPermission });

function OriginalThumbnail({ title, value }: {
  readonly title: string;
  readonly value: string | null | undefined;
}) {
  const { host, near } = useLibraryThumbnailVisibility<HTMLSpanElement>();
  const { source, pending } = useLibraryThumbnail(near ? value : null);
  const waiting = Boolean(value) && (!near || pending);
  return (
    <span className={FRAME} ref={host}>
      {source ? (
        <img alt={title} className="max-h-full max-w-full object-contain" src={source} />
      ) : (
        <span className="px-2 text-center text-[11px] text-secondary">
          {waiting ? COPY.processing : COPY.samplePreviewUnavailable}
        </span>
      )}
    </span>
  );
}

export interface ProjectMethodNeedCheckGroupsProps {
  readonly jobId: string;
  readonly project: LibraryProject;
  readonly rows: readonly ProjectMethodResultRow[];
  readonly terminal: boolean;
  readonly busy: boolean;
  readonly connected: boolean;
  readonly lookDefinition?: GeneralImageMethodDefinition | null;
  readonly parameters?: Readonly<Record<string, number | boolean | string>>;
  readonly readCandidate?: (jobId: string, ordinal: number) => Promise<{ readonly candidate: Pick<LocalMethodCandidate, 'preview'> } | null>;
  readonly readDraftSource?: ProjectMethodSourceReader;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onOpenInAsk?: (documentRefId: string) => void;
  readonly onTryGroupAgain?: (photoIds: readonly string[]) => void;
  readonly onSelectInProject?: (photoIds: readonly string[]) => void;
}

export function ProjectMethodNeedCheckGroups({
  jobId,
  project,
  rows,
  terminal,
  busy,
  connected,
  lookDefinition,
  parameters,
  readCandidate,
  readDraftSource = defaultReadSource,
  onOpenInEditor,
  onOpenInAsk,
  onTryGroupAgain,
  onSelectInProject,
}: ProjectMethodNeedCheckGroupsProps) {
  const [drafts, setDrafts] = useState<ReadonlyMap<number, RgbaPixels | null>>(() => new Map());

  const refs = useMemo(() => new Map(project.documents.map(ref => [ref.id, ref])), [project.documents]);
  const photoSizes = useMemo(
    () => new Map(project.documents.flatMap(ref => ref.width > 0 && ref.height > 0 ? [[ref.id, { width: ref.width, height: ref.height }]] : [])),
    [project.documents],
  );
  const eligiblePhotoIds = useMemo(() => new Set(projectMethodPhotos(project).map(photo => photo.id)), [project]);

  const groups = useMemo(
    () => groupNeedCheckRows(rows, { lookDefinition, parameters, photoSizes }),
    [rows, lookDefinition, parameters, photoSizes],
  );

  useEffect(() => {
    const next = rows.find(row => !drafts.has(row.ordinal) && (
      row.hasCandidate || Boolean(readCandidate) || Boolean(terminal && row.failure?.hasDraft && lookDefinition)
    ));
    if (!next) return;
    let active = true;
    void (async () => {
      let pixels: RgbaPixels | null = null;
      if (next.hasCandidate || readCandidate) {
        const reader = readCandidate ?? ((id: string, ordinal: number) => automationJobsDatabase.readMethodCandidate(id, ordinal));
        const stored = await reader(jobId, next.ordinal).catch(() => null);
        if (stored?.candidate?.preview) {
          try { pixels = downscaleRgba(stored.candidate.preview, DRAFT_PREVIEW_EDGE); }
          catch { pixels = null; }
        }
      }
      if (!pixels && active && terminal && next.failure?.hasDraft && lookDefinition) {
        try {
          const source = await readDraftSource(project, next.documentRefId);
          if (!active) return;
          const rendered = await runLocalMethod(lookDefinition, source, parameters ?? {});
          const candidate = rendered.status === 'checks-passed' ? rendered.candidate : rendered.draft;
          if (candidate?.preview) pixels = downscaleRgba(candidate.preview, DRAFT_PREVIEW_EDGE);
        } catch {
          pixels = null;
        }
      }
      if (active) {
        setDrafts(current => current.has(next.ordinal) ? current : new Map(current).set(next.ordinal, pixels));
      }
    })();
    return () => { active = false; };
  }, [drafts, jobId, lookDefinition, parameters, project, readCandidate, readDraftSource, rows, terminal]);

  const renderCard = (row: ProjectMethodResultRow, group: ProjectMethodNeedCheckGroup) => {
    const ref = refs.get(row.documentRefId);
    const title = ref?.title ?? row.documentRefId;
    const draft = drafts.get(row.ordinal) ?? null;
    const detail = needCheckCardDetail(row, group, terminal);
    const markNotFound = Boolean(row.failure?.failures.includes('mark-not-found'));
    const cardMarks = markNotFound || row.markNotCheckedReason
      ? formatMethodResultCardMarks({
          markNotFound,
          markNotCheckedReason: row.markNotCheckedReason ?? null,
        })
      : null;
    const cardNotes = cardMarks && cardMarks.visible.length ? cardMarks.visible.join(' · ') : null;
    const extraCardDetails = cardMarks ? [...cardMarks.overflow, ...cardMarks.details] : [];

    return (
      <li
        className={CARD}
        data-project-method-result={row.documentRefId}
        data-project-method-result-state={row.state}
        key={row.ordinal}
      >
        <h4 className="truncate text-[12px] font-medium text-primary" title={title}>{title}</h4>
        <figure className="grid min-w-0 grid-cols-1 gap-1">
          <figcaption className="text-[11px] text-secondary">{draft ? COPY.resultDraft : COPY.original}</figcaption>
          {draft ? (
            <div className={FRAME}>
              <RgbaView className="max-h-full max-w-full object-contain" label={`${title} ${COPY.resultDraft}`} pixels={draft} />
            </div>
          ) : (
            <OriginalThumbnail title={title} value={ref?.thumbnail} />
          )}
        </figure>
        {cardNotes ? (
          <p className="text-[11px] text-secondary" data-project-method-card-notes="true">{cardNotes}</p>
        ) : null}
        {extraCardDetails.length ? (
          <details className="text-[11px] text-secondary" data-project-method-card-details="true">
            <summary className="focus-ring w-fit cursor-pointer">{COPY.cardDetails}</summary>
            <ul className="mt-1 grid gap-1 pl-3">
              {extraCardDetails.map(entry => <li key={entry}>{entry}</li>)}
            </ul>
          </details>
        ) : null}
        {detail ? (
          <p className="text-[12px] text-secondary" role={row.peerBusy ? 'status' : undefined}>{detail}</p>
        ) : null}
        {terminal ? (
          <div className="flex flex-wrap gap-2">
            <button
              className={BUTTON}
              disabled={busy || !onOpenInEditor || !ref || ref.source.kind === 'placeholder'}
              onClick={event => onOpenInEditor?.(row.documentRefId, event.currentTarget)}
              type="button"
            >
              {COPY.openInEditor}
            </button>
            {connected && row.state === 'needs-check' && onOpenInAsk && ref && ref.source.kind !== 'placeholder' ? (
              <button
                className={BUTTON}
                disabled={busy}
                onClick={() => onOpenInAsk(row.documentRefId)}
                title={COPY.openInAskHelp}
                type="button"
              >
                {COPY.openInAsk}
              </button>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className="grid gap-3" data-project-method-check-groups="true">
      {groups.map(group => {
        const groupPhotoIds = [...new Set(
          group.rows.map(row => row.documentRefId).filter(id => eligiblePhotoIds.has(id)),
        )];
        const canTrySettings = terminal && Boolean(onTryGroupAgain) && group.canRetryWithSettings && groupPhotoIds.length >= 3;
        const showTooFewNote = terminal && Boolean(onTryGroupAgain) && group.canRetryWithSettings
          && groupPhotoIds.length > 0 && groupPhotoIds.length < 3;
        const canSelectInProject = terminal && Boolean(onSelectInProject) && groupPhotoIds.length > 0 && group.kind !== 'peer-busy';

        return (
          <details
            className="group rounded border border-border bg-panel p-3"
            data-project-method-check-group={group.kind}
            key={group.kind}
            open
          >
            <summary className="focus-ring flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded select-none [&::-webkit-details-marker]:hidden">
              <span
                className="flex items-center gap-1.5 text-[12px] font-semibold text-primary"
                role={group.kind === 'peer-busy' ? 'status' : undefined}
              >
                <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted transition-transform group-open:rotate-90" />
                <span>{COPY.needCheckGroupHeading(group.title, group.rows.length)}</span>
              </span>
              <span className="text-[12px] text-secondary">{group.fix}</span>
            </summary>
            <div className="grid gap-2.5 pt-2.5">
              {canTrySettings || canSelectInProject || showTooFewNote ? (
                <div className="flex flex-wrap items-center gap-2">
                  {canTrySettings ? (
                    <button
                      className={BUTTON}
                      disabled={busy}
                      onClick={() => onTryGroupAgain?.(groupPhotoIds)}
                      type="button"
                    >
                      {COPY.tryGroupAgain(groupPhotoIds.length)}
                    </button>
                  ) : null}
                  {canSelectInProject ? (
                    <button
                      className={BUTTON}
                      disabled={busy}
                      onClick={() => onSelectInProject?.(groupPhotoIds)}
                      type="button"
                    >
                      {COPY.selectGroupInProject(groupPhotoIds.length)}
                    </button>
                  ) : null}
                  {showTooFewNote ? (
                    <p className="text-[11px] text-secondary">{COPY.tryGroupTooFew}</p>
                  ) : null}
                </div>
              ) : null}
              <ul className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {group.rows.map(row => renderCard(row, group))}
              </ul>
            </div>
          </details>
        );
      })}
    </div>
  );
}
