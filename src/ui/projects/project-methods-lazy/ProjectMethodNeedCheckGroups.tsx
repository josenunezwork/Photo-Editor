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
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { queryOnlyReadPermission } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import type { CapabilitySandboxFactory } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  buildCapabilitySetRasters,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import { KEEP_SIZE_MIN_FILL, type GeneralImageMethodApprovedMarginMark } from '@/lib/automation/generalImage/methodRecipeTypes';
import { runLocalMethod, type LocalMethodCandidate, type LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { readCachedProjectThumbnail } from '@/lib/library/projectThumbnailCache';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryThumbnail } from '@/ui/projects/useLibraryThumbnailSource';
import type { ProjectMethodResultRow, ProjectMethodSourceReader } from './projectMethodFlow';
import { groupNeedCheckRows, needCheckCardDetail, type ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';
import {
  eligibleMarginTextOrdinals,
  scanMarginTextGroupMarks,
  type ScannedMarginTextMarks,
} from './projectMethodReviewResolve';
import { formatMethodResultCardMarks, PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';
import { BUTTON, marginMarkPreviewStyle, PRIMARY } from './projectMethodsStyles';
import { downscaleRgba, RgbaView, type RgbaPixels } from './RgbaView';

const CARD = 'grid min-w-0 grid-cols-1 content-start gap-2 rounded border border-border bg-panel-raised p-3';
const FRAME = 'flex h-28 items-center justify-center overflow-hidden rounded border border-border bg-input';
const DRAFT_PREVIEW_EDGE = 360;

const defaultReadSource: ProjectMethodSourceReader = (project, id) =>
  readProjectMethodSource(project, id, { ensureReadPermission: queryOnlyReadPermission });

function OriginalThumbnail({ photo, title }: {
  readonly photo: LibraryDocumentRef | undefined;
  readonly title: string;
}) {
  const value = photo?.thumbnail;
  // Reuse the grid's already-cached thumbnail synchronously instead of gating behind
  // viewport IntersectionObserver inside a scrollable dialog, so cards never sit on "Preparing…".
  const cached = photo ? readCachedProjectThumbnail(photo) : null;
  const { source: stored, pending } = useLibraryThumbnail(cached ? null : value);
  const source = cached ?? stored;
  const waiting = !source && Boolean(value) && pending;
  return (
    <span className={FRAME}>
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
  readonly openCapabilitySandbox?: CapabilitySandboxFactory;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onOpenInAsk?: (documentRefId: string) => void;
  readonly onTryGroupAgain?: (photoIds: readonly string[]) => void;
  readonly onSelectInProject?: (photoIds: readonly string[]) => void;
  readonly scanMarginMarks?: (ordinals: readonly number[], signal: AbortSignal) => Promise<ScannedMarginTextMarks>;
  readonly onLeaveOutMarginText?: (ordinals: readonly number[], marks: readonly GeneralImageMethodApprovedMarginMark[]) => void;
  readonly onFindLargerOriginals?: (rows: readonly ProjectMethodResultRow[]) => void;
  readonly onKeepOwnSize?: (ordinals: readonly number[]) => void;
  readonly onTeachStep?: (group: ProjectMethodNeedCheckGroup) => void;
}

function isRowKeepSizeEligible(
  row: ProjectMethodResultRow,
  lookDefinition: GeneralImageMethodDefinition | null | undefined,
  parameters: Readonly<Record<string, number | boolean | string>> | undefined,
  photoSizes: ReadonlyMap<string, { readonly width: number; readonly height: number }>,
): boolean {
  if (typeof row.failure?.keepSizeEligible === 'boolean') return row.failure.keepSizeEligible;
  if (!lookDefinition || lookDefinition.schema !== 'general-image-method-v6') return false;
  const source = row.failure?.sourceSize ?? photoSizes.get(row.documentRefId);
  if (!source || source.width < 1 || source.height < 1) return false;
  const target = lookDefinition.artifact.targetProfile;
  const frame = lookDefinition.artifact.helpers.find(h => h.op === 'frame-subject');
  let margin = 0;
  if (frame) {
    if (typeof frame.margin === 'number') {
      margin = frame.margin;
    } else {
      const paramName = frame.margin.parameter;
      const param = parameters?.[paramName]
        ?? lookDefinition.parameters.find(p => p.name === paramName)?.default;
      if (typeof param === 'number' && Number.isFinite(param)) margin = param;
    }
  }
  const bandW = Math.max(1, target.width * (1 - 2 * margin));
  const bandH = Math.max(1, target.height * (1 - 2 * margin));
  const minFill = lookDefinition.artifact.keepSizeMinFill ?? KEEP_SIZE_MIN_FILL;
  return Math.max(source.width / bandW, source.height / bandH) >= minFill;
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
  openCapabilitySandbox,
  onOpenInEditor,
  onOpenInAsk,
  onTryGroupAgain,
  onSelectInProject,
  scanMarginMarks,
  onLeaveOutMarginText,
  onFindLargerOriginals,
  onKeepOwnSize,
  onTeachStep,
}: ProjectMethodNeedCheckGroupsProps) {
  const [drafts, setDrafts] = useState<ReadonlyMap<number, RgbaPixels | null>>(() => new Map());
  const [marginScan, setMarginScan] = useState<{
    readonly key: string;
    readonly result: ScannedMarginTextMarks | null;
    readonly loading: boolean;
  }>({ key: '', result: null, loading: false });
  const [tickedMarginMarks, setTickedMarginMarks] = useState<ReadonlySet<string>>(() => new Set());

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

  const hasLeaveOutMarginText = Boolean(onLeaveOutMarginText);
  const marginTextGroupOrdinalsRaw = useMemo(() => {
    const group = groups.find(entry => entry.kind === 'margin-text');
    if (!group || !terminal || !hasLeaveOutMarginText) return [];
    return group.rows.filter(row => eligiblePhotoIds.has(row.documentRefId)).map(row => row.ordinal);
  }, [eligiblePhotoIds, groups, hasLeaveOutMarginText, terminal]);
  const marginScanKey = marginTextGroupOrdinalsRaw.length > 0 ? `${jobId}:${marginTextGroupOrdinalsRaw.join(',')}` : '';
  const marginTextGroupOrdinals = useMemo(
    () => (marginScanKey ? marginScanKey.slice(jobId.length + 1).split(',').map(Number) : []),
    [jobId, marginScanKey],
  );

  useEffect(() => {
    if (!marginScanKey) {
      setMarginScan({ key: '', result: null, loading: false });
      setTickedMarginMarks(new Set());
      return;
    }
    const controller = new AbortController();
    setMarginScan({ key: marginScanKey, result: null, loading: true });
    setTickedMarginMarks(new Set());
    const runScan = scanMarginMarks
      ? scanMarginMarks(marginTextGroupOrdinals, controller.signal)
      : scanMarginTextGroupMarks({
          jobId,
          ordinals: marginTextGroupOrdinals,
          project,
          database: automationJobsDatabase,
          readSource: readDraftSource,
          signal: controller.signal,
        });
    void runScan
      .then(result => {
        if (!controller.signal.aborted) {
          setMarginScan({ key: marginScanKey, result, loading: false });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setMarginScan({ key: marginScanKey, result: { overflow: false, marks: [], markIdsByOrdinal: new Map() }, loading: false });
        }
      });
    return () => controller.abort();
  }, [jobId, marginScanKey, marginTextGroupOrdinals, project, readDraftSource, scanMarginMarks]);

  const capabilitySessionsRef = useRef<{
    readonly key: string;
    readonly promise: Promise<{ readonly sessions: Map<string, LocalMethodCapabilitySessionHandle>; close(): Promise<void> } | null>;
  } | null>(null);
  const boundCapabilities = useMemo(
    () => (lookDefinition?.schema === 'general-image-method-v6' ? (lookDefinition.artifact.capabilities ?? []) : []),
    [lookDefinition],
  );
  const capabilitySessionKey = boundCapabilities.length > 0 ? `${jobId}:${project.id}:${project.updatedAt}` : '';
  useEffect(() => () => {
    const current = capabilitySessionsRef.current;
    capabilitySessionsRef.current = null;
    if (current) void current.promise.then(opened => opened?.close()).catch(() => undefined);
  }, [capabilitySessionKey, lookDefinition, openCapabilitySandbox, readDraftSource]);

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
          let capabilityRunOptions: { readonly capabilitySessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle> } | undefined;
          if (boundCapabilities.length > 0 && capabilitySessionKey) {
            let entry = capabilitySessionsRef.current;
            if (!entry || entry.key !== capabilitySessionKey) {
              const previous = entry;
              const promise = (async () => {
                const openSandbox = await resolveBrowserCapabilitySandboxFactory(openCapabilitySandbox);
                if (!openSandbox) return null;
                let setRasters: Awaited<ReturnType<typeof buildCapabilitySetRasters>> = null;
                if (boundCapabilities.some(binding => binding.inputKind === 'photo-and-set-summary')) {
                  setRasters = await buildCapabilitySetRasters(
                    projectMethodPhotos(project),
                    doc => readDraftSource(project, doc.id),
                  );
                }
                return openMethodCapabilitySessions(boundCapabilities, { openSandbox, setRasters });
              })();
              entry = { key: capabilitySessionKey, promise };
              capabilitySessionsRef.current = entry;
              if (previous) void previous.promise.then(opened => opened?.close()).catch(() => undefined);
            }
            const opened = await entry.promise;
            if (!active) return;
            if (opened && opened.sessions.size > 0) {
              capabilityRunOptions = { capabilitySessions: opened.sessions };
            }
          }
          const rendered = await runLocalMethod(lookDefinition, source, parameters ?? {}, undefined, capabilityRunOptions);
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
  }, [boundCapabilities, capabilitySessionKey, drafts, jobId, lookDefinition, openCapabilitySandbox, parameters, project, readCandidate, readDraftSource, rows, terminal]);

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
            <OriginalThumbnail photo={ref} title={title} />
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
        const v6Artifact = lookDefinition?.schema === 'general-image-method-v6' ? lookDefinition.artifact : null;
        const isMarginTextGroup = group.kind === 'margin-text' && terminal && Boolean(onLeaveOutMarginText) && marginTextGroupOrdinals.length > 0;
        const currentMarginScan = isMarginTextGroup && marginScan.key === marginScanKey ? marginScan : null;
        const scannedMarginMarks = currentMarginScan?.result ?? null;
        const eligibleMarginOrdinals = scannedMarginMarks
          ? eligibleMarginTextOrdinals(scannedMarginMarks, tickedMarginMarks)
          : [];
        const selectableMarginMarkIds = scannedMarginMarks
          ? scannedMarginMarks.marks.filter(option => !option.ambiguous).map(option => option.id)
          : [];
        const selectedMarginMarks = scannedMarginMarks
          ? scannedMarginMarks.marks.filter(option => !option.ambiguous && tickedMarginMarks.has(option.id)).map(option => option.mark)
          : [];
        const canFindLargerOriginals = terminal && Boolean(onFindLargerOriginals)
          && group.kind === 'would-enlarge' && group.rows.length > 0;
        const keepSizeEligibleOrdinals = group.kind === 'would-enlarge' && v6Artifact?.whenTooSmall !== 'keep-size'
          ? group.rows
            .filter(row => eligiblePhotoIds.has(row.documentRefId) && isRowKeepSizeEligible(row, lookDefinition, parameters, photoSizes))
            .map(row => row.ordinal)
          : [];
        const canKeepOwnSize = terminal && Boolean(onKeepOwnSize) && keepSizeEligibleOrdinals.length > 0;
        const canTrySettings = terminal && Boolean(onTryGroupAgain) && group.canRetryWithSettings && groupPhotoIds.length >= 3;
        const showTooFewNote = terminal && Boolean(onTryGroupAgain) && group.canRetryWithSettings
          && groupPhotoIds.length > 0 && groupPhotoIds.length < 3;
        const canSelectInProject = terminal && Boolean(onSelectInProject) && groupPhotoIds.length > 0 && group.kind !== 'peer-busy';
        const canTeachStep = __AGENTIC_PROVIDERS__ && terminal && Boolean(onTeachStep) && groupPhotoIds.length > 0 && group.kind !== 'peer-busy';
        const teachStepHasEnoughPhotos = eligiblePhotoIds.size >= 6;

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
              {isMarginTextGroup ? (
                <div className="grid gap-2 rounded border border-border bg-panel-raised p-2.5" data-project-method-margin-marks-review="true">
                  {currentMarginScan?.loading || !scannedMarginMarks ? (
                    <p className="text-[12px] text-secondary" role="status">{COPY.scanningMarginMarks}</p>
                  ) : scannedMarginMarks.overflow ? (
                    <p className="text-[12px] text-secondary" data-project-method-margin-marks-overflow="true" role="status">
                      {COPY.tooManyMarginMarks}
                    </p>
                  ) : scannedMarginMarks.marks.length === 0 ? (
                    <p className="text-[12px] text-secondary" role="status">{COPY.noReviewableMarginMarks}</p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-[12px] font-medium text-primary">{COPY.marginMarksHeading}</h4>
                        {selectableMarginMarkIds.length >= 4 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              className={BUTTON}
                              disabled={busy || selectableMarginMarkIds.every(id => tickedMarginMarks.has(id))}
                              onClick={() => setTickedMarginMarks(new Set(selectableMarginMarkIds))}
                              type="button"
                            >
                              {COPY.tickAllMarginMarks}
                            </button>
                            <button
                              className={BUTTON}
                              disabled={busy || tickedMarginMarks.size === 0}
                              onClick={() => setTickedMarginMarks(new Set())}
                              type="button"
                            >
                              {COPY.clearMarginMarks}
                            </button>
                          </div>
                        ) : null}
                      </div>
                      <ul className="flex flex-wrap gap-2" data-project-method-margin-marks-list="true">
                        {scannedMarginMarks.marks.map((option, index) => {
                          if (option.ambiguous) {
                            return (
                              <li
                                className="flex items-center gap-2 rounded border border-border bg-panel px-2 py-1.5"
                                data-project-method-margin-mark={option.id}
                                data-project-method-margin-mark-ambiguous="true"
                                key={option.id}
                              >
                                <span className="flex h-16 max-w-52 min-w-16 items-center justify-center overflow-hidden rounded border border-border bg-[#f4f4f4] p-1">
                                  <img
                                    alt={COPY.marginMarkCropAlt(index, option.photoCount)}
                                    className="max-h-full max-w-full object-contain"
                                    src={`data:image/png;base64,${option.mark.pngBase64}`}
                                    style={marginMarkPreviewStyle(option.mark.width, option.mark.height, 200, 56)}
                                  />
                                </span>
                                <span className="grid gap-0.5 text-[11px] text-secondary">
                                  <span className="font-medium text-primary">{COPY.cantSeparateMarginMark}</span>
                                  <span className="whitespace-nowrap">{COPY.marginMarkOnPhotos(option.photoCount)}</span>
                                </span>
                              </li>
                            );
                          }
                          const checked = tickedMarginMarks.has(option.id);
                          return (
                            <li
                              className="flex items-center gap-2 rounded border border-border bg-panel px-2 py-1.5"
                              data-project-method-margin-mark={option.id}
                              key={option.id}
                            >
                              <label className="flex cursor-pointer items-center gap-2 text-[12px] text-primary">
                                <input
                                  aria-label={COPY.marginMarkCheckboxLabel(index, option.photoCount)}
                                  checked={checked}
                                  disabled={busy}
                                  onChange={event => {
                                    const isChecked = event.currentTarget.checked;
                                    setTickedMarginMarks(current => {
                                      const next = new Set(current);
                                      if (isChecked) next.add(option.id);
                                      else next.delete(option.id);
                                      return next;
                                    });
                                  }}
                                  type="checkbox"
                                />
                                <span className="flex h-16 max-w-52 min-w-16 items-center justify-center overflow-hidden rounded border border-border bg-[#f4f4f4] p-1">
                                  <img
                                    alt={COPY.marginMarkCropAlt(index, option.photoCount)}
                                    className="max-h-full max-w-full object-contain"
                                    src={`data:image/png;base64,${option.mark.pngBase64}`}
                                    style={marginMarkPreviewStyle(option.mark.width, option.mark.height, 200, 56)}
                                  />
                                </span>
                                <span className="whitespace-nowrap text-[11px] text-secondary">
                                  {COPY.marginMarkOnPhotos(option.photoCount)}
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          className={PRIMARY}
                          data-project-method-group-action="leave-out-margin-text"
                          disabled={busy || eligibleMarginOrdinals.length === 0}
                          onClick={() => onLeaveOutMarginText?.(eligibleMarginOrdinals, selectedMarginMarks)}
                          type="button"
                        >
                          {COPY.leaveOutTickedMarks(eligibleMarginOrdinals.length)}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}
              {canFindLargerOriginals || canKeepOwnSize || canTrySettings || canSelectInProject || canTeachStep || showTooFewNote ? (
                <div className="flex flex-wrap items-center gap-2">
                  {canFindLargerOriginals ? (
                    <button
                      className={PRIMARY}
                      data-project-method-group-action="find-larger-originals"
                      disabled={busy}
                      onClick={() => onFindLargerOriginals?.(group.rows)}
                      type="button"
                    >
                      {COPY.findLargerOriginals}
                    </button>
                  ) : null}
                  {canKeepOwnSize ? (
                    <button
                      className={BUTTON}
                      data-project-method-group-action="keep-own-size"
                      disabled={busy}
                      onClick={() => onKeepOwnSize?.(keepSizeEligibleOrdinals)}
                      type="button"
                    >
                      {COPY.keepOwnSize(keepSizeEligibleOrdinals.length)}
                    </button>
                  ) : null}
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
                  {canTeachStep ? (
                    <button
                      aria-disabled={!teachStepHasEnoughPhotos || undefined}
                      className={`${BUTTON}${!teachStepHasEnoughPhotos ? ' cursor-not-allowed opacity-50' : ''}`}
                      data-project-method-group-action="teach-step"
                      disabled={busy}
                      onClick={() => {
                        if (!busy && teachStepHasEnoughPhotos) onTeachStep?.(group);
                      }}
                      title={teachStepHasEnoughPhotos ? undefined : TEACH_COPY.teachStepNeedsPhotosHint}
                      type="button"
                    >
                      {TEACH_COPY.teachStepAction}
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
