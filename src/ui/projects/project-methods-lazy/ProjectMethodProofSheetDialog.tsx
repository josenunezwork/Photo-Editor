import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, TriangleAlert } from 'lucide-react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { downloadBlob } from '@/lib/export/encode';
import type { LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { Dialog } from '@/ui/primitives/Dialog';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogDetails,
  DialogEmptyState,
} from '@/ui/primitives/dialogParts';
import { RadioGroup } from '@/ui/primitives/RadioGroup';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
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

export interface ProjectMethodProofSheetDialogProps {
  readonly project: LibraryProject;
  readonly source: ProofSheetSource;
  readonly onClose: () => void;
}

const PAGER_BUTTON_CLASS =
  `focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 items-center gap-1 whitespace-nowrap rounded bg-control-fill px-2.5 text-[12px] font-medium text-primary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100`;

const RETRY_BUTTON_CLASS =
  `focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 items-center justify-center rounded bg-control-fill-hover px-3 text-[12px] font-medium text-primary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-hover active:scale-[.98]`;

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
  const contentFocusRef = useRef<HTMLDivElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const promotedInitialFocusRef = useRef(false);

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

  // Move focus from the temporary body container to the primary Save button once the dataset resolves,
  // unless the person has already moved focus elsewhere; this keeps initial focus off the header × button.
  useEffect(() => {
    if (promotedInitialFocusRef.current) return;
    if (!plan || plan.pages.length === 0) return;
    const active = document.activeElement;
    if (active === contentFocusRef.current || active === document.body) {
      saveButtonRef.current?.focus();
    }
    promotedInitialFocusRef.current = true;
  }, [plan]);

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
  const selectedPhotoCount = plan ? plan.keptCount + plan.readyCount + plan.checkCount : 0;

  const subtitle = dataset && plan && plan.pages.length > 0
    ? `${dataset.lookName} · ${countNoun(selectedPhotoCount, 'photo')}`
    : dataset
      ? `${dataset.lookName} · ${project.name}`
      : `${project.name} · Before and after pages`;

  const saveLabel = !plan || plan.pages.length === 0
    ? COPY.save
    : format === 'pdf'
      ? `Save ${plan.pages.length}-Page ${COPY.formatPdf}`
      : `Save ${selectedPhotoCount}-Photo ${format === 'png' ? COPY.formatPng : COPY.formatJpeg}`;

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
    <div className="flex w-full items-center justify-between gap-3" data-proof-sheet-footer="true">
      <div className="min-w-0 flex-1">
        {saving ? (
          <p className="truncate text-[12px] tabular-nums text-primary" data-proof-sheet-progress="true" role="status">
            {COPY.preparingPage(saving.page, saving.total)}
          </p>
        ) : statusMessage ? (
          <p className="truncate text-[12px] text-secondary" data-proof-sheet-status="true" role="status">
            {statusMessage}
          </p>
        ) : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {saving ? (
          <button className={`${DIALOG_CANCEL_BUTTON_CLASS} whitespace-nowrap`} onClick={cancelSave} type="button">
            {COPY.cancel}
          </button>
        ) : (
          <button className={`${DIALOG_CANCEL_BUTTON_CLASS} whitespace-nowrap`} onClick={closeDialog} type="button">
            {COPY.close}
          </button>
        )}
        <button
          className={`${DIALOG_SUBMIT_BUTTON_CLASS} inline-flex items-center gap-1.5 whitespace-nowrap`}
          disabled={saving !== null || !plan || plan.pages.length === 0}
          onClick={() => void handleSave()}
          ref={saveButtonRef}
          title={loadFailed ? COPY.loadFailed : undefined}
          type="button"
        >
          <Download aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
          {saveLabel}
        </button>
      </div>
    </div>
  );

  return (
    <Dialog
      dismissable={saving === null}
      footer={footer}
      icon={FileText}
      initialFocusRef={contentFocusRef}
      onOpenChange={(open) => {
        if (!open && saving === null) closeDialog();
      }}
      open
      showCloseButton={saving === null}
      subtitle={subtitle}
      surfaceWidthClass="w-[min(860px,calc(100vw-32px))]"
      title={COPY.title}
      tone="tool"
    >
      <div
        className="grid gap-4 outline-none md:grid-cols-[224px_minmax(0,1fr)]"
        data-project-method-proof-sheet="true"
        ref={contentFocusRef}
        tabIndex={-1}
      >
        <div className="grid content-start gap-4">
          <div className="grid gap-1.5">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.photosLabel}</span>
            <RadioGroup
              disabled={controlsDisabled}
              hideLabel
              label={COPY.photosLabel}
              name="proof-sheet-photos"
              onValueChange={(next) => {
                if (next === 'kept' || next === 'kept-and-ready' || next === 'all') {
                  setScopeChosen(true);
                  setScope(next);
                  setPreviewPageIndex(0);
                  setStatusMessage(null);
                }
              }}
              options={[
                { value: 'kept', label: COPY.photosKept(keptTotal), disabled: keptTotal === 0 },
                { value: 'kept-and-ready', label: COPY.photosKeptAndReady(keptAndReadyTotal), disabled: keptAndReadyTotal === 0 },
                { value: 'all', label: COPY.photosAll(allTotal), disabled: allTotal === 0 },
              ]}
              value={scope}
            />
          </div>

          <div className="grid gap-1.5">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.pairsPerPageLabel}</span>
            <div className="w-fit">
              <ToggleGroup
                items={([6, 12] as const).map((count) => ({
                  value: String(count),
                  label: COPY.pairsOption(count),
                  disabled: controlsDisabled,
                }))}
                label={COPY.pairsPerPageLabel}
                onValueChange={(next) => {
                  const count = next === '12' ? 12 : next === '6' ? 6 : null;
                  if (count === null) return;
                  setPairsPerPage(count);
                  setPreviewPageIndex(0);
                  setStatusMessage(null);
                }}
                value={String(pairsPerPage)}
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.formatLabel}</span>
            <div className="w-fit">
              <ToggleGroup
                items={[
                  { value: 'pdf', label: COPY.formatPdf, disabled: controlsDisabled },
                  { value: 'png', label: COPY.formatPng, disabled: controlsDisabled },
                  { value: 'jpeg', label: COPY.formatJpeg, disabled: controlsDisabled },
                ]}
                label={COPY.formatLabel}
                onValueChange={(next) => {
                  if (next === 'pdf' || next === 'png' || next === 'jpeg') {
                    setFormat(next);
                    setStatusMessage(null);
                  }
                }}
                value={format}
              />
            </div>
          </div>

          {plan && plan.pages.length > 0 ? (
            <p
              className="rounded-floating bg-control-fill px-3 py-2 text-[12px] tabular-nums text-secondary"
              data-proof-sheet-summary="true"
            >
              {format === 'pdf'
                ? COPY.summaryPdf(plan.pages.length)
                : COPY.summaryContactSheet(plan.tallDimensions.width, plan.tallDimensions.height)}
            </p>
          ) : null}

          <DialogDetails summary="About proof sheets">
            <p className="text-[12px] leading-5 text-secondary">{COPY.description}</p>
          </DialogDetails>
        </div>

        <div className="grid min-w-0 content-start gap-2.5">
          <div className="flex h-[min(430px,calc(100vh-250px))] items-center justify-center overflow-hidden rounded-floating bg-control-fill p-4">
            {loadFailed ? (
              <div className="grid justify-items-center gap-2.5 px-4 text-center" data-project-proof-sheet-load-failed="true">
                <TriangleAlert aria-hidden="true" className="h-5 w-5 text-warn" strokeWidth={2} />
                <p className="text-[12px] text-primary" role="alert">
                  {COPY.loadFailed}
                </p>
                <button className={RETRY_BUTTON_CLASS} onClick={retryLoad} type="button">
                  {COPY.tryAgain}
                </button>
              </div>
            ) : !dataset ? (
              <p className="text-[12px] text-secondary" role="status">
                {COPY.loadingResults}
              </p>
            ) : !currentPage ? (
              <DialogEmptyState icon={FileText} message={COPY.emptyScope} />
            ) : pageFailed ? (
              <div className="grid justify-items-center gap-2.5 px-4 text-center" data-project-proof-sheet-page-failed="true">
                <TriangleAlert aria-hidden="true" className="h-5 w-5 text-warn" strokeWidth={2} />
                <p className="text-[12px] text-primary" role="alert">
                  {COPY.pageFailed}
                </p>
                <button className={RETRY_BUTTON_CLASS} onClick={retryPage} type="button">
                  {COPY.tryAgain}
                </button>
              </div>
            ) : (
              <canvas
                aria-label={COPY.previewLabel(currentPage.header.pageNumber, currentPage.header.totalPages)}
                className="max-h-full max-w-full rounded object-contain shadow-md ring-1 ring-black/10"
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
                className={PAGER_BUTTON_CLASS}
                disabled={clampedPageIndex <= 0}
                onClick={() => setPreviewPageIndex(clampedPageIndex - 1)}
                type="button"
              >
                <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
                {COPY.previousPage}
              </button>
              <span className="tabular-nums text-secondary">
                {COPY.sheetPage(clampedPageIndex + 1, plan.pages.length)}
              </span>
              <button
                className={PAGER_BUTTON_CLASS}
                disabled={clampedPageIndex >= plan.pages.length - 1}
                onClick={() => setPreviewPageIndex(clampedPageIndex + 1)}
                type="button"
              >
                {COPY.nextPage}
                <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
