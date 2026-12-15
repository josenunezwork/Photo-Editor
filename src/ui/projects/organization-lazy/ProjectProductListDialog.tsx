import { useEffect, useId, useMemo, useRef, useState } from 'react';

import {
  candidateToProductMetadata,
  clearProjectProductDetails,
  matchPhotosToProductList,
  parseProductListCsv,
  saveProjectProductListMatches,
  undoProjectProductListMatches,
  type MatchedPhotoItem,
  type ProductListAssignment,
  type ProductListMatchReport,
  type ProductListSaveReceipt,
} from '@/lib/library/organization-lazy/productListMatch';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { Select } from '@/ui/primitives/Select';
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

import {
  formatCandidateOptionLabel,
  productListParseErrorMessage,
  PROJECT_PRODUCT_LIST_COPY as COPY,
} from './projectProductListCopy';

const VISIBLE_GROUP_CAP = 60;
const ABSENT_LIST_CAP = 50;

/** Filled surface secondary button matching the dialog language (no border-control bg-input well). */
const SURFACE_ACTION_CLASS =
  'focus-ring inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded bg-elevated px-3 text-[12px] font-medium text-primary shadow-[inset_0_0_0_1px_var(--hairline)] transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:active:scale-100 [@media(pointer:coarse)]:min-h-11';

const GROUP_TOGGLE_BUTTON_CLASS =
  'focus-ring rounded px-2 py-0.5 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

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
  readonly onSaved: (receipt: ProductListSaveReceipt, count: number) => void;
  readonly onClose: () => void;
}

type ParsePhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'reading'; readonly percent: number }
  | { readonly kind: 'matching' };

export function ProjectProductListDialog({
  open,
  project,
  busy,
  reserveWork,
  onSaved,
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
      const { result, receipt } = await saveProjectProductListMatches(
        project.id,
        project.createdAt,
        confirmedAssignments,
      );
      if (result.status !== 'missing') {
        try {
          useLibraryStore.getState().applySyncProjectPostimage(result.project);
        } catch {
          // Hydrated cache refreshes on next store read if postimage application throws.
        }
      }
      if (!mountedRef.current || !reservation.current()) return;
      if (result.status === 'changed' && receipt) {
        onSaved(receipt, receipt.changes.length);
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
          'min-w-0 rounded-floating transition-[background-color,box-shadow] duration-150 ease-pro '
          + (checked
            ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--accent)] hover:bg-accent-surface-strong'
            : 'bg-control-fill shadow-[inset_0_0_0_1px_var(--hairline)] hover:bg-control-fill-hover')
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
                wrapperClassName="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-elevated shadow-[inset_0_0_0_1px_var(--hairline)]"
              />
              <span className="block min-w-0 flex-1 leading-normal">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[12px] font-semibold text-primary" title={code}>
                    {code}
                  </span>
                  {item.imagePosition !== undefined && item.imagePosition > 1 ? (
                    <span className="numeric shrink-0 rounded-full bg-elevated px-2 py-0.5 text-[11px] font-medium text-secondary shadow-[inset_0_0_0_1px_var(--hairline)]">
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
            className={`${DIALOG_CANCEL_BUTTON_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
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
            {saving ? COPY.saving : COPY.confirmSave(confirmedAssignments.length)}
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
            <p className="numeric text-[12px] text-secondary" role="status">
              {phase.kind === 'reading' ? COPY.reading(phase.percent) : COPY.matching}
            </p>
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
            className="rounded-floating bg-control-fill px-3.5 py-2.5 text-[12px] text-secondary shadow-[inset_0_0_0_1px_var(--hairline)]"
            data-product-list-notice="true"
            role="status"
          >
            {noticeMessage}
          </p>
        ) : null}

        {report ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-floating bg-control-fill px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--hairline)]">
              <span className="min-w-0 truncate text-[12px] font-medium tabular-nums text-primary" data-product-list-summary="true">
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
                        ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--accent)]'
                        : choice?.kind === 'skip'
                          ? 'bg-control-fill shadow-[inset_0_0_0_1px_var(--hairline)]'
                          : 'bg-warn-surface shadow-[inset_0_0_0_1px_var(--warn-border)]';
                    return (
                      <article
                        className={`flex flex-col gap-2.5 rounded-floating p-2.5 transition-[background-color,box-shadow] duration-150 ease-pro sm:flex-row sm:items-center ${cardToneClass}`}
                        data-product-list-ambiguous={item.photo.id}
                        key={item.photo.id}
                      >
                        <div className="flex min-w-0 items-center gap-2.5 sm:w-60 sm:shrink-0">
                          <LibraryThumbnailImage
                            className="h-full w-full object-contain"
                            fallback={<span className="text-[11px] text-secondary">{COPY.noPreview}</span>}
                            value={item.photo.thumbnail}
                            wrapperClassName="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-elevated shadow-[inset_0_0_0_1px_var(--hairline)]"
                          />
                          <span className="min-w-0 truncate text-[12px] font-medium text-primary" title={item.photo.title}>
                            {item.photo.title}
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-1" data-product-list-pick={item.photo.id}>
                          <Select
                            className={
                              'min-w-0 flex-1 !bg-elevated shadow-[inset_0_0_0_1px_var(--hairline)] hover:!bg-control-fill-hover data-[state=open]:!bg-control-fill-hover [@media(pointer:coarse)]:min-h-11'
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
                <h3 className={`${DIALOG_SECTION_LABEL_CLASS} tabular-nums`} id={`${headingPrefix}-unmatched`}>
                  {COPY.unmatchedHeading(report.unmatched.length)}
                </h3>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {shownUnmatched.map((photo) => (
                    <article
                      className="flex min-w-0 items-center gap-2 rounded-floating bg-control-fill p-2 shadow-[inset_0_0_0_1px_var(--hairline)]"
                      data-product-list-unmatched={photo.id}
                      key={photo.id}
                    >
                      <LibraryThumbnailImage
                        className="h-full w-full object-contain"
                        fallback={<span className="text-[11px] text-secondary">{COPY.noPreview}</span>}
                        value={photo.thumbnail}
                        wrapperClassName="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-elevated shadow-[inset_0_0_0_1px_var(--hairline)]"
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
                  <ul className="max-h-36 space-y-1 overflow-y-auto rounded-floating bg-control-fill px-3 py-2 text-[11px] text-secondary shadow-[inset_0_0_0_1px_var(--hairline)]">
                    {report.absentProducts.slice(0, ABSENT_LIST_CAP).map((candidate) => (
                      <li className="truncate" key={candidate.key}>
                        {formatCandidateOptionLabel(candidate)}
                      </li>
                    ))}
                  </ul>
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
  readonly receipt: ProductListSaveReceipt;
  readonly count: number;
  readonly busy: boolean;
  readonly reserveWork: () => { current: () => boolean; finish: () => void } | null;
  readonly onDismiss: () => void;
}

export function ProjectProductListSavedNotice({
  receipt,
  count,
  busy,
  reserveWork,
  onDismiss,
}: ProjectProductListSavedNoticeProps) {
  const [activeReceipt, setActiveReceipt] = useState<ProductListSaveReceipt | null>(receipt);
  const [message, setMessage] = useState<string>(() => COPY.savedNotice(count));
  const [undoBusy, setUndoBusy] = useState(false);

  useEffect(() => {
    setActiveReceipt(receipt);
    setMessage(COPY.savedNotice(count));
    setUndoBusy(false);
  }, [receipt, count]);

  const undo = async () => {
    if (!activeReceipt || undoBusy || busy) return;
    const reservation = reserveWork();
    if (!reservation) return;
    setUndoBusy(true);
    try {
      const result = await undoProjectProductListMatches(activeReceipt);
      if (result.status !== 'missing') {
        try {
          useLibraryStore.getState().applySyncProjectPostimage(result.project);
        } catch {
          // Hydrated cache catches up on next store read.
        }
      }
      if (!reservation.current()) return;
      setActiveReceipt(null);
      setMessage(result.status === 'changed' ? COPY.undoneNotice : COPY.nothingToUndo);
    } catch {
      if (reservation.current()) setMessage(COPY.undoFailed);
    } finally {
      reservation.finish();
      setUndoBusy(false);
    }
  };

  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-2 rounded-floating bg-panel-raised px-3.5 py-2 text-[12px] text-primary shadow-[inset_0_0_0_1px_var(--hairline)]"
      data-product-list-notice="true"
      role="status"
    >
      <span className="min-w-0 flex-1">{message}</span>
      {activeReceipt ? (
        <button
          aria-disabled={undoBusy || busy || undefined}
          className={SURFACE_ACTION_CLASS}
          onClick={() => { if (!undoBusy && !busy) void undo(); }}
          type="button"
        >
          {COPY.undo}
        </button>
      ) : null}
      <button
        aria-disabled={undoBusy || undefined}
        className={`${DIALOG_CANCEL_BUTTON_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:active:scale-100`}
        onClick={() => { if (!undoBusy) onDismiss(); }}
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
  const { result: written, receipt } = await clearProjectProductDetails(
    projectId,
    targets.map((target) => target.id),
  );
  if (written.status !== 'missing') {
    try { useLibraryStore.getState().applySyncProjectPostimage(written.project); }
    catch { /* Hydrated cache catches up on next store read. */ }
  }
  const changed = new Set(receipt?.changes.map((change) => change.photoId));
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

export async function undoSelectedProductDetails(
  receipt: ProductListSaveReceipt,
): Promise<boolean> {
  const restored = await undoProjectProductListMatches(receipt);
  if (restored.status !== 'missing') {
    try { useLibraryStore.getState().applySyncProjectPostimage(restored.project); }
    catch { /* Hydrated cache catches up on next store read. */ }
  }
  return restored.status === 'changed';
}
