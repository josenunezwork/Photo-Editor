import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { saveTextFile } from '@/lib/export/exportFormats';
import {
  candidateToProductMetadata,
  clearProjectProductDetails,
  matchPhotosToProductList,
  parseProductListCsv,
  saveProjectProductListMatches,
  type MatchedPhotoItem,
  type ProductListAssignment,
  type ProductListCandidate,
  type ProductListMatchReport,
  type ProductListSaveReceipt,
} from '@/lib/library/organization-lazy/productListMatch';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMutationResult } from '@/lib/library/libraryDb';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite } from '@/state/projectUndoStack';
import { Copy, Download, Upload } from 'lucide-react';
import { FileSpreadsheet } from '@/ui/icons/moreIcons';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { Select } from '@/ui/primitives/Select';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogDetails,
} from '@/ui/primitives/dialogParts';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import type { ProjectDocumentOutcome, ProjectDocumentTarget } from '@/ui/projects/projectDocumentBatch';
import { ProjectUndoButton } from '@/ui/projects/ProjectUndoButton';

import {
  formatCandidateOptionLabel,
  productListParseErrorMessage,
  PROJECT_PRODUCT_LIST_COPY as COPY,
} from './projectProductListCopy';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';

const VISIBLE_GROUP_CAP = 60;
const ABSENT_LIST_CAP = 50;

const EXCEPTION_COPY = {
  selectUnmatched: 'Select Unmatched',
  copyAbsent: 'Copy SKUs',
  downloadAbsentCsv: 'Download CSV',
  copiedAbsent: (count: number) => `Copied ${countNoun(count, 'missing SKU')}.`,
  copyAbsentFailed: 'Couldn’t copy to the clipboard. Use Download CSV instead.',
  savedAbsentCsv: (fileName: string) => `Saved ${fileName}.`,
} as const;

function escapeProductListCsvCell(value: string): string {
  // Neutralize spreadsheet formula prefixes while preserving RFC 4180 quoting.
  if (/^[\s]*[=+@\t\r-]/u.test(value)) {
    return `"'${value.replaceAll('"', '""')}"`;
  }
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function formatAbsentProductsText(candidates: readonly ProductListCandidate[]): string {
  return candidates
    .map((candidate) => candidate.sku ?? candidate.handle ?? candidate.title ?? '')
    .filter(Boolean)
    .join('\n');
}

export function formatAbsentProductsCsv(candidates: readonly ProductListCandidate[]): string {
  const header = 'sku,handle,title';
  const rows = candidates.map((candidate) => [
    escapeProductListCsvCell(candidate.sku ?? ''),
    escapeProductListCsvCell(candidate.handle ?? ''),
    escapeProductListCsvCell(candidate.title ?? ''),
  ].join(','));
  return `${[header, ...rows].join('\n')}\n`;
}

export function absentProductsCsvFileName(projectName: string): string {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'project';
  return `${slug}-missing-skus.csv`;
}

/** Filled surface secondary button matching the dialog language (no border-control bg-input well). */
const SURFACE_ACTION_CLASS =
  'btn btn-quiet focus-ring mo-press inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

const GROUP_TOGGLE_BUTTON_CLASS =
  'btn btn-ghost focus-ring mo-press rounded px-2 py-0.5 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';

type AmbiguousChoice =
  | { readonly kind: 'pick'; readonly key: string }
  | { readonly kind: 'skip' };

/** Radix Select treats empty-string values as unset and forbids empty-value items. */
function pickSentinelValue(usedKeys: readonly string[], base: string): string {
  let value = base;
  while (usedKeys.includes(value)) value += '_';
  return value;
}

export interface ProjectProductListDialogProps {
  readonly open: boolean;
  readonly project: LibraryProject;
  readonly busy: boolean;
  readonly reserveWork: () => { current: () => boolean; finish: () => void } | null;
  readonly onSaved: (receipt: ProductListSaveReceipt) => void;
  readonly onSelectUnmatched?: (photoIds: readonly string[]) => void;
  readonly onClose: () => void;
}

type ParsePhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'reading'; readonly percent: number }
  | { readonly kind: 'matching' };

/** Shows a landed product-details write and adds it to the undo order, also when the page was left meanwhile. */
function publishProductDetails(result: ProjectMutationResult): void {
  if (result.status === 'missing') return;
  try { useLibraryStore.getState().applySyncProjectPostimage(result.project); }
  catch { /* Hydrated cache catches up on next store read. */ }
}

export function ProjectProductListDialog({
  open,
  project,
  busy,
  reserveWork,
  onSaved,
  onSelectUnmatched,
  onClose,
}: ProjectProductListDialogProps) {
  const headingPrefix = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseButtonRef = useRef<HTMLButtonElement>(null);
  const parseControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(false);

  const [phase, setPhase] = useState<ParsePhase>({ kind: 'idle' });
  const [fileName, setFileName] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [report, setReport] = useState<ProductListMatchReport | null>(null);
  const [checkedPhotoIds, setCheckedPhotoIds] = useState<ReadonlySet<string>>(() => new Set());
  const [ambiguousChoices, setAmbiguousChoices] = useState<ReadonlyMap<string, AmbiguousChoice>>(() => new Map());
  const [showAllMatched, setShowAllMatched] = useState(false);
  const [showAllContained, setShowAllContained] = useState(false);
  const [showAllAmbiguous, setShowAllAmbiguous] = useState(false);
  const [showAllUnmatched, setShowAllUnmatched] = useState(false);
  const [showAllAbsent, setShowAllAbsent] = useState(false);
  const [absentStatus, setAbsentStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      parseControllerRef.current?.abort();
      parseControllerRef.current = null;
    };
  }, []);

  const stopParse = () => {
    parseControllerRef.current?.abort();
    parseControllerRef.current = null;
    setPhase({ kind: 'idle' });
  };

  const handleFile = async (file: File) => {
    parseControllerRef.current?.abort();
    const controller = new AbortController();
    parseControllerRef.current = controller;

    setErrorMessage(null);
    setNoticeMessage(null);
    setReport(null);
    setCheckedPhotoIds(new Set());
    setAmbiguousChoices(new Map());
    setShowAllMatched(false);
    setShowAllContained(false);
    setShowAllAmbiguous(false);
    setShowAllUnmatched(false);
    setShowAllAbsent(false);
    setAbsentStatus(null);
    setFileName(file.name);
    setPhase({ kind: 'reading', percent: 0 });

    try {
      const parsed = await parseProductListCsv(file, {
        signal: controller.signal,
        onProgress: (doneBytes, totalBytes) => {
          if (!mountedRef.current || parseControllerRef.current !== controller) return;
          const pct = totalBytes > 0 ? Math.min(100, Math.round((doneBytes / totalBytes) * 100)) : 100;
          setPhase({ kind: 'reading', percent: pct });
        },
      });
      if (!mountedRef.current || parseControllerRef.current !== controller) return;
      if (!parsed.ok) {
        setPhase({ kind: 'idle' });
        if (parsed.reason !== 'aborted') {
          setErrorMessage(productListParseErrorMessage(parsed.reason));
        }
        return;
      }

      setPhase({ kind: 'matching' });
      const matchedReport = await matchPhotosToProductList(project.documents, parsed.candidates, {
        signal: controller.signal,
        rowsCapped: parsed.rowsCapped,
      });
      if (!mountedRef.current || parseControllerRef.current !== controller) return;
      setPhase({ kind: 'idle' });
      if (!matchedReport) return;
      setCheckedPhotoIds(
        new Set(
          matchedReport.matched
            .filter((item) => item.matchedBy === 'image' || item.matchedBy === 'stem')
            .map((item) => item.photo.id),
        ),
      );
      setReport(matchedReport);
    } catch {
      if (mountedRef.current && parseControllerRef.current === controller) {
        setPhase({ kind: 'idle' });
        setErrorMessage(productListParseErrorMessage('not-product-list'));
      }
    } finally {
      if (parseControllerRef.current === controller) {
        parseControllerRef.current = null;
      }
    }
  };

  const exactMatched = useMemo<readonly MatchedPhotoItem[]>(
    () => (report ? report.matched.filter((item) => item.matchedBy === 'image' || item.matchedBy === 'stem') : []),
    [report],
  );
  const containedMatched = useMemo<readonly MatchedPhotoItem[]>(
    () => (report ? report.matched.filter((item) => item.matchedBy === 'sku-in-name') : []),
    [report],
  );

  const confirmedAssignments = useMemo<readonly ProductListAssignment[]>(() => {
    if (!report) return [];
    const list: ProductListAssignment[] = [];
    for (const item of report.matched) {
      if (!checkedPhotoIds.has(item.photo.id)) continue;
      const product = candidateToProductMetadata(item.candidate, item.imagePosition);
      if (product) list.push({ photoId: item.photo.id, product });
    }
    for (const item of report.ambiguous) {
      const choice = ambiguousChoices.get(item.photo.id);
      if (!choice || choice.kind !== 'pick') continue;
      const option = item.candidates.find((entry) => entry.candidate.key === choice.key);
      if (!option) continue;
      const product = candidateToProductMetadata(option.candidate, option.imagePosition);
      if (product) list.push({ photoId: item.photo.id, product });
    }
    return list;
  }, [ambiguousChoices, checkedPhotoIds, report]);

  const handleConfirm = async () => {
    if (saving || busy || confirmedAssignments.length === 0) return;
    const reservation = reserveWork();
    if (!reservation) return;
    setSaving(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      const { result: { result, receipt } } = await recordedWrite(
        project.id,
        step => saveProjectProductListMatches(project.id, project.createdAt, confirmedAssignments, step),
        (saved) => saved.receipt,
      );
      publishProductDetails(result);
      if (!mountedRef.current || !reservation.current()) return;
      if (result.status === 'changed' && receipt) {
        onSaved(receipt);
        onClose();
      } else if (result.status === 'no-op') {
        setErrorMessage(result.project.createdAt !== project.createdAt ? COPY.saveConflict : null);
        setNoticeMessage(result.project.createdAt !== project.createdAt ? null : COPY.alreadySaved);
      } else {
        setErrorMessage(COPY.saveConflict);
      }
    } catch {
      if (mountedRef.current && reservation.current()) {
        setErrorMessage(COPY.saveFailed);
      }
    } finally {
      reservation.finish();
      if (mountedRef.current) setSaving(false);
    }
  };

  const working = phase.kind !== 'idle' || saving;
  const shownMatched = showAllMatched
    ? exactMatched
    : exactMatched.slice(0, VISIBLE_GROUP_CAP);
  const shownContained = showAllContained
    ? containedMatched
    : containedMatched.slice(0, VISIBLE_GROUP_CAP);
  const shownAmbiguous = report
    ? showAllAmbiguous
      ? report.ambiguous
      : report.ambiguous.slice(0, VISIBLE_GROUP_CAP)
    : [];
  const shownUnmatched = report
    ? showAllUnmatched
      ? report.unmatched
      : report.unmatched.slice(0, VISIBLE_GROUP_CAP)
    : [];
  const shownAbsent = report
    ? showAllAbsent
      ? report.absentProducts
      : report.absentProducts.slice(0, ABSENT_LIST_CAP)
    : [];

  const handleCopyAbsent = async () => {
    if (!report || report.absentProducts.length === 0 || saving) return;
    try {
      await navigator.clipboard.writeText(formatAbsentProductsText(report.absentProducts));
      if (mountedRef.current) setAbsentStatus(EXCEPTION_COPY.copiedAbsent(report.absentProducts.length));
    } catch {
      if (mountedRef.current) setAbsentStatus(EXCEPTION_COPY.copyAbsentFailed);
    }
  };

  const handleDownloadAbsentCsv = () => {
    if (!report || report.absentProducts.length === 0 || saving) return;
    const csvFileName = absentProductsCsvFileName(project.name);
    saveTextFile(csvFileName, formatAbsentProductsCsv(report.absentProducts), 'text/csv;charset=utf-8');
    setAbsentStatus(EXCEPTION_COPY.savedAbsentCsv(csvFileName));
  };

  const togglePhotoChecked = (photoId: string, checked: boolean) => {
    setCheckedPhotoIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(photoId);
      else next.delete(photoId);
      return next;
    });
  };

  const setGroupChecked = (items: readonly MatchedPhotoItem[], checked: boolean) => {
    setCheckedPhotoIds((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        if (checked) next.add(item.photo.id);
        else next.delete(item.photo.id);
      }
      return next;
    });
  };

  const renderMatchedCard = (item: MatchedPhotoItem) => {
    const code = item.candidate.sku ?? item.candidate.handle ?? '';
    const checked = checkedPhotoIds.has(item.photo.id);
    return (
      <article
        className={
          'min-w-0 rounded-floating transition-colors duration-150 ease-pro '
          + (checked
            ? 'bg-accent-surface-strong'
            : 'bg-control-fill hover:bg-control-fill-hover')
        }
        data-product-list-matched={item.photo.id}
        key={item.photo.id}
      >
        <Checkbox
          aria-label={COPY.includeMatchLabel(item.photo.title, code)}
          checked={checked}
          className="!flex w-full min-w-0"
          data-product-list-check={item.photo.id}
          disabled={saving}
          label={
            <span className="flex min-w-0 items-center gap-2.5">
              <LibraryThumbnailImage
                className="h-full w-full object-contain"
                fallback={<span className="text-[11px] text-secondary">{COPY.noPreview}</span>}
                value={item.photo.thumbnail}
                wrapperClassName="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-elevated"
              />
              <span className="block min-w-0 flex-1 leading-normal">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[12px] font-semibold text-primary" title={code}>
                    {code}
                  </span>
                  {item.imagePosition !== undefined && item.imagePosition > 1 ? (
                    <span className="numeric shrink-0 rounded-full bg-elevated px-2 py-0.5 text-[11px] font-medium text-secondary">
                      {COPY.imageOrderBadge(item.imagePosition)}
                    </span>
                  ) : null}
                </span>
                {item.candidate.title ? (
                  <span className="block truncate text-[11px] text-secondary" title={item.candidate.title}>
                    {item.candidate.title}
                  </span>
                ) : null}
                <span className="block truncate text-[11px] text-muted" title={item.photo.title}>
                  {item.photo.title}
                </span>
              </span>
            </span>
          }
          onChange={(event) => togglePhotoChecked(item.photo.id, event.currentTarget.checked)}
          rowClassName="!flex w-full min-w-0 items-center gap-2.5 p-2.5 [&>span]:flex-1"
        />
      </article>
    );
  };

  return (
    <Dialog
      description={COPY.description}
      descriptionClassName="text-[12px] leading-5 text-secondary"
      dismissable={!saving}
      icon={FileSpreadsheet}
      footer={
        <>
          <p
            className="mr-auto min-w-0 text-[11px] leading-4 text-muted"
            data-product-list-local-note="true"
          >
            {COPY.localStorageNote}
          </p>
          <button
            aria-disabled={saving || undefined}
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={() => {
              if (saving) return;
              stopParse();
              onClose();
            }}
            type="button"
          >
            {COPY.cancel}
          </button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            data-product-list-confirm="true"
            disabled={working || busy || !report || confirmedAssignments.length === 0}
            onClick={() => void handleConfirm()}
            type="button"
          >
            <SteadyLabel busy={saving} rest={COPY.confirmSave(confirmedAssignments.length)} working={COPY.saving} />
          </button>
        </>
      }
      initialFocusRef={chooseButtonRef}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) {
          stopParse();
          onClose();
        }
      }}
      open={open}
      showCloseButton={!saving}
      surfaceWidthClass="w-[min(880px,calc(100vw-2rem))]"
      title={COPY.title}
      tone="tool"
    >
      <div className="mt-3 space-y-4 text-[12px] text-primary">
        <input
          accept=".csv,.tsv,text/csv,text/tab-separated-values"
          className="hidden"
          data-product-list-file-input="true"
          onChange={(event) => {
            const picked = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (picked) void handleFile(picked);
          }}
          ref={fileInputRef}
          type="file"
        />

        {!report && phase.kind === 'idle' ? (
          <div
            className={
              'flex flex-col items-center justify-center gap-2 rounded-floating border border-dashed px-4 py-8 text-center transition-colors duration-150 ease-pro '
              + (dragOver ? 'border-accent bg-accent-surface' : 'border-hairline bg-control-fill')
            }
            onDragLeave={(event) => {
              if (event.currentTarget === event.target) setDragOver(false);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (!dragOver) setDragOver(true);
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setDragOver(false);
              const dropped = event.dataTransfer.files?.[0];
              if (dropped) void handleFile(dropped);
            }}
          >
            <span aria-hidden="true" className="mb-1 flex h-16 w-16 items-center justify-center rounded-full bg-accent-surface text-accent">
              <Upload className="h-7 w-7" strokeWidth={2} />
            </span>
            <button
              className={SURFACE_ACTION_CLASS}
              aria-disabled={saving || undefined}
              data-product-list-choose="true"
              onClick={() => { if (!saving) fileInputRef.current?.click(); }}
              ref={chooseButtonRef}
              type="button"
            >
              {COPY.chooseFile}
            </button>
            <p className="text-[12px] text-secondary">{COPY.dropHint}</p>
          </div>
        ) : null}

        {phase.kind !== 'idle' ? (
          <div className="flex items-center justify-between gap-3 rounded-floating bg-control-fill px-3.5 py-2.5">
            <ProgressStatus className="numeric text-[12px] text-secondary" phase={phase.kind} text={phase.kind === 'reading' ? COPY.reading(phase.percent) : COPY.matching}
              done={phase.kind === 'reading' ? phase.percent : undefined} total={100} />
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={stopParse} type="button">
              {COPY.stop}
            </button>
          </div>
        ) : null}

        {errorMessage ? (
          <p
            className="rounded-floating bg-danger-surface px-3.5 py-2.5 text-[12px] text-primary shadow-[inset_0_0_0_1px_var(--danger)]"
            data-product-list-error="true"
            role="alert"
          >
            {errorMessage}
          </p>
        ) : null}

        {noticeMessage ? (
          <p
            className="rounded-floating bg-control-fill px-3.5 py-2.5 text-[12px] text-secondary"
            data-product-list-notice="true"
            role="status"
          >
            {noticeMessage}
          </p>
        ) : null}

        {report ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-floating bg-control-fill px-3.5 py-2.5">
              <span className="min-w-0 flex-1 break-words text-[12px] font-medium tabular-nums text-primary" data-product-list-summary="true">
                {COPY.fileSummary(fileName, report.totalProducts, report.rowsCapped)}
              </span>
              <button
                className={SURFACE_ACTION_CLASS}
                aria-disabled={saving || undefined}
                data-product-list-choose="true"
                onClick={() => { if (!saving) fileInputRef.current?.click(); }}
                ref={chooseButtonRef}
                type="button"
              >
                {COPY.chooseAnotherFile}
              </button>
            </div>

            {exactMatched.length > 0 ? (
              <section aria-labelledby={`${headingPrefix}-matched`} data-product-list-group="matched">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={`${DIALOG_SECTION_LABEL_CLASS} tabular-nums`} id={`${headingPrefix}-matched`}>
                    {COPY.matchedHeading(exactMatched.length)}
                  </h3>
                  <button
                    aria-disabled={saving || undefined}
                    className={GROUP_TOGGLE_BUTTON_CLASS}
                    data-product-list-toggle-group="matched"
                    onClick={() => {
                      if (saving) return;
                      const allChecked = exactMatched.every((item) => checkedPhotoIds.has(item.photo.id));
                      setGroupChecked(exactMatched, !allChecked);
                    }}
                    type="button"
                  >
                    {exactMatched.every((item) => checkedPhotoIds.has(item.photo.id))
                      ? COPY.clearAllMatches
                      : COPY.selectAllMatches}
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {shownMatched.map(renderMatchedCard)}
                </div>
                {exactMatched.length > shownMatched.length ? (
                  <button
                    className="focus-ring mt-2 rounded text-[11px] text-secondary underline hover:text-primary"
                    onClick={() => setShowAllMatched(true)}
                    type="button"
                  >
                    {COPY.showMore(shownMatched.length, exactMatched.length)}
                  </button>
                ) : null}
              </section>
            ) : null}

            {containedMatched.length > 0 ? (
              <section aria-labelledby={`${headingPrefix}-contained`} data-product-list-group="sku-in-name">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={`${DIALOG_SECTION_LABEL_CLASS} tabular-nums`} id={`${headingPrefix}-contained`}>
                    {COPY.containedSkuHeading(containedMatched.length)}
                  </h3>
                  <button
                    aria-disabled={saving || undefined}
                    className={GROUP_TOGGLE_BUTTON_CLASS}
                    data-product-list-toggle-group="sku-in-name"
                    onClick={() => {
                      if (saving) return;
                      const allChecked = containedMatched.every((item) => checkedPhotoIds.has(item.photo.id));
                      setGroupChecked(containedMatched, !allChecked);
                    }}
                    type="button"
                  >
                    {containedMatched.every((item) => checkedPhotoIds.has(item.photo.id))
                      ? COPY.clearAllMatches
                      : COPY.selectAllMatches}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-muted">{COPY.containedSkuHint}</p>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {shownContained.map(renderMatchedCard)}
                </div>
                {containedMatched.length > shownContained.length ? (
                  <button
                    className="focus-ring mt-2 rounded text-[11px] text-secondary underline hover:text-primary"
                    onClick={() => setShowAllContained(true)}
                    type="button"
                  >
                    {COPY.showMore(shownContained.length, containedMatched.length)}
                  </button>
                ) : null}
              </section>
            ) : null}

            {report.ambiguous.length > 0 ? (
              <section aria-labelledby={`${headingPrefix}-ambiguous`} data-product-list-group="ambiguous">
                <h3 className={`${DIALOG_SECTION_LABEL_CLASS} tabular-nums`} id={`${headingPrefix}-ambiguous`}>
                  {COPY.ambiguousHeading(report.ambiguous.length)}
                </h3>
                <p className="mt-1 text-[11px] text-muted">{COPY.ambiguousHint}</p>
                <div className="mt-2 space-y-2">
                  {shownAmbiguous.map((item) => {
                    const candidateKeys = item.candidates.map((option) => option.candidate.key);
                    const skipValue = pickSentinelValue(candidateKeys, '__skip__');
                    const placeholderValue = pickSentinelValue([...candidateKeys, skipValue], '__choose__');
                    const choice = ambiguousChoices.get(item.photo.id);
                    const currentChoice =
                      choice?.kind === 'skip'
                        ? skipValue
                        : choice?.kind === 'pick'
                          ? choice.key
                          : placeholderValue;
                    const isUnresolved = choice === undefined;
                    const cardToneClass =
                      choice?.kind === 'pick'
                        ? 'bg-accent-surface-strong'
                        : choice?.kind === 'skip'
                          ? 'bg-control-fill'
                          : 'bg-warn-surface';
                    return (
                      <article
                        className={`flex flex-col gap-2.5 rounded-floating p-2.5 transition-colors duration-150 ease-pro sm:flex-row sm:items-center ${cardToneClass}`}
                        data-product-list-ambiguous={item.photo.id}
                        key={item.photo.id}
                      >
                        <div className="flex min-w-0 items-center gap-2.5 sm:w-60 sm:shrink-0">
                          <LibraryThumbnailImage
                            className="h-full w-full object-contain"
                            fallback={<span className="text-[11px] text-secondary">{COPY.noPreview}</span>}
                            value={item.photo.thumbnail}
                            wrapperClassName="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-elevated"
                          />
                          <span className="min-w-0 truncate text-[12px] font-medium text-primary" title={item.photo.title}>
                            {item.photo.title}
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-1" data-product-list-pick={item.photo.id}>
                          <Select
                            className={
                              'min-w-0 flex-1 !bg-elevated hover:!bg-control-fill-hover data-[state=open]:!bg-control-fill-hover [@media(pointer:coarse)]:min-h-11'
                              + (isUnresolved ? ' !text-secondary' : '')
                            }
                            disabled={saving}
                            label={COPY.pickLabel(item.photo.title)}
                            onChange={(value) => {
                              setAmbiguousChoices((prev) => {
                                const next = new Map(prev);
                                if (!value || value === placeholderValue) {
                                  next.delete(item.photo.id);
                                } else if (value === skipValue) {
                                  next.set(item.photo.id, { kind: 'skip' });
                                } else {
                                  next.set(item.photo.id, { kind: 'pick', key: value });
                                }
                                return next;
                              });
                            }}
                            options={[
                              { value: placeholderValue, label: COPY.pickPlaceholder },
                              ...item.candidates.map((option) => ({
                                value: option.candidate.key,
                                label: formatCandidateOptionLabel(option.candidate),
                              })),
                              { value: skipValue, label: COPY.skipPhoto },
                            ]}
                            value={currentChoice}
                          />
                        </div>
                      </article>
                    );
                  })}
                </div>
                {report.ambiguous.length > shownAmbiguous.length ? (
                  <button
                    className="focus-ring mt-2 rounded text-[11px] text-secondary underline hover:text-primary"
                    onClick={() => setShowAllAmbiguous(true)}
                    type="button"
                  >
                    {COPY.showMore(shownAmbiguous.length, report.ambiguous.length)}
                  </button>
                ) : null}
              </section>
            ) : null}

            {report.unmatched.length > 0 ? (
              <section aria-labelledby={`${headingPrefix}-unmatched`} data-product-list-group="unmatched">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={`${DIALOG_SECTION_LABEL_CLASS} tabular-nums`} id={`${headingPrefix}-unmatched`}>
                    {COPY.unmatchedHeading(report.unmatched.length)}
                  </h3>
                  {onSelectUnmatched ? (
                    <button
                      aria-disabled={saving || undefined}
                      className={GROUP_TOGGLE_BUTTON_CLASS}
                      data-product-list-select-unmatched="true"
                      onClick={() => {
                        if (saving) return;
                        onSelectUnmatched(report.unmatched.map((photo) => photo.id));
                        onClose();
                      }}
                      type="button"
                    >
                      {EXCEPTION_COPY.selectUnmatched}
                    </button>
                  ) : null}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {shownUnmatched.map((photo) => (
                    <article
                      className="flex min-w-0 items-center gap-2 rounded-floating bg-control-fill p-2"
                      data-product-list-unmatched={photo.id}
                      key={photo.id}
                    >
                      <LibraryThumbnailImage
                        className="h-full w-full object-contain"
                        fallback={<span className="text-[11px] text-secondary">{COPY.noPreview}</span>}
                        value={photo.thumbnail}
                        wrapperClassName="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-elevated"
                      />
                      <span className="min-w-0 truncate text-[11px] text-secondary" title={photo.title}>
                        {photo.title}
                      </span>
                    </article>
                  ))}
                </div>
                {report.unmatched.length > shownUnmatched.length ? (
                  <button
                    className="focus-ring mt-2 rounded text-[11px] text-secondary underline hover:text-primary"
                    onClick={() => setShowAllUnmatched(true)}
                    type="button"
                  >
                    {COPY.showMore(shownUnmatched.length, report.unmatched.length)}
                  </button>
                ) : null}
              </section>
            ) : null}

            {report.absentProducts.length > 0 ? (
              <div data-product-list-absent="true">
                <DialogDetails summary={COPY.absentHeading(report.absentProducts.length)}>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <button
                      aria-disabled={saving || undefined}
                      className={GROUP_TOGGLE_BUTTON_CLASS + ' inline-flex items-center gap-1'}
                      data-product-list-copy-absent="true"
                      onClick={() => void handleCopyAbsent()}
                      type="button"
                    >
                      <Copy aria-hidden="true" className="h-3 w-3" />
                      {EXCEPTION_COPY.copyAbsent}
                    </button>
                    <button
                      aria-disabled={saving || undefined}
                      className={GROUP_TOGGLE_BUTTON_CLASS + ' inline-flex items-center gap-1'}
                      data-product-list-download-absent="true"
                      onClick={handleDownloadAbsentCsv}
                      type="button"
                    >
                      <Download aria-hidden="true" className="h-3 w-3" />
                      {EXCEPTION_COPY.downloadAbsentCsv}
                    </button>
                    {absentStatus ? (
                      <span className="text-[11px] text-secondary" data-product-list-absent-status="true" role="status">
                        {absentStatus}
                      </span>
                    ) : null}
                  </div>
                  <ul className="space-y-1 rounded-floating bg-control-fill px-3 py-2 text-[11px] text-secondary">
                    {shownAbsent.map((candidate) => (
                      <li className="truncate" key={candidate.key}>
                        {formatCandidateOptionLabel(candidate)}
                      </li>
                    ))}
                  </ul>
                  {report.absentProducts.length > shownAbsent.length ? (
                    <button
                      className="focus-ring mt-2 rounded text-[11px] text-secondary underline hover:text-primary"
                      data-product-list-show-all-absent="true"
                      onClick={() => setShowAllAbsent(true)}
                      type="button"
                    >
                      {COPY.showMore(shownAbsent.length, report.absentProducts.length)}
                    </button>
                  ) : null}
                </DialogDetails>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}


export interface ProjectProductListSavedNoticeProps {
  readonly count: number;
  readonly busy: boolean;
  /** `null` once a newer change has to be undone first. */
  readonly onUndo: (() => void) | null;
  readonly onUndoFocusLost: () => void;
  readonly onDismiss: () => void;
}

export function ProjectProductListSavedNotice({ count, busy, onUndo, onUndoFocusLost, onDismiss }: ProjectProductListSavedNoticeProps) {
  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-2 rounded-floating bg-panel-raised px-3.5 py-2 text-[12px] text-primary"
      data-product-list-notice="true"
      role="status"
    >
      <span className="min-w-0 flex-1">{COPY.savedNotice(count)}</span>
      {onUndo ? (
        <ProjectUndoButton busy={busy} className={SURFACE_ACTION_CLASS} onFocusLost={onUndoFocusLost} onUndo={onUndo}>
          {COPY.undo}
        </ProjectUndoButton>
      ) : null}
      <button
        aria-disabled={busy || undefined}
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={() => { if (!busy) onDismiss(); }}
        type="button"
      >
        {COPY.dismiss}
      </button>
    </div>
  );
}

export async function clearSelectedProductDetails(
  projectId: string,
  targets: readonly ProjectDocumentTarget[],
): Promise<{ outcomes: ProjectDocumentOutcome[]; receipt: ProductListSaveReceipt | null }> {
  const { result: { result: written, receipt } } = await recordedWrite(
    projectId,
    step => clearProjectProductDetails(projectId, targets.map((target) => target.id), step),
    (cleared) => cleared.receipt,
  );
  publishProductDetails(written);
  const changed = new Set(receipt?.changes.map((change) => change.id));
  const present =
    written.status === 'missing'
      ? new Set<string>()
      : new Set(written.project.documents.map((ref) => ref.id));
  return {
    outcomes: targets.map<ProjectDocumentOutcome>((target) => ({
      target,
      status:
        written.status === 'missing'
          ? 'missing'
          : !present.has(target.id)
            ? 'absent'
            : changed.has(target.id)
              ? 'changed'
              : 'no-op',
    })),
    receipt,
  };
}
