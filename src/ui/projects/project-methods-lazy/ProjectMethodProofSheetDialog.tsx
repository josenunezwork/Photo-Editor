import { useEffect, useMemo, useRef, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { downloadBlob } from '@/lib/export/encode';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { Dialog } from '@/ui/primitives/Dialog';
import {
  defaultProofSheetScope,
  exportProofSheetBlob,
  formatProofSheetDate,
  isProofSheetAbort,
  loadProofSheetDataset,
  loadProofSheetPageAssets,
  planProofSheetPages,
  PROOF_SHEET_PAGE_HEIGHT,
  PROOF_SHEET_PAGE_WIDTH,
  renderProofSheetPageToContext,
  type ProofSheetDataset,
  type ProofSheetFormat,
  type ProofSheetPairsPerPage,
  type ProofSheetPhotoScope,
  type ProofSheetSource,
} from './projectMethodProofSheet';
import { PROJECT_METHOD_PROOF_SHEET_COPY as COPY } from './projectMethodProofSheetCopy';
import { BUTTON, PRIMARY } from './projectMethodsStyles';

export interface ProjectMethodProofSheetDialogProps {
  readonly project: LibraryProject;
  readonly source: ProofSheetSource;
  readonly onClose: () => void;
}

export function ProjectMethodProofSheetDialog({
  project,
  source,
  onClose,
}: ProjectMethodProofSheetDialogProps) {
  const jobs = useAutomationJobsStore((state) => state.jobs);
  const [dataset, setDataset] = useState<ProofSheetDataset | null>(null);
  const [scope, setScope] = useState<ProofSheetPhotoScope>('all');
  const [scopeChosen, setScopeChosen] = useState(false);
  const [pairsPerPage, setPairsPerPage] = useState<ProofSheetPairsPerPage>(6);
  const [format, setFormat] = useState<ProofSheetFormat>('pdf');
  const [previewPageIndex, setPreviewPageIndex] = useState(0);
  const [renderedPreviewKey, setRenderedPreviewKey] = useState<string | null>(null);
  const [saving, setSaving] = useState<{ readonly page: number; readonly total: number } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [pageFailedKey, setPageFailedKey] = useState<string | null>(null);
  const [pageReloadKey, setPageReloadKey] = useState(0);
  const [dateText] = useState(() => formatProofSheetDate());
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const saveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    saveAbortRef.current?.abort();
  }, []);

  const sourceIdentity = source.kind === 'job' ? `job:${source.jobId}` : `method:${source.method.methodId}`;

  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    void loadProofSheetDataset(project, source, jobs, automationJobsDatabase)
      .then((loaded) => {
        if (!active) return;
        setDataset(loaded);
        if (!scopeChosen) {
          setScope(defaultProofSheetScope(loaded));
        }
      })
      .catch(() => {
        // A read that fails is not an empty run: say so and let the person try again.
        if (!active) return;
        setDataset(null);
        setLoadFailed(true);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the project, source identity, or jobs list changes.
  }, [jobs, project, sourceIdentity, reloadKey]);

  const plan = useMemo(
    () => (dataset ? planProofSheetPages(dataset, scope, pairsPerPage, dateText) : null),
    [dataset, dateText, pairsPerPage, scope],
  );

  const clampedPageIndex = plan && plan.pages.length > 0
    ? Math.min(previewPageIndex, plan.pages.length - 1)
    : 0;
  const currentPage = plan?.pages[clampedPageIndex] ?? null;
  const currentPreviewKey = currentPage
    ? `${sourceIdentity}:${scope}:${pairsPerPage}:${currentPage.header.pageNumber}:${currentPage.header.totalPages}`
    : null;
  const previewReady = currentPreviewKey !== null && renderedPreviewKey === currentPreviewKey;
  const pageFailed = currentPreviewKey !== null && pageFailedKey === currentPreviewKey;

  useEffect(() => {
    if (!currentPage || !currentPreviewKey) return;

    const controller = new AbortController();

    void loadProofSheetPageAssets(currentPage, automationJobsDatabase, { signal: controller.signal })
      .then((assets) => {
        if (controller.signal.aborted) return;
        const canvas = previewCanvasRef.current;
        if (canvas) {
          // Resize and paint atomically after assets load so switching pages or pair counts never flashes blank.
          if (canvas.width !== PROOF_SHEET_PAGE_WIDTH) canvas.width = PROOF_SHEET_PAGE_WIDTH;
          if (canvas.height !== PROOF_SHEET_PAGE_HEIGHT) canvas.height = PROOF_SHEET_PAGE_HEIGHT;
          if (typeof OffscreenCanvas !== 'undefined') {
            const ctx = canvas.getContext('2d');
            if (ctx) {
              renderProofSheetPageToContext(ctx, currentPage, assets);
            }
          }
        }
        setRenderedPreviewKey(currentPreviewKey);
      })
      .catch((error) => {
        if (!isProofSheetAbort(error) && !controller.signal.aborted) {
          setPageFailedKey(currentPreviewKey);
        }
      });

    return () => {
      controller.abort();
    };
  }, [currentPage, currentPreviewKey, pageReloadKey]);

  const cancelSave = () => {
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    setSaving(null);
    setStatusMessage(COPY.cancelled);
  };

  const closeDialog = () => {
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    onClose();
  };

  const handleSave = async () => {
    if (!dataset || !plan || plan.pages.length === 0 || saving !== null) return;
    const controller = new AbortController();
    saveAbortRef.current = controller;
    setStatusMessage(null);
    setSaving({ page: 1, total: plan.pages.length });

    try {
      const blob = await exportProofSheetBlob({
        plan,
        format,
        database: automationJobsDatabase,
        onProgress: (page, total) => {
          if (!controller.signal.aborted) {
            setSaving({ page, total });
          }
        },
        signal: controller.signal,
      });
      // The export dialog's chunk owns this naming rule; a static import would add it to the Look dialog's first download.
      const { exportFileNamePreview } = await import('@/lib/export/summary');
      if (controller.signal.aborted) return;
      const stem = COPY.fileStem(dataset.projectName, dataset.lookName);
      const fileName = exportFileNamePreview(stem, format).downloadName;
      downloadBlob(blob, fileName);
      setStatusMessage(COPY.saved(fileName));
    } catch (error) {
      if (isProofSheetAbort(error) || controller.signal.aborted) {
        setStatusMessage(COPY.cancelled);
      } else {
        setStatusMessage(COPY.saveFailed);
      }
    } finally {
      if (saveAbortRef.current === controller) {
        saveAbortRef.current = null;
        setSaving(null);
      }
    }
  };

  const keptTotal = dataset?.keptTotal ?? 0;
  const keptAndReadyTotal = keptTotal + (dataset?.readyTotal ?? 0);
  const allTotal = dataset?.entries.length ?? 0;
  const controlsDisabled = saving !== null || dataset === null;
  const retryLoad = () => {
    setDataset(null);
    setLoadFailed(false);
    setReloadKey((key) => key + 1);
  };
  const retryPage = () => {
    setPageFailedKey(null);
    setPageReloadKey((key) => key + 1);
  };

  const footer = (
    <div className="flex w-full flex-wrap items-center justify-between gap-3" data-proof-sheet-footer="true">
      <div className="min-w-0">
        {saving ? (
          <p className="text-[12px] tabular-nums text-primary" data-proof-sheet-progress="true" role="status">
            {COPY.preparingPage(saving.page, saving.total)}
          </p>
        ) : statusMessage ? (
          <p className="truncate text-[12px] text-secondary" data-proof-sheet-status="true" role="status">
            {statusMessage}
          </p>
        ) : null}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {saving ? (
          <button className={BUTTON} onClick={cancelSave} type="button">
            {COPY.cancel}
          </button>
        ) : (
          <button className={BUTTON} onClick={closeDialog} type="button">
            {COPY.close}
          </button>
        )}
        <button
          className={PRIMARY}
          disabled={saving !== null || !plan || plan.pages.length === 0}
          title={loadFailed ? COPY.loadFailed : undefined}
          onClick={() => void handleSave()}
          type="button"
        >
          {COPY.save}
        </button>
      </div>
    </div>
  );

  return (
      <Dialog
        description={COPY.description}
        dismissable={saving === null}
        footer={footer}
        onOpenChange={(open) => {
          if (!open && saving === null) closeDialog();
        }}
        open
        showCloseButton={saving === null}
        surfaceWidthClass="w-[min(860px,calc(100vw-32px))]"
        title={COPY.title}
      >
        <div
          className="grid gap-4 py-1 md:grid-cols-[220px_minmax(0,1fr)]"
          data-project-method-proof-sheet="true"
        >
          <div className="grid content-start gap-4">
            <fieldset className="grid gap-1.5 text-[12px] text-primary" disabled={controlsDisabled}>
              <legend className="mb-1 font-medium text-primary">{COPY.photosLabel}</legend>
              {(
                [
                  ['kept', COPY.photosKept(keptTotal), keptTotal === 0],
                  ['kept-and-ready', COPY.photosKeptAndReady(keptAndReadyTotal), keptAndReadyTotal === 0],
                  ['all', COPY.photosAll(allTotal), allTotal === 0],
                ] as const
              ).map(([value, label, unavailable]) => (
                <label className="flex items-center gap-1.5 disabled:opacity-50" key={value}>
                  <input
                    checked={scope === value}
                    disabled={unavailable}
                    name="proof-sheet-photos"
                    onChange={() => {
                      setScopeChosen(true);
                      setScope(value);
                      setPreviewPageIndex(0);
                      setStatusMessage(null);
                    }}
                    type="radio"
                  />
                  <span className={unavailable ? 'text-secondary' : 'text-primary'}>{label}</span>
                </label>
              ))}
            </fieldset>

            <fieldset className="grid gap-1.5 text-[12px] text-primary" disabled={controlsDisabled}>
              <legend className="mb-1 font-medium text-primary">{COPY.pairsPerPageLabel}</legend>
              <div className="flex flex-wrap items-center gap-4">
                {([6, 12] as const).map((count) => (
                  <label className="flex items-center gap-1.5" key={count}>
                    <input
                      checked={pairsPerPage === count}
                      name="proof-sheet-pairs"
                      onChange={() => {
                        setPairsPerPage(count);
                        setPreviewPageIndex(0);
                        setStatusMessage(null);
                      }}
                      type="radio"
                    />
                    <span>{COPY.pairsOption(count)}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="grid gap-1.5 text-[12px] text-primary" disabled={controlsDisabled}>
              <legend className="mb-1 font-medium text-primary">{COPY.formatLabel}</legend>
              <div className="grid gap-1.5">
                {(
                  [
                    ['pdf', COPY.formatPdf],
                    ['png', COPY.formatPng],
                    ['jpeg', COPY.formatJpeg],
                  ] as const
                ).map(([value, label]) => (
                  <label className="flex items-center gap-1.5" key={value}>
                    <input
                      checked={format === value}
                      name="proof-sheet-format"
                      onChange={() => {
                        setFormat(value);
                        setStatusMessage(null);
                      }}
                      type="radio"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {plan && plan.pages.length > 0 ? (
              <p className="text-[11px] tabular-nums text-secondary" data-proof-sheet-summary="true">
                {format === 'pdf'
                  ? COPY.summaryPdf(plan.pages.length)
                  : COPY.summaryContactSheet(plan.tallDimensions.width, plan.tallDimensions.height)}
              </p>
            ) : null}
          </div>

          <div className="grid min-w-0 content-start gap-2">
            <div className="flex h-[min(430px,calc(100vh-250px))] items-center justify-center overflow-hidden rounded border border-border bg-canvas p-3">
              {loadFailed ? (
                <div className="grid justify-items-center gap-2" data-project-proof-sheet-load-failed="true">
                  <p className="text-[12px] text-on-canvas" role="alert">
                    {COPY.loadFailed}
                  </p>
                  <button className={BUTTON} onClick={retryLoad} type="button">
                    {COPY.tryAgain}
                  </button>
                </div>
              ) : !dataset ? (
                <p className="text-[12px] text-on-canvas" role="status">
                  {COPY.loadingResults}
                </p>
              ) : !currentPage ? (
                <p className="text-[12px] text-on-canvas" role="status">
                  {COPY.emptyScope}
                </p>
              ) : pageFailed ? (
                <div className="grid justify-items-center gap-2" data-project-proof-sheet-page-failed="true">
                  <p className="text-[12px] text-on-canvas" role="alert">
                    {COPY.pageFailed}
                  </p>
                  <button className={BUTTON} onClick={retryPage} type="button">
                    {COPY.tryAgain}
                  </button>
                </div>
              ) : (
                <canvas
                  aria-label={COPY.previewLabel(currentPage.header.pageNumber, currentPage.header.totalPages)}
                  className="max-h-full max-w-full rounded object-contain shadow-sm"
                  data-proof-sheet-preview-kind={currentPage.kind}
                  data-proof-sheet-preview-page={currentPage.header.pageNumber}
                  data-proof-sheet-preview-ready={previewReady ? 'true' : undefined}
                  ref={previewCanvasRef}
                  role="img"
                />
              )}
            </div>

            {plan && plan.pages.length > 1 ? (
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <button
                  className={BUTTON}
                  disabled={clampedPageIndex <= 0}
                  onClick={() => setPreviewPageIndex(clampedPageIndex - 1)}
                  type="button"
                >
                  {COPY.previousPage}
                </button>
                <span className="tabular-nums text-secondary">
                  {COPY.sheetPage(clampedPageIndex + 1, plan.pages.length)}
                </span>
                <button
                  className={BUTTON}
                  disabled={clampedPageIndex >= plan.pages.length - 1}
                  onClick={() => setPreviewPageIndex(clampedPageIndex + 1)}
                  type="button"
                >
                  {COPY.nextPage}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </Dialog>
  );
}
