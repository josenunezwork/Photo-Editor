import { Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, X } from 'lucide-react';
import { MOTION_EASE, MOTION_MS, motionStill, useSvgLoopsPauseWhenHidden } from '@/ui/primitives/motion';
import { ASK_TICK_PATH } from '@/ui/primitives/askSpark';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import {
  diffProjectDeliveryState,
  readProjectDeliveryHeads,
  subscribeProjectDeliveryLedger,
} from '@/lib/library/projectDeliveryLedger';
import {
  projectExportReceiptStatus,
  readProjectExportActivity,
  subscribeProjectExportActivity,
  type ProjectExportReceipt,
  type ProjectExportReceiptStatus,
} from '@/lib/library/projectExportActivity';
import { withoutSameContent, type ExportWrittenNames, type LastExport } from '@/lib/library/exportRecord/exportChanged';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useExportRecord } from '@/ui/projects/export-record/useExportRecord';

import { Tooltip } from '@/ui/primitives';
import { BEFORE_COPY, BEFORE_HOLD_MS } from '@/ui/primitives/beforeCompare';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { useThrottledLiveAnnouncement, type ThrottledLiveAnnouncementOptions } from '@/ui/hooks/useThrottledLiveAnnouncement';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { GHOST, GHOST_TOGGLE, PRIMARY, SECTION_HEADING, TEXT_LINK, TINTED } from '@/ui/projects/projectButtonStyles';
import { refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { projectDeliveryDiffDocuments } from '@/ui/projects/projectDeliverableDocuments';
import { ProjectWaitingReviewMenu } from '@/ui/projects/ProjectWaitingNotice';
import type { ProjectWaitingDestination } from '@/ui/projects/projectWaitingModel';
import { CATALOGUE_BAND_COPY as COPY, RESULT_GRID_COPY } from './catalogueBandCopy';
import {
  catalogueBandFillsPrimary, catalogueBandShown, nextRunPace, runPaceLine, RUNNING_STALL_MS,
  type CatalogueDetail, type CatalogueRunSplit, type CatalogueStage, type RunPace,
} from './catalogueStage';
import { useHeldAfterSwap, useStartHeldAfterStop } from '@/ui/primitives/startHeldAfterStop';
import { useExportHeldUnderPointer } from './exportHeldUnderPointer';

const subscribeDelivery = (listener: () => void) => {
  const offActivity = subscribeProjectExportActivity(listener);
  const offLedger = subscribeProjectDeliveryLedger(listener);
  return () => { offActivity(); offLedger(); };
};

export interface CatalogueDelivery {
  readonly receipt: ProjectExportReceipt;
  readonly status: ProjectExportReceiptStatus;
  /** Photos changed or added since their last delivery; null while the ledger is unread. */
  readonly changed: readonly LibraryDocumentRef[] | null;
  /** The last export's files from this device's record; null while unread or when no export was recorded. */
  readonly record: LastExport | null;
  /** Each photo's last written file names per export directory from this device's record. */
  readonly writtenNames?: ExportWrittenNames;
  /** Photos that would come out the same as they were last written. */
  readonly sameContent?: ReadonlySet<string>;
}

/**
 * The newest export receipt for this project on this device and what changed since, read the way the old
 * delivery receipt bar read it: held and need-a-check photos are not delivered by the next export, and culled
 * rejects never exported were left out on purpose, so they never count as changed.
 */
export function useCatalogueDelivery(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  documents: readonly LibraryDocumentRef[],
  lookStates?: ReadonlyMap<string, ProjectPhotoLookState>,
): CatalogueDelivery | null {
  const receipts = useSyncExternalStore(subscribeDelivery, readProjectExportActivity, readProjectExportActivity);
  const heads = useSyncExternalStore(subscribeDelivery,
    () => readProjectDeliveryHeads(project.id, project.createdAt), () => readProjectDeliveryHeads(project.id, project.createdAt));
  const receipt = receipts.find(entry => entry.projectId === project.id && entry.projectCreatedAt === project.createdAt);
  const exportRecord = useExportRecord(project, documents);
  const changed = useMemo(() => heads ? withoutSameContent(diffProjectDeliveryState(projectDeliveryDiffDocuments(documents, lookStates, heads), heads).changedOrNew, exportRecord.sameContent) : null,
    [documents, heads, lookStates, exportRecord.sameContent]);
  // An interrupted export leaves no record of its files, so the newest record is an earlier export's.
  const record = receipt?.outcome === 'interrupted' ? null : exportRecord.last;
  const { sameContent } = exportRecord;
  const writtenNames = exportRecord.writtenNames;
  return useMemo(() => receipt ? { receipt, status: projectExportReceiptStatus(receipt), changed, record, ...(writtenNames?.size ? { writtenNames } : {}), ...(sameContent.size ? { sameContent } : {}) } : null, [changed, receipt, record, sameContent, writtenNames]);
}

// In the export review's chunk: it loads when the person asks for the list, never with the band.
const ExportRecordSheet = retryableSurface(
  () => import('@/ui/projects/batch-export-review-lazy/export-record/ExportRecordSheet'),
  'Exported Files',
  'dialog',
  { widthClass: 'w-[min(640px,calc(100vw-2rem))]', rows: 5, title: null },
);

/** A link that is part of the band's line, so it is set at the line's own size (`!` because the recipe sets a smaller one). */
export const LINE_LINK = `${TEXT_LINK} shrink-0 !text-[13px]`;

/** What "Show Files" needs: the recorded last export and the project's photos now, which name each file's photo. */
export interface CatalogueExportFiles {
  readonly last: LastExport;
  readonly documents: readonly Pick<LibraryDocumentRef, 'id' | 'title' | 'addedAt'>[];
}

/**
 * The sheet's rows: each file with its photo's name now (null once the photo has left), and the photos that were in
 * the project at that export with no file in it, never more than the record's own count (`inProject - written`).
 * When some files were handed over without a row, which photos they were is unknown, so no photo is named as left out.
 */
export function catalogueExportFileRows({ last, documents }: CatalogueExportFiles): {
  readonly files: readonly { readonly fileName: string; readonly photoName: string | null }[];
  readonly notInIt: readonly string[];
} {
  const titles = new Map(documents.map(ref => [ref.id, ref.title]));
  const written = new Set(last.files.map(file => file.photoId));
  return {
    files: last.files.map(file => ({ fileName: file.fileName, photoName: titles.get(file.photoId) ?? null })),
    notInIt: last.counts.unhashed > 0 ? [] : documents.filter(ref => ref.addedAt <= last.at && !written.has(ref.id))
      .slice(0, Math.max(0, last.counts.inProject - last.counts.written)).map(ref => ref.title),
  };
}

/** "Show Files" beside the last-export line, and the list it opens. */
function ExportFilesButton({ files }: Readonly<{ files: CatalogueExportFiles }>) {
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => open ? catalogueExportFileRows(files) : null, [files, open]);
  const { counts } = files.last;
  return <>
    <button type="button" className={LINE_LINK} data-catalogue-band-export-files="true"
      aria-haspopup="dialog" onClick={() => setOpen(true)}>{COPY.showFiles}</button>
    {open && rows ? <Suspense fallback={null}>
      <ExportRecordSheet open at={files.last.at} destination={counts.destination} outcome={counts.outcome}
        asked={counts.asked} writtenPhotos={counts.written} unhashed={counts.unhashed} files={rows.files} notInIt={rows.notInIt} onClose={() => setOpen(false)} />
    </Suspense> : null}
  </>;
}

/** Stages whose line names the last export, where "Show Files" sits beside it. */
const LAST_EXPORT_STAGES: ReadonlySet<CatalogueStage['stage']> = new Set(['delivered', 'changed-since-export']);

/** One small status dot per Details row; the waiting row carries its own dot. A stopped or failed export's row matches the band's attention glyph. */
const DETAIL_DOT: Partial<Record<CatalogueDetail, string>> = { import: 'bg-muted', 'export-run': 'bg-success', delivery: 'bg-muted' };

/** Sections whose content the band heads itself; the others bring their own heading. */
const DETAIL_HEADING_CLASS = `mb-1 ${SECTION_HEADING}`;
const DETAIL_HEADING: Partial<Record<CatalogueDetail, string>> = { 'spot-checks': COPY.spotChecksSection, away: COPY.awaySection };

/**
 * Stages that only wait for the person (results ready, a suggested look) keep a grey glyph: colour on the band means
 * work is running or something needs attention (docs/adr/0238-draft-adr-energy-outside-ask-look-runs-keep-samples-being.md). Import and export stay accent.
 */
const RESTING_STAGES: ReadonlySet<CatalogueStage['stage']> = new Set(['ready', 'no-look', 'new-photos', 'sorting', 'settled', 'delivered', 'changed-since-export']);
const CHECK_STAGES: ReadonlySet<CatalogueStage['stage']> = new Set(['settled', 'delivered']);

type GlyphTone = 'quiet' | 'active' | 'attention';

function restTone(model: CatalogueStage): GlyphTone {
  return model.tone === 'active' && RESTING_STAGES.has(model.stage) ? 'quiet' : model.tone;
}

const GLYPH_INK: Record<GlyphTone, string> = { quiet: 'var(--text-muted)', active: 'var(--accent)', attention: 'var(--warn)' };

/** The rest-state status glyph: a 1.5px ring on a 16-unit grid with one mark inside (check, centre dot or alert). */
function StatusGlyph({ tone, stage }: Readonly<{ tone: GlyphTone; stage: CatalogueStage['stage'] }>) {
  const ink = GLYPH_INK[tone];
  const stroke = { fill: 'none', stroke: ink, strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return <span aria-hidden="true" className="inline-flex shrink-0" data-catalogue-band-dot data-tone={tone}
    data-glyph={tone === 'attention' ? 'alert' : CHECK_STAGES.has(stage) ? 'check' : 'dot'}>
    <svg viewBox="0 0 16 16" width="14" height="14" focusable="false">
      <circle cx="8" cy="8" r="6.25" {...stroke} />
      {tone === 'attention' ? <path d="M8 4.75V8.5M8 11V11.01" {...stroke} />
        : CHECK_STAGES.has(stage) ? <path d={ASK_TICK_PATH} {...stroke} />
          : <circle cx="8" cy="8" r="1.75" style={{ fill: ink }} />}
    </svg>
  </span>;
}

/** A batch the band can draw: how many photos are finished of how many, and which finished ones failed. */
export interface CatalogueBatch {
  readonly done: number;
  readonly total: number;
  /** Positions (0-based) of finished photos that failed; drawn warn. */
  readonly failedAt?: readonly number[];
}

// The line groups its thousands (`countText`), so a count read back from it drops the commas.
const COUNT_IN_WORDS = /([\d,]+)\s+of\s+([\d,]+)/;
const MEASURING_IN_WORDS = /^([\d,]+)\s+drafts?\s+·\s+([\d,]+)\s+measured at full size/;
const readCount = (text: string | undefined) => Number((text ?? '').replaceAll(',', ''));
const ACTIVE_PROGRESS_STAGES: ReadonlySet<CatalogueStage['stage']> = new Set(['importing', 'exporting', 'keeping', 'running']);

function catalogueBandLiveInput(
  model: CatalogueStage,
  batch: CatalogueBatch | null,
  split: CatalogueRunSplit | null,
): ThrottledLiveAnnouncementOptions {
  if (!catalogueBandShown(model)) return { phase: 'hidden', text: '', progress: null, throttle: false };
  const checks = model.secondaryChecks;
  const line = [model.headline, model.secondary].filter(Boolean).join(' · ');
  const defaultText = checks ? model.headline : line;
  const { primary } = model;
  if (primary?.kind === 'stop' && primary.disabled) return { phase: 'running:stopping', text: defaultText, progress: null, throttle: false };
  if (primary?.kind === 'stop' && primary.pausing === true) return { phase: 'running:pausing', text: defaultText, progress: null, throttle: false };
  if (primary?.kind === 'stop-keep' && primary.settling === true) return { phase: 'keeping:settling', text: defaultText, progress: null, throttle: false };
  if (primary?.kind === 'stop-keep' && primary.disabled) return { phase: 'keeping:stopping', text: defaultText, progress: null, throttle: false };
  if (primary?.kind === 'stop-import' && primary.disabled) return { phase: 'importing:stopping', text: defaultText, progress: null, throttle: false };
  if (primary?.kind === 'stop-export' && primary.disabled) return { phase: 'exporting:stopping', text: defaultText, progress: null, throttle: false };

  if (ACTIVE_PROGRESS_STAGES.has(model.stage)) {
    const progress = split ? split.done / split.total
      : model.work?.progress != null ? model.work.progress
        : batch && batch.total > 0 ? batch.done / batch.total : null;
    // Omit ETA jitter and per-photo filenames from mid-run speech while keeping counts clear.
    const text = model.stage === 'keeping' && batch ? COPY.keeping(batch.done, batch.total)
      : model.stage === 'exporting' && batch ? COPY.runCount(batch.done, batch.total) : defaultText;
    return { phase: model.stage, text, progress, throttle: true };
  }
  if (model.stage === 'ready') {
    const measuring = MEASURING_IN_WORDS.exec(model.headline);
    if (measuring) {
      const drafts = readCount(measuring[1]), measured = readCount(measuring[2]);
      if (drafts > 0) return { phase: 'ready:measuring', text: defaultText, progress: Math.min(1, measured / drafts), throttle: true };
    }
  }
  return { phase: model.stage, text: defaultText, progress: null, throttle: false };
}
const SEGMENT_LIMIT = 16;
const TRACK_WIDTH = 160;
const TRACK_HEIGHT = 8;
/** One left-to-right sweep when a batch completes: inside the 120-320ms band. */
const SWEEP_MS = MOTION_MS.arrive;
const SETTLE_MS = 480;

/** The batch the band's own words already count ("Adding 3 of 14…"), or null when they name no count. */
export function catalogueBatchFromModel(model: CatalogueStage): CatalogueBatch | null {
  if (!['importing', 'exporting', 'keeping', 'running'].includes(model.stage)) return null;
  const match = COUNT_IN_WORDS.exec(model.headline);
  if (!match) return null;
  const done = readCount(match[1]), total = readCount(match[2]);
  return total > 0 && done >= 0 ? { done: Math.min(done, total), total } : null;
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const subscribeStill = (listener: () => void) => {
  const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION) : null;
  query?.addEventListener?.('change', listener);
  return () => { query?.removeEventListener?.('change', listener); };
};
const prefersStill = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;

/**
 * The batch to draw: the live one, and for one sweep after a batch that reached its last photo ends, a full copy
 * that the light crosses once before it leaves. Under reduced motion the track just leaves with the work.
 */
function useBatchTrack(batch: CatalogueBatch | null): { shown: CatalogueBatch | null; sweeping: boolean } {
  const still = useSyncExternalStore(subscribeStill, prefersStill, () => false);
  const [sweep, setSweep] = useState<CatalogueBatch | null>(null);
  const before = useRef<CatalogueBatch | null>(null);
  const done = batch?.done, total = batch?.total, failed = batch?.failedAt?.join(',');
  const key = batch ? `${String(done)}/${String(total)}/${failed ?? ''}` : '';
  useEffect(() => {
    const last = before.current;
    before.current = batch;
    if (batch || !last || still || last.done < last.total - 1) return undefined;
    setSweep({ ...last, done: last.total });
    const timer = window.setTimeout(() => { setSweep(null); }, SWEEP_MS + SETTLE_MS);
    return () => { window.clearTimeout(timer); };
    // `key` stands for the batch's values: the object is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key string carries the batch's values
  }, [key, still]);
  return { shown: batch ?? sweep, sweeping: !batch && sweep !== null };
}

/**
 * The slim progress track beside a batch's words: one rounded segment per photo up to 16 (finished fill in the row's
 * tone, the live one shimmers, failed are warn), else one bar with a 1px gap every 10%. Decoration only: the line
 * beside it already says the count in words. Still under reduced motion.
 */
function BatchTrack({ batch, sweeping, tone }: Readonly<{ batch: CatalogueBatch; sweeping: boolean; tone: string }>) {
  const still = useSyncExternalStore(subscribeStill, prefersStill, () => false);
  const light = useRef<HTMLSpanElement>(null);
  const mask = useId();
  useEffect(() => {
    const element = light.current;
    if (!sweeping || !element || typeof element.animate !== 'function') return;
    element.animate([{ transform: 'translateX(-100%)', opacity: 1 }, { transform: 'translateX(200%)', opacity: 1 }],
      { duration: SWEEP_MS, easing: MOTION_EASE.out, fill: 'both' });
  }, [sweeping]);
  const { done, total } = batch;
  const failed = new Set(batch.failedAt ?? []);
  const segmented = total <= SEGMENT_LIMIT;
  // The live segment shimmers only while a photo is in work; the track's timeline is held while the tab is hidden.
  const track = useRef<SVGSVGElement>(null);
  useSvgLoopsPauseWhenHidden(track, segmented && !sweeping && !still && done < total);
  const gap = 2;
  const width = (TRACK_WIDTH - gap * (total - 1)) / total;
  return <span className="inline-flex shrink-0 items-center" data-catalogue-band-batch={segmented ? 'segments' : 'bar'}>
    <span aria-hidden="true" className="relative inline-flex overflow-hidden rounded-full" data-catalogue-band-track={sweeping ? 'done' : 'live'}
      style={{ width: TRACK_WIDTH, height: TRACK_HEIGHT }}>
      <svg ref={track} viewBox={`0 0 ${String(TRACK_WIDTH)} ${String(TRACK_HEIGHT)}`} width={TRACK_WIDTH} height={TRACK_HEIGHT} focusable="false">
        {segmented ? Array.from({ length: total }, (_, index) => {
          const isFailed = index < done && failed.has(index);
          const live = index === done && !sweeping;
          const state = isFailed ? 'failed' : index < done ? 'done' : live ? 'live' : 'todo';
          // A failed photo stands a little taller than the rest, so it reads by shape as well as colour.
          return <rect key={index} x={index * (width + gap)} y={isFailed ? 0 : 1} width={width} height={isFailed ? TRACK_HEIGHT : TRACK_HEIGHT - 2} rx={3}
            data-segment={state}
            style={{ fill: state === 'failed' ? 'var(--warn)' : state === 'done' || live ? tone : 'var(--control-track)',
              opacity: live ? 0.45 : 1, transition: 'fill var(--mo-swap) var(--ease-out)' }}>
            {live && !still ? <animate attributeName="opacity" values="0.3;0.9;0.3" dur={`${String(MOTION_MS.tempo / 2)}ms`} repeatCount="indefinite" /> : null}
          </rect>;
        }) : <>
          <defs>
            <mask id={mask}>
              <rect x={0} y={0} width={TRACK_WIDTH} height={TRACK_HEIGHT} fill="white" />
              {Array.from({ length: 9 }, (_, tick) => <rect key={tick} x={((tick + 1) / 10) * TRACK_WIDTH - 0.5} y={0} width={1} height={TRACK_HEIGHT}
                data-tick="true" fill="black" />)}
            </mask>
          </defs>
          <g mask={`url(#${mask})`}>
            <rect x={0} y={0} width={TRACK_WIDTH} height={TRACK_HEIGHT} rx={TRACK_HEIGHT / 2} style={{ fill: 'var(--control-track)' }} />
            {/* Full width, slid left by what remains, as `ProgressFill` is; the frame clips it. */}
            <rect x={0} y={0} width={TRACK_WIDTH} height={TRACK_HEIGHT} rx={TRACK_HEIGHT / 2} data-segment="fill"
              style={{ transform: `translateX(${String((done / total - 1) * TRACK_WIDTH)}px)`, fill: tone, transition: 'transform var(--motion-base) var(--ease-out)' }} />
            {[...failed].filter(at => at < total).map(at => <rect key={at} x={(at / total) * TRACK_WIDTH} y={0} width={2} height={TRACK_HEIGHT} data-segment="failed" style={{ fill: 'var(--warn)' }} />)}
          </g>
        </>}
      </svg>
      {sweeping ? <span ref={light} data-catalogue-band-sweep="true" className="pointer-events-none absolute inset-y-0 left-0 w-1/2"
        style={{ background: 'linear-gradient(90deg, transparent, color-mix(in srgb, white 70%, transparent), transparent)', transform: still ? 'translateX(200%)' : undefined }} /> : null}
    </span>
  </span>;
}

const SPLIT_PARTS = [
  { key: 'ready', className: 'bg-success' },
  { key: 'held', className: 'bg-warn' },
  { key: 'settled', className: 'bg-muted' },
  { key: 'todo', className: '' },
] as const;

/**
 * A live run's one bar: ready, need you, otherwise finished, and still to come, each as wide as its share. All four
 * parts are always there so a share that starts at nothing grows in instead of appearing. Decoration only: the line
 * beside it says the counts in words. Under reduced motion the shares jump.
 */
function RunSplitTrack({ split }: Readonly<{ split: CatalogueRunSplit }>) {
  const still = useSyncExternalStore(subscribeStill, prefersStill, () => false);
  const counts = { ready: split.ready, held: split.held, settled: Math.max(0, split.done - split.ready - split.held), todo: Math.max(0, split.total - split.done) };
  return <span aria-hidden="true" className="inline-flex shrink-0 overflow-hidden rounded-full" data-catalogue-band-split="true"
    style={{ width: TRACK_WIDTH, height: TRACK_HEIGHT }}>
    {SPLIT_PARTS.map(part => <span key={part.key} className={`h-full min-w-0 ${part.className}`} data-split-part={part.key} data-split-count={counts[part.key]}
      style={{ flexGrow: counts[part.key], flexBasis: 0, background: part.key === 'todo' ? 'var(--control-track)' : undefined,
        transition: still ? 'none' : 'flex-grow var(--motion-base) var(--ease-out)' }} />)}
  </span>;
}

/**
 * The pace beside a live run's count, measured from the counts the band is handed: empty until there is a number
 * (no sentence about working one out), and empty again once no run is live.
 */
function useRunPaceLine(split: CatalogueRunSplit | undefined, stopping: boolean): string {
  const done = split && split.total > 0 ? split.done : null;
  const [pace, setPace] = useState<RunPace | null>(null);
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    if (done === null) { setPace(null); return undefined; }
    setPace(current => nextRunPace(current, done, Date.now()));
    if (done === 0) return undefined;
    const timer = window.setTimeout(() => { setStalled(true); }, RUNNING_STALL_MS);
    return () => { window.clearTimeout(timer); };
  }, [done]);
  return split && done !== null && !stopping ? runPaceLine(pace, done, split.total, stalled) : '';
}

export interface CatalogueBandHandlers {
  readonly onOpenWaiting: (destination: ProjectWaitingDestination, opener: HTMLButtonElement) => void;
  readonly onStopImport: () => void;
  readonly onStopExport: () => void;
  readonly onExport: () => void;
  readonly onExportChanged: () => void;
  /** Retries only the remaining failed/skipped photos from a partial or stopped export. */
  readonly onRetryExport?: () => void;
  readonly onDismissNewPhotos: () => void;
  /**
   * Keep All Ready for one finished run, from the band. Absent where the page cannot keep. `count` is the number the
   * pressed button names, so the page keeps exactly that many whichever Keep was pressed.
   */
  readonly onKeepReady?: (jobId: string, opener: HTMLButtonElement, count: number) => void;
  readonly onStopKeep?: () => void;
  /**
   * Pauses the live Look run without cancelling it so the person can resume later.
   */
  readonly onPauseRun?: (jobId: string, opener: HTMLButtonElement) => void;
  /**
   * Stops the live Look run the way Review's own control does. Without it the band keeps the old View button, which
   * opens the run in Review.
   */
  readonly onStopRun?: (jobId: string, opener: HTMLButtonElement) => void;
  /** Brings back the suggested look after Not Now. */
  readonly onShowProposal?: () => void;
  /** Opens the Looks dialog: the page passes the header Looks… button's own click handler. */
  readonly onOpenLooks?: () => void;
  /** Exports with the remembered settings, no dialog; offered only with `quickExport`. */
  readonly onQuickExport?: () => void;
  /** Opens the ready results not yet looked at, after a spot check was changed. */
  readonly onLookThrough?: (jobId: string, opener: HTMLButtonElement) => void;
}

/**
 * The grid-wide Before: while it is held the whole grid shows its originals, the same gesture as the result bar on one
 * photo. `held` is the page's state (the B key holds it too), so the button reads pressed either way.
 */
export interface CatalogueBefore {
  readonly held: boolean;
  readonly onHold: (held: boolean) => void;
}

/** A press shorter than this is a click: Before stays on until the next click. Longer is a hold, released on lift. */
export const BEFORE_CLICK_MS = BEFORE_HOLD_MS;

/**
 * Before answers both gestures. A click turns the originals on and the next click turns them off (a click used to
 * show them for the length of the click, which read as no response). A longer press is a hold: on while down, off
 * on lift, leave or cancel. Space and Enter do the same as the pointer.
 */
export function CatalogueBeforeButton({ before }: Readonly<{ before: CatalogueBefore }>) {
  const { held, onHold } = before;
  // `latched` is a click's Before; it only counts while the page still holds Before (B's release or a blurred window ends it).
  const press = useRef({ at: 0, latched: false, down: false });
  const down = () => {
    const state = press.current;
    state.down = true;
    if (state.latched && held) { state.latched = false; state.at = Number.NEGATIVE_INFINITY; onHold(false); return; }
    state.latched = false;
    state.at = performance.now();
    onHold(true);
  };
  const up = () => {
    const state = press.current;
    if (!state.down) return;
    state.down = false;
    if (state.at === Number.NEGATIVE_INFINITY) return;
    if (performance.now() - state.at < BEFORE_CLICK_MS) { state.latched = true; return; }
    onHold(false);
  };
  const drop = () => {
    const state = press.current;
    if (!state.down) return;
    state.down = false;
    if (state.at !== Number.NEGATIVE_INFINITY) onHold(false);
  };
  return <Tooltip content={held ? BEFORE_COPY.backTip : RESULT_GRID_COPY.beforeHint} side="top">
    <button type="button" className={GHOST_TOGGLE} aria-pressed={held} data-catalogue-band-before="true"
      onPointerDown={event => { if (event.button === 0) down(); }}
      onPointerUp={up} onPointerLeave={drop} onPointerCancel={drop}
      onBlur={drop}
      onKeyDown={event => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); down(); } }}
      onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') up(); }}>{RESULT_GRID_COPY.before}</button>
  </Tooltip>;
}

/** The band's one-click export: how many photos one click exports and the remembered settings it uses. */
export interface CatalogueQuickExport {
  readonly count: number;
  readonly summary: string;
  /** Of `count`, the photos with no kept look: the button's hint and name say the split. */
  readonly withoutLook?: number;
  /** Every photo of `withoutLook` is unedited and the Export is a plain one, so the split may call them originals. */
  readonly asOriginals?: boolean;
}

/** Quiet link beside the changed-since-export line to narrow the grid to those photos and toggle back. */
export interface CatalogueShowChanged {
  readonly active: boolean;
  readonly onToggle: () => void;
}

/** How long an inline status notice stays visible before fading out (or removing under reduced motion). */
export const CATALOGUE_NOTICE_HOLD_MS = 4000;
/** Fade-out duration matching the design system's `--motion-fast` exit token. */
export const CATALOGUE_NOTICE_FADE_MS = MOTION_MS.exit;

/**
 * Short polite notice (e.g. after Undo) inside the status line's own row, right-aligned before the controls.
 * Fades out after ~4 s (or removes immediately at 4 s under `prefers-reduced-motion: reduce`), truncates with an
 * ellipsis on narrow rows without wrapping, and renders nothing when empty so no gap is reserved.
 */
export function CatalogueInlineNotice({
  notice,
  noticeKey = 0,
  onDone,
  srOnly = false,
  wide = false,
}: Readonly<{
  notice?: string | null;
  noticeKey?: number;
  /** A bar with a short line of its own, which can give a whole sentence its room. */
  wide?: boolean;
  onDone?: () => void;
  /** Screen-reader-only fallback when the status band itself is unmounted (e.g. Look proposal showing). */
  srOnly?: boolean;
}>) {
  const token = notice ? `${String(noticeKey)}:${notice}` : null;
  const [phase, setPhase] = useState<{ readonly token: string; readonly state: 'shown' | 'fading' | 'gone' } | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!token) return undefined;
    let fadeTimer: number | undefined;
    const holdTimer = window.setTimeout(() => {
      if (srOnly || motionStill()) {
        setPhase({ token, state: 'gone' });
        onDoneRef.current?.();
        return;
      }
      setPhase({ token, state: 'fading' });
      fadeTimer = window.setTimeout(() => {
        setPhase({ token, state: 'gone' });
        onDoneRef.current?.();
      }, CATALOGUE_NOTICE_FADE_MS);
    }, CATALOGUE_NOTICE_HOLD_MS);
    return () => {
      window.clearTimeout(holdTimer);
      if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
    };
  }, [token, srOnly]);

  // Synchronous derivation: early clear (`notice` -> null) unmounts on the same render, and a new `noticeKey` resets immediately.
  const current = !token ? 'gone' : phase?.token === token ? phase.state : 'shown';
  if (!notice || current === 'gone') return null;

  if (srOnly) {
    return (
      <span aria-atomic="true" aria-live="polite" className="sr-only" data-catalogue-band-notice="sr-only">
        {notice}
      </span>
    );
  }

  return (
    <span
      aria-atomic="true"
      aria-live="polite"
      className={`min-w-0 ${wide ? 'max-w-[75%]' : 'max-w-[45%]'} shrink truncate text-right text-[12px] text-secondary transition-opacity duration-[var(--motion-fast)] ease-in motion-reduce:transition-none ${current === 'fading' ? 'opacity-0' : 'opacity-100'}`}
      data-catalogue-band-notice={current}
      title={notice}
    >
      {notice}
    </span>
  );
}

/**
 * The one band between a project's toolbar and its photos: a dot, one line saying where the catalogue stands,
 * and its one next step on the right. Everything the old stacked strips carried stays one click away in Details.
 */
export function CatalogueBand({ model, details, primaryDisabledReason = null, quickExport = null, batch: batchOverride, before = null, below = null, exportFiles = null, showChanged = null, notice = null, noticeKey = 0, onNoticeDone, handlers }: {
  readonly model: CatalogueStage;
  /** The content for each Details section the model names; a section without content is left out. */
  readonly details: Partial<Record<CatalogueDetail, ReactNode>>;
  /** Why the export actions are held (busy, editor not ready), or null when they are live; shown as tooltip and in the name. */
  readonly primaryDisabledReason?: string | null;
  /**
   * Set once the remembered export settings are read: Export and Export Changed then export in one click, and
   * Change… beside them opens the dialog the band's export opened before. A failed export keeps the dialog.
   */
  readonly quickExport?: CatalogueQuickExport | null;
  /** The batch to draw when the page knows more than the words (failed photos); else it is read from the band's own count. */
  readonly batch?: CatalogueBatch | null;
  /** Set while a run's results are on the grid: the Before hold beside the band's Keep. */
  readonly before?: CatalogueBefore | null;
  /** Lines the page mounts under the band's row, inside the same panel (questions and notes from work done away from the window). */
  readonly below?: ReactNode;
  /** The recorded last export, once read: "Show Files" beside the last-export line opens its list. */
  readonly exportFiles?: CatalogueExportFiles | null;
  /** Quiet "Show Changed" / "Show All" toggle beside the changed-since-export line. */
  readonly showChanged?: CatalogueShowChanged | null;
  /** Short polite notice (e.g. after Undo), right-aligned before the controls; fades out after ~4 s. */
  readonly notice?: string | null;
  /** Monotonic key so repeated notices with identical text restart the 4 s timer. */
  readonly noticeKey?: number;
  /** Called once the notice finishes fading out (or at 4 s under reduced motion). */
  readonly onNoticeDone?: () => void;
  readonly handlers: CatalogueBandHandlers;
}) {
  const parsed = useMemo(() => catalogueBatchFromModel(model), [model.stage, model.headline]); // eslint-disable-line react-hooks/exhaustive-deps -- the count comes from these two fields only
  const batchKey = batchOverride ? `${String(batchOverride.done)}/${String(batchOverride.total)}/${batchOverride.failedAt?.join(',') ?? ''}` : '';
  const batch = useMemo(() => batchOverride ?? parsed, [batchKey, parsed]); // eslint-disable-line react-hooks/exhaustive-deps -- batchKey stands for the override's values
  // A live run draws its split instead of the plain count track.
  const split = model.split && model.split.total > 0 ? model.split : null;
  const paceLine = useRunPaceLine(model.split, model.primary?.kind === 'stop' && (model.primary.disabled || model.primary.pausing === true));
  const track = useBatchTrack(split ? null : batch);
  // The sweep after a batch outlives its model, so the tone is kept from the last live render.
  const trackTone = useRef('var(--accent)');
  if (batch && !split) trackTone.current = model.work ? 'var(--ask)' : 'var(--accent)';
  const exportHeld = useExportHeldUnderPointer(model.primary?.kind);
  const stopShown = model.primary?.kind === 'stop-export' || model.primary?.kind === 'stop-import' || model.primary?.kind === 'stop';
  const heldAfterStop = useStartHeldAfterStop(stopShown);
  const exportIsHeld = exportHeld.held || heldAfterStop;
  // Keep arrives where Stop was: a late press on Stop must not keep. Stop is never held.
  const swapHeld = useHeldAfterSwap(model.primary?.kind ?? null);
  // The primary button keeps its element across stages, so focus on Stop would become focus on Export: it goes to the
  // control that took Stop's seat instead, which only opens the dialog.
  const seats = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!heldAfterStop || !document.activeElement?.matches('[data-catalogue-band-primary]') || !seats.current?.contains(document.activeElement)) return;
    seats.current.querySelector<HTMLElement>('[data-catalogue-band-export-change]')?.focus();
  }, [heldAfterStop]);
  const liveAnnouncement = useThrottledLiveAnnouncement(catalogueBandLiveInput(model, batch, split));
  // Beside the band and mounted without it: a live region that arrives together with its words is often not read, and
  // the band arrives with "a run started". Both returns are a pair, so React keeps this one element.
  const spokenLine = <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">{liveAnnouncement}</span>;
  if (!catalogueBandShown(model)) return <>{null}{spokenLine}</>;
  const { primary } = model;
  const sections = model.details.filter(key => details[key] != null);
  // A page that wires no stop keeps the way into Review the running band had.
  const runView = primary?.kind === 'stop' && !handlers.onStopRun ? primary.view : null;
  const waitingDestination = primary?.kind === 'waiting' ? primary.waiting.destination
    : primary?.kind === 'keep-ready' ? primary.review.destination : primary?.kind === 'look-through' ? primary.keep.review.destination : primary?.kind === 'stop' ? primary.view.destination : null;
  const isNewPhotos = waitingDestination?.kind === 'new-photos';
  const exportKind = primary?.kind === 'export' || primary?.kind === 'export-changed';
  const disabled = primary?.kind === 'stop' ? primary.disabled && !runView
    : primary?.kind === 'stop-import' || primary?.kind === 'stop-export' ? primary.disabled
    : primary?.kind === 'stop-keep' ? primary.disabled && !primary.settling : (exportKind || primary?.kind === 'keep-ready' || primary?.kind === 'look-through') && primaryDisabledReason !== null;
  const primaryDisabled = primaryDisabledReason !== null;
  // Refused, never natively disabled: Stop is pressed from the keyboard, and a native one would drop focus to the page
  // while it stops. A settling Keep's Stop stays for the same reason: Export arrives in its seat.
  const refused = disabled || (exportKind && exportIsHeld) || (primary?.kind === 'stop-keep' && primary.settling === true) || (primary?.kind === 'keep-ready' && swapHeld);
  const stopKind = primary?.kind === 'stop' || primary?.kind === 'stop-import' || primary?.kind === 'stop-export' || primary?.kind === 'stop-keep';
  // The page holds export and keep while it is busy; say why, in the tooltip and the name.
  const heldReason = !stopKind && disabled ? primaryDisabledReason : null;
  const checks = model.secondaryChecks;
  const filesShown = exportFiles && LAST_EXPORT_STAGES.has(model.stage) ? exportFiles : null;
  const showChangedShown = showChanged && model.stage === 'changed-since-export' ? showChanged : null;
  const lineLinks = Boolean(checks || filesShown || showChangedShown);
  // Beside the suggested look the band has no headline, only a note or a follow-up.
  const line = [model.headline, model.secondary].filter(Boolean).join(' · ');
  const quick = exportKind && quickExport && quickExport.count > 0 && model.stage !== 'export-problem' && handlers.onQuickExport
    ? quickExport : null;
  // The filled style follows the one rule the header shares, so the page never shows two filled primaries.
  const fill = catalogueBandFillsPrimary(model) ? PRIMARY : TINTED;
  const exportsRemaining = primary?.kind === 'export' && primary.retryRemaining === true && handlers.onRetryExport !== undefined;
  const quickAgain = model.stage === 'delivered';
  const quickLabel = !quick ? null : primary?.kind === 'export-changed' ? COPY.exportChangedNow(quick.count)
    : quickAgain ? COPY.exportAgainNow : COPY.exportNow(quick.count);

  // An Export that sends photos without the look beside the kept ones says so in its hint and name ("5 kept and 1
  // original", or "without the look" when one has edits of its own or the Export is Export Changed).
  const quickSplit = quick && quick.withoutLook && quick.withoutLook > 0 && quick.withoutLook < quick.count
    ? COPY.exportSplit(quick.count - quick.withoutLook, quick.withoutLook, quick.asOriginals === true) : null;
  const button = primary && quick && quickLabel ? <Tooltip content={primaryDisabledReason ?? quickSplit} open={primaryDisabledReason === null && quickSplit === null ? false : undefined} side="top"><button type="button" className={fill}
    aria-label={refusedProjectControlName(COPY.exportNowLabel(quickLabel, quickSplit ? `${quickSplit} · ${quick.summary}` : quick.summary), primaryDisabledReason)}
    data-catalogue-band-primary={primary.kind}
    data-catalogue-band-quick-export="true"
    {...busyRefusal(primaryDisabled || exportIsHeld, () => handlers.onQuickExport?.())}>{quickLabel}</button></Tooltip>
    // The tooltip is for the reason a held button gives; with none it would only repeat the label under the pointer.
    : primary ? <Tooltip content={heldReason} open={heldReason === null ? false : undefined} side="top"><button type="button" className={fill}
    aria-label={refusedProjectControlName(primary.kind === 'export-changed' ? primary.ariaLabel : runView ? PROJECT_CARD_COPY.viewWaiting : primary.label, heldReason)}
    data-catalogue-band-primary={runView ? 'waiting' : primary.kind}
    data-catalogue-band-retry-export={primary.kind === 'export' && primary.retryRemaining ? 'true' : undefined}
    data-project-method-review-open={(primary.kind === 'waiting' || runView) && waitingDestination?.kind === 'review' ? 'true' : undefined}
    data-project-export-changed={primary.kind === 'export-changed' ? 'true' : undefined}
    data-ingest-stop={primary.kind === 'stop-import' ? 'true' : undefined}
    // The Keep button's quiet hint is a native tooltip: the Radix one is kept for the reason a held button gives.
    title={primary.kind === 'stop-import' ? primary.title : primary.kind === 'keep-ready' ? primary.hint : undefined}
    aria-disabled={refused ? 'true' : undefined}
    onClick={primary.kind === 'waiting' && primary.waiting.reviewBatches ? undefined : event => {
      if (refused) { event.preventDefault(); return; }
      switch (primary.kind) {
        case 'waiting': handlers.onOpenWaiting(primary.waiting.destination, event.currentTarget); return;
        case 'stop-import': handlers.onStopImport(); return;
        case 'stop-export': handlers.onStopExport(); return;
        case 'export':
          if (primary.retryRemaining && handlers.onRetryExport) handlers.onRetryExport();
          else handlers.onExport();
          return;
        case 'export-changed': handlers.onExportChanged(); return;
        case 'keep-ready': handlers.onKeepReady?.(primary.jobId, event.currentTarget, primary.count); return;
        case 'stop-keep': handlers.onStopKeep?.(); return;
        case 'stop':
          if (runView) handlers.onOpenWaiting(runView.destination, event.currentTarget);
          else handlers.onStopRun?.(primary.jobId, event.currentTarget);
          return;
        case 'show-proposal': handlers.onShowProposal?.(); return;
        case 'open-looks': handlers.onOpenLooks?.(); return;
        case 'look-through': handlers.onLookThrough?.(primary.jobId, event.currentTarget); return;
      }
    }}>{runView ? PROJECT_CARD_COPY.viewWaiting : primary.label}</button></Tooltip> : null;
  // Quiet Pause control beside Stop during a live run when the host wires onPauseRun.
  const pauseButton = primary?.kind === 'stop' && !runView && handlers.onPauseRun ? (
    <button
      type="button"
      className={GHOST}
      data-catalogue-band-pause-run="true"
      {...busyRefusal(primary.disabled || primary.pausing === true, event => handlers.onPauseRun?.(primary.jobId, event.currentTarget))}
    >
      <SteadyLabel busy={primary.pausing} rest={COPY.pauseRun} working={COPY.pausingRun} />
    </button>
  ) : null;
  // After a changed spot check Keep is still one press away, beside Look Through the Rest and quieter than it.
  const keepSecond = primary?.kind === 'look-through' ? <Tooltip content={heldReason} open={heldReason === null ? false : undefined} side="top"><button type="button" className={TINTED}
    aria-label={refusedProjectControlName(primary.keep.label, heldReason)} data-catalogue-band-keep-second="true" title={primary.keep.hint}
    {...busyRefusal(disabled || swapHeld, event => handlers.onKeepReady?.(primary.jobId, event.currentTarget, primary.keep.count))}>{primary.keep.label}</button></Tooltip> : null;

  const row = <>
      {model.work ? <span className="inline-flex shrink-0" data-catalogue-band-dot="work">
        <EnergyMark view={energyView(model.stage === 'keeping' ? 'keeping' : 'working', model.work.progress)} ask={false} />
      </span> : <StatusGlyph tone={restTone(model)} stage={model.stage} />}
      {split ? <RunSplitTrack split={split} />
        : track.shown ? <BatchTrack batch={track.shown} sweeping={track.sweeping} tone={trackTone.current} /> : null}
      <p className={`min-w-0 truncate${lineLinks ? '' : ' flex-1'}`} title={line}
        data-ingest-progress={model.stage === 'importing' ? 'true' : undefined}>
        {model.headline ? <span>{model.headline}</span> : null}
        {model.secondary && !checks ? <span className="text-secondary">{model.headline ? ' · ' : ''}{model.secondary}</span> : null}
      </p>
      {showChangedShown ? <>
        <span aria-hidden="true" className="-mx-1 text-secondary">·</span>
        <button type="button" className={LINE_LINK}
          aria-pressed={showChangedShown.active}
          data-catalogue-band-show-changed={showChangedShown.active ? 'active' : 'true'}
          onClick={showChangedShown.onToggle}>{showChangedShown.active ? COPY.showAll : COPY.showChanged}</button>
      </> : null}
      {filesShown ? <>
        <span aria-hidden="true" className="-mx-1 text-secondary">·</span>
        <ExportFilesButton files={filesShown} />
      </> : null}
      {(showChangedShown || filesShown) && !checks ? <span className="flex-1" /> : null}
      {/* Photos needing a check are one click from the line that names them; the strip opens under the band. */}
      {checks ? <>
        {model.headline ? <span aria-hidden="true" className="-mx-1 text-secondary">·</span> : null}
        <button type="button" aria-label={COPY.openChecks(checks.label)} className={LINE_LINK}
          data-catalogue-band-checks="true"
          onClick={event => handlers.onOpenWaiting(checks.destination, event.currentTarget)}>{checks.label}</button>
        <span className="flex-1" />
      </> : null}
      {/* Outside the announced line: a pace that changes every photo would be read out every photo. */}
      {paceLine ? <span className="hidden min-w-0 shrink truncate text-[12px] tabular-nums text-secondary min-[900px]:inline" data-catalogue-band-pace="true"
        title={paceLine}>{paceLine}</span> : null}
      <CatalogueInlineNotice notice={notice} noticeKey={noticeKey} onDone={onNoticeDone} />
      <span ref={seats} className="flex shrink-0 items-center gap-1" onPointerEnter={exportHeld.enter} onPointerLeave={exportHeld.leave}>
        {isNewPhotos && waitingDestination.kind === 'new-photos' ? <Tooltip content={waitingDestination.arrivals ? PROJECT_CARD_COPY.dismissNewPhotos : PROJECT_CARD_COPY.dismissPhotosToTry} side="top"><button type="button"
          aria-label={waitingDestination.arrivals ? PROJECT_CARD_COPY.dismissNewPhotos : PROJECT_CARD_COPY.dismissPhotosToTry}
          className="focus-ring grid size-7 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:size-11"
          onClick={handlers.onDismissNewPhotos}><X aria-hidden="true" className="size-3.5" /></button></Tooltip> : null}
        {quick ? (
          <span className="hidden min-w-0 truncate pl-1 text-[12px] text-secondary min-[1100px]:inline" data-catalogue-band-export-summary="true"
            title={quick.summary}>{quick.summary}</span>
        ) : null}
        {before ? <CatalogueBeforeButton before={before} /> : null}
        {pauseButton}
        {button && primary?.kind === 'waiting' && primary.waiting.reviewBatches
          ? <ProjectWaitingReviewMenu batches={primary.waiting.reviewBatches} onOpen={handlers.onOpenWaiting}>{button}</ProjectWaitingReviewMenu>
          : button}
        {keepSecond}
        {/* After the export that starts at once, and no narrower than Stop Export: when an export or an import ends, this
            is what lands under a press aimed at Stop, and it only opens the dialog. */}
        {quick || exportsRemaining ? <Tooltip content={primaryDisabledReason ?? (quick ? COPY.exportChangeLabel : null)} open={quick || primaryDisabledReason !== null ? undefined : false} side="top">
          <button type="button" aria-label={refusedProjectControlName(quick ? COPY.exportChangeLabel : COPY.exportPhotos, primaryDisabledReason)} className={`${GHOST} min-w-24`}
            data-catalogue-band-export-change="true"
            {...busyRefusal(primaryDisabled, primary?.kind === 'export-changed' ? handlers.onExportChanged : handlers.onExport)}>{quick ? COPY.exportChange : COPY.exportPhotos}</button>
        </Tooltip> : null}
        {/* Details keeps the last seat: the controls before it change with the stage (Keep, Before, an export and its
            settings), so a press aimed at Details never lands on whatever took its place. */}
        {sections.length > 0 ? <Popover.Root>
          <Popover.Trigger asChild>
            <button aria-label={COPY.detailsLabel} className={`${GHOST} gap-1`} data-catalogue-band-details="true" type="button">
              {COPY.details}
              <ChevronDown aria-hidden="true" className="size-3.5" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="end" sideOffset={4} collisionPadding={12}
              aria-label={COPY.detailsLabel}
              className="z-dialog max-h-[min(480px,var(--radix-popover-content-available-height))] w-[min(460px,calc(100vw-24px))] origin-[var(--radix-popover-content-transform-origin)] overflow-auto rounded-floating border border-hairline bg-elevated py-1 text-[12px] text-primary floating-material shadow-floating data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
              data-catalogue-band-details-panel="true">
              {sections.map(key => <div key={key} className="flex items-start gap-2 px-3 py-2" data-catalogue-band-detail={key}>
                {DETAIL_DOT[key] ? <span aria-hidden="true" data-detail-dot={key} className={`mt-1.5 size-2 shrink-0 rounded-full ${key === 'export-run' && model.stage === 'export-problem' ? 'bg-warn' : DETAIL_DOT[key]}`} /> : null}
                <div className="min-w-0 flex-1" data-detail-body>
                  {DETAIL_HEADING[key] ? <h3 className={DETAIL_HEADING_CLASS}>{DETAIL_HEADING[key]}</h3> : null}
                  {details[key]}
                </div>
              </div>)}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root> : null}
      </span>
  </>;
  // Lines the page mounts under the row (away work's questions and notes) share the band's panel; without them the band is the one row.
  const column = below != null;
  return <>
    <section aria-label={`${COPY.region}: ${line}`} tabIndex={-1}
      className={column ? 'focus-ring mt-2 flex w-full min-w-0 flex-col rounded-panel bg-panel text-[13px] text-primary'
        : 'focus-ring mt-2 flex min-h-9 w-full min-w-0 items-center gap-2 rounded-panel bg-panel pl-3 pr-1 text-[13px] text-primary'}
      data-catalogue-band={model.stage}
      data-project-method-band="true"
      data-project-waiting={waitingDestination ? '' : undefined}
      data-project-new-photos={isNewPhotos ? '' : undefined}>
      {column ? <>
        <div className="flex min-h-9 w-full min-w-0 items-center gap-2 pl-3 pr-1">{row}</div>
        <div data-catalogue-band-below="true" className="mo-reveal flex min-w-0 flex-col gap-1 pb-2 pl-3 pr-1">{below}</div>
      </> : row}
    </section>
    {spokenLine}
  </>;
}
