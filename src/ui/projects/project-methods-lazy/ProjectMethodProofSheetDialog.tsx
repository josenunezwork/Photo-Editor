import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, TriangleAlert } from 'lucide-react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { downloadBlob } from '@/lib/export/exportFormats';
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
import { ASK_TICK_PATH } from '@/ui/primitives/askStatusGlyphs';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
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
  type ProofSheetEntry,
  type ProofSheetFormat,
  type ProofSheetPairsPerPage,
  type ProofSheetPhotoScope,
  type ProofSheetSource,
} from './projectMethodProofSheet';
import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { proofSheetAsDecided } from './lookKeptCounts';
import { PROJECT_METHOD_PROOF_SHEET_COPY as COPY } from './projectMethodProofSheetCopy';

export interface ProjectMethodProofSheetDialogProps {
  readonly project: LibraryProject;
  readonly source: ProofSheetSource;
  /** The page's answers that settle each photo, so a result left out since is not counted as kept. */
  readonly fixKinds: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly onClose: () => void;
}

const PAGER_BUTTON_CLASS =
  `btn btn-quiet focus-ring mo-press inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 items-center gap-1 whitespace-nowrap rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover`;

const RETRY_BUTTON_CLASS =
  `btn btn-quiet focus-ring mo-press inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 items-center justify-center rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover`;

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const subscribeStill = (listener: () => void) => {
  const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION) : null;
  query?.addEventListener?.('change', listener);
  return () => { query?.removeEventListener?.('change', listener); };
};
const prefersStill = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;
/** True under prefers-reduced-motion: nothing in the summary moves, it only shows its final state. */
function useStill(): boolean {
  return useSyncExternalStore(subscribeStill, prefersStill, () => false);
}

const EASE = 'var(--ease-out)';
const RING_RADIUS = 23;
const RING_LENGTH = 100;
const RING_GAP = 1.5;
/** Tiles stamp in 30ms apart; only the first few are staggered so a long run still settles in well under a second. */
const STAMP_STAGGER_MS = 30;
const STAMP_STAGGERED_TILES = 14;
const STAMP_MS = MOTION_MS.swap;
const TILE_LIMIT = 42;

type ProofBucket = ProofSheetEntry['bucket'];
const BUCKET_TONE: Readonly<Record<ProofBucket, string>> = {
  kept: 'var(--success)',
  ready: 'var(--success)',
  'needs-check': 'var(--warn)',
  'left-out': 'var(--text-muted)',
};
const BUCKET_WORD: Readonly<Record<ProofBucket, string>> = {
  kept: 'Kept',
  ready: 'Ready',
  'needs-check': 'Needs you',
  'left-out': 'Left out',
};

interface RingArc {
  readonly bucket: ProofBucket;
  readonly start: number;
  readonly length: number;
}

/** Arcs for kept, ready, left-out and needs-check in that order, as shares of a 100-unit path, with a small gap between neighbours. */
export function proofSheetRingArcs(kept: number, ready: number, checks: number, leftOut = 0): readonly RingArc[] {
  const total = kept + ready + checks + leftOut;
  if (total === 0) return [];
  const present = ([['kept', kept], ['ready', ready], ['left-out', leftOut], ['needs-check', checks]] as const).filter(([, count]) => count > 0);
  const gap = present.length > 1 ? RING_GAP : 0;
  let start = 0;
  return present.map(([bucket, count]) => {
    const share = (count / total) * RING_LENGTH;
    const arc = { bucket, start, length: Math.max(0.5, share - gap) };
    start += share;
    return arc;
  });
}

/** Drawn 16-unit glyphs, 1.5px strokes: a check for photos that passed, a flag for the ones that need a look. */
function ProofGlyph({ bucket }: Readonly<{ bucket: ProofBucket }>) {
  return (
    <svg aria-hidden="true" data-proof-sheet-glyph={bucket} focusable="false" height="14" viewBox="0 0 16 16" width="14">
      <rect
        fill={bucket === 'ready' ? 'none' : `color-mix(in srgb, ${BUCKET_TONE[bucket]} 18%, transparent)`}
        height="14" rx="4" stroke={bucket === 'ready' ? `color-mix(in srgb, ${BUCKET_TONE[bucket]} 70%, transparent)` : 'none'}
        strokeDasharray={bucket === 'ready' ? '2.5 2' : undefined} strokeWidth="1.5" width="14" x="1" y="1"
      />
      {bucket === 'needs-check' ? (
        <g fill="none" stroke={BUCKET_TONE[bucket]} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5">
          <path d="M5.5 12.5V3.5" />
          <path d="M5.5 4h5.5l-1.5 2.25L11 8.5H5.5" />
        </g>
      ) : (
        <path d={ASK_TICK_PATH} fill="none" stroke={BUCKET_TONE[bucket]} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
      )}
    </svg>
  );
}

/** The run at a glance: a ring of kept, ready, left-out and needs-check arcs around "n/N", then one stamped glyph per photo. */
export function ProofSheetSummary({ dataset }: Readonly<{ dataset: ProofSheetDataset }>) {
  const still = useStill();
  const total = dataset.entries.length;
  const passed = dataset.keptTotal + dataset.readyTotal + dataset.leftOutTotal;
  const arcs = useMemo(
    () => proofSheetRingArcs(dataset.keptTotal, dataset.readyTotal, dataset.checksTotal, dataset.leftOutTotal),
    [dataset.checksTotal, dataset.keptTotal, dataset.leftOutTotal, dataset.readyTotal],
  );
  const [drawn, setDrawn] = useState(still);
  const tilesRef = useRef<HTMLDivElement>(null);
  const stampedFor = useRef<ProofSheetDataset | null>(null);

  // The arcs grow once, right after the results load.
  useEffect(() => {
    if (still) { setDrawn(true); return undefined; }
    const frame = window.requestAnimationFrame(() => { setDrawn(true); });
    return () => { window.cancelAnimationFrame(frame); };
  }, [still]);

  // Each tile stamps in once per loaded run; a scope or page change does not replay it.
  useEffect(() => {
    if (still || stampedFor.current === dataset) return;
    stampedFor.current = dataset;
    const tiles = tilesRef.current?.querySelectorAll<HTMLElement>('[data-proof-sheet-tile]');
    if (!tiles) return;
    tiles.forEach((tile, index) => {
      if (typeof tile.animate !== 'function') return;
      tile.animate(
        [{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1.08)', offset: 0.7 }, { opacity: 1, transform: 'scale(1)' }],
        { duration: STAMP_MS, delay: Math.min(index, STAMP_STAGGERED_TILES) * STAMP_STAGGER_MS, easing: MOTION_EASE.out, fill: 'backwards' },
      );
    });
  }, [dataset, still]);

  if (total === 0) return null;
  const shown = dataset.entries.slice(0, TILE_LIMIT);
  const hidden = total - shown.length;
  return (
    <div className="grid gap-2.5 rounded-floating bg-control-fill p-3" data-proof-sheet-results="true">
      <div className="flex items-center gap-3">
        <div className="relative h-14 w-14 shrink-0" data-proof-sheet-ring={`${passed}/${total}`}>
          <svg aria-hidden="true" className="absolute inset-0" focusable="false" height="56" viewBox="0 0 56 56" width="56">
            <circle cx="28" cy="28" fill="none" r={RING_RADIUS} stroke="var(--border-control)" strokeWidth="4" />
            <g transform="rotate(-90 28 28)">
              {arcs.map((arc, index) => (
                <circle
                  cx="28" cy="28" data-proof-sheet-arc={arc.bucket} fill="none" key={arc.bucket} pathLength={RING_LENGTH} r={RING_RADIUS}
                  stroke={BUCKET_TONE[arc.bucket]} strokeLinecap="butt" strokeOpacity={arc.bucket === 'ready' ? 0.6 : 1} strokeWidth="4"
                  strokeDasharray={`${drawn ? arc.length : 0} ${RING_LENGTH}`} strokeDashoffset={-arc.start}
                  style={still ? undefined : { transition: `stroke-dasharray var(--mo-arrive) ${EASE} ${String(index * 80)}ms` } as CSSProperties}
                />
              ))}
            </g>
          </svg>
          <span className="absolute inset-0 flex items-baseline justify-center gap-px pt-[18px] tabular-nums text-primary">
            <span className="text-[15px] font-semibold leading-none">{passed}</span>
            {/* Three digits overrun the ring at 11 px; the sentence beside it always says the total. */}
            {total < 100 ? <span className="text-[11px] leading-none text-secondary">/{total}</span> : null}
          </span>
        </div>
        <div className="min-w-0 text-[12px] leading-5">
          <p className="font-medium text-primary">{`${String(passed)} of ${String(total)} passed`}</p>
          <p className="text-secondary tabular-nums" data-proof-sheet-legend="true">
            {COPY.sheetCounts(dataset.keptTotal, dataset.readyTotal, dataset.checksTotal, dataset.leftOutTotal, dataset.entries.filter((entry) => entry.outlineShown).length)}
          </p>
        </div>
      </div>
      <div aria-hidden="true" className="flex flex-wrap gap-[3px]" data-proof-sheet-tiles="true" ref={tilesRef}>
        {shown.map((entry) => (
          <span data-proof-sheet-tile={entry.bucket} key={`${entry.jobId}:${String(entry.ordinal)}`} title={`${entry.title}: ${BUCKET_WORD[entry.bucket]}`}>
            <ProofGlyph bucket={entry.bucket} />
          </span>
        ))}
        {hidden > 0 ? <span className="self-center pl-1 text-[11px] tabular-nums text-secondary">{`+${String(hidden)}`}</span> : null}
      </div>
    </div>
  );
}

export function ProjectMethodProofSheetDialog({
  project,
  source,
  fixKinds,
  onClose,
}: ProjectMethodProofSheetDialogProps) {
  const jobs = useAutomationJobsStore((state) => state.jobs);
  const [loadedDataset, setDataset] = useState<ProofSheetDataset | null>(null);
  const dataset = useMemo(() => loadedDataset && proofSheetAsDecided(loadedDataset, project.documents, fixKinds), [fixKinds, loadedDataset, project.documents]);
  const [chosenScope, setScope] = useState<ProofSheetPhotoScope | null>(null);
  const scope = chosenScope ?? (dataset ? defaultProofSheetScope(dataset) : 'all');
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
  const selectedPhotoCount = plan ? plan.keptCount + plan.readyCount + plan.checkCount + plan.leftOutCount : 0;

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
          <p className="text-[12px] tabular-nums text-primary" data-proof-sheet-progress="true" role="status">
            {COPY.preparingPage(saving.page, saving.total)}
          </p>
        ) : statusMessage ? (
          <p className="text-[12px] text-secondary" data-proof-sheet-status="true" role="status">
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
          {dataset ? <ProofSheetSummary dataset={dataset} /> : null}
          <div className="grid gap-1.5">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.photosLabel}</span>
            <RadioGroup
              disabled={controlsDisabled}
              hideLabel
              label={COPY.photosLabel}
              name="proof-sheet-photos"
              onValueChange={(next) => {
                if (next === 'kept' || next === 'kept-and-ready' || next === 'all') {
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
              <DialogEmptyState spot="searchMiss" message={COPY.emptyScope} />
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
