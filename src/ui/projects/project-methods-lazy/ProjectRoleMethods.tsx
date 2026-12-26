import { Suspense, forwardRef, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Checkbox, Select, Tooltip } from '@/ui/primitives';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { ChevronRight, CircleCheck, CirclePause, Download, ExternalLink, FolderDown, GalleryThumbnails, Info, Play, Scan, ScanSearch, TriangleAlert, Type, User, X, type LucideIcon, type LucideProps } from 'lucide-react';
import { askGlyphStrokeWidth } from '@/ui/primitives/askSpark';
import { downloadBlob, saveTextFile, uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { readBlobAiMark } from '@/lib/export/blobAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { countNoun } from '@/lib/shell/copyFormat';
import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { aiMarkChoice } from '@/lib/layer/aiMark';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { projectDocumentAiMark } from '@/lib/library/projectDocuments';
import { projectRoleReviewQueue, readMethodReviewQueue, type MethodReviewQueue } from '@/lib/automation/generalImage/methodEscalation';
import type * as RoleMethodLibrary from '@/lib/automation/generalImage/projectRoleMethodLibrary';
import type * as RoleMethodMemory from '@/lib/automation/generalImage/projectRoleMethodMemory';
import type * as RoleBatch from '@/lib/automation/generalImage/projectRoleBatch';
import type * as RoleSynthesis from '@/lib/automation/generalImage/projectMethodSynthesis';
import type * as RecordedPrograms from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import type * as RecordedRoute from '@/ui/projects/recorded-lazy/projectRunAutomationRoute';
import type * as RecordedReplayPlan from '@/lib/automation/recorded/recordedReplayPlan';
import type * as RecordedWholePhoto from '@/lib/automation/recorded/recordedWholePhoto';
import type * as RecordedProjectRun from '@/lib/automation/recorded/recordedProjectRun';
import type { RecordedProjectPhotoReaderV1, RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';
import { RECORDED_HOLD_REASON_COPY, recordedFontMissingSentenceV1, recordedKeptSizeCopyV1, type RecordedHoldReasonKeyV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import { ProjectRunAutomationRefusal, StepRailV1 } from '@/ui/projects/recorded-lazy/ProjectRunAutomationPicker';
import {
  PROJECT_RUN_AUTOMATION_COPY as RUN_COPY, PROJECT_RUN_RAIL_COPY, PROJECT_RUN_SHORT_COPY as SHORT, projectRunRailV1, type ProjectRunRailKeyV1,
} from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';
import type { ProjectRoleBatchRow, ProjectRolePhotoReader } from '@/lib/automation/generalImage/projectRoleBatch';
import type { ProjectRoleMethod, ProjectRolePhoto } from '@/lib/automation/generalImage/projectMethodSynthesis';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodSourceReader } from './projectMethodFlow';
import {
  canEncodeRoleThumbnailOffscreen,
  computeRoleWindowSlice,
  createRoleThumbnailPool,
  downscaleRoleThumbnail,
  encodeDownscaledRoleThumbnail,
  encodeRoleThumbnail,
  encodeRoleThumbnailSyncFallback,
  observeRoleScrollContainer,
  type RoleThumbnailPixels,
  type RoleThumbnailPool,
} from './projectRoleThumbnails';
import type { RunResultPair } from './ProjectRunResultInspector';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';
import { recordedAutoPickV1 } from './recordedMethodMatch';
import { PROJECT_METHODS_COPY } from './projectMethodsCopy';
import { PRIMARY as KIT_PRIMARY } from './projectMethodsStyles';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { motionStill } from '@/ui/primitives/motion';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useStartHeldAfterStop } from '@/ui/primitives/startHeldAfterStop';

/**
 * The project run's people check on one photo's working frame, delegated to the subject-cutout worker
 * so LiteRT selfie inference never blocks the main thread. A face, or a body outline covering a large
 * share of the frame, is 'detected'; throws when the worker or model cannot run (fail-closed).
 */
async function checkPeople(
  source: { width: number; height: number; rgba: Uint8Array },
  signal?: AbortSignal,
): Promise<'detected' | 'clear'> {
  const { runPeopleCheckWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  const working = localMethodWorkingSource(source);
  return runPeopleCheckWorker(
    {
      width: working.width,
      height: working.height,
      rgba: new Uint8Array(working.data.buffer, working.data.byteOffset, working.data.byteLength),
    },
    signal ?? new AbortController().signal,
  );
}

interface Sample {
  readonly before: string | null;
  readonly after: string | null;
  readonly photo: ProjectRolePhoto;
}

interface RowThumbs { readonly before: string | null; readonly after: string | null }

/**
 * Encodes before/after thumbnails for one finished batch row. When `OffscreenCanvas` is available,
 * downscales immediately (so full-resolution rasters are dropped right away) and encodes WebP blobs
 * off the main thread into tracked object URLs; falls back to synchronous PNG data URLs in jsdom.
 */
function scheduleRowThumbs<Row extends object>(
  map: WeakMap<Row, RowThumbs>,
  pool: RoleThumbnailPool,
  row: Row,
  beforePixels: RoleThumbnailPixels | null,
  afterPixels: RoleThumbnailPixels | null,
  notify: () => void,
): void {
  if (!canEncodeRoleThumbnailOffscreen()) {
    map.set(row, {
      before: encodeRoleThumbnailSyncFallback(beforePixels),
      after: encodeRoleThumbnailSyncFallback(afterPixels),
    });
    return;
  }
  const generation = pool.generation();
  const beforeScaled = downscaleRoleThumbnail(beforePixels);
  const afterScaled = downscaleRoleThumbnail(afterPixels);
  void Promise.all([
    encodeDownscaledRoleThumbnail(beforeScaled),
    encodeDownscaledRoleThumbnail(afterScaled),
  ]).then(([rawBefore, rawAfter]) => {
    const before = pool.track(rawBefore, generation);
    const after = pool.track(rawAfter, generation);
    if (pool.generation() !== generation) {
      pool.revoke(before);
      pool.revoke(after);
      return;
    }
    map.set(row, { before, after });
    notify();
  });
}

const SamplePhotoCheckbox = memo(function SamplePhotoCheckbox({
  id,
  title,
  thumbnail,
  checked,
  disabled,
  onToggle,
}: {
  readonly id: string;
  readonly title: string;
  readonly thumbnail: string | null | undefined;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onToggle: (id: string, checked: boolean) => void;
}) {
  return <Checkbox
    className="min-w-0"
    rowClassName="h-16 min-w-0 px-1 text-[12px]"
    checked={checked}
    disabled={disabled}
    onChange={event => onToggle(id, event.target.checked)}
    label={<span className="flex min-w-0 items-center gap-2">
      <span className="h-14 w-14 shrink-0 overflow-hidden rounded-[4px] bg-control-fill">
        <LibraryThumbnailImage alt="" className="h-full w-full object-contain" decoding="async" fallback={null} value={thumbnail} />
      </span>
      <span className="min-w-0 truncate" title={title}>{title}</span></span>}
  />;
});

function WindowedRoleList<T>({
  items,
  as = 'ul',
  scrollClassName,
  listClassName,
  rowHeightPx,
  rowGapPx = 0,
  minColWidthPx,
  colGapPx = 0,
  renderItem,
  dataList,
}: {
  readonly items: readonly T[];
  readonly as?: 'ul' | 'div';
  readonly scrollClassName: string;
  readonly listClassName: string;
  readonly rowHeightPx: number;
  readonly rowGapPx?: number;
  readonly minColWidthPx?: number;
  readonly colGapPx?: number;
  readonly renderItem: (item: T, index: number) => ReactNode;
  readonly dataList?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState({ scrollTop: 0, width: 0, height: 0 });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setMetrics(prev => (prev.width === width && prev.height === height ? prev : { ...prev, width, height }));
    };
    measure();
    return observeRoleScrollContainer(el, measure);
  }, [items.length]);
  const slice = computeRoleWindowSlice({
    count: items.length,
    scrollTop: metrics.scrollTop,
    viewportHeight: metrics.height,
    viewportWidth: metrics.width,
    rowHeightPx,
    rowGapPx,
    minColWidthPx,
    colGapPx,
  });
  const visible = slice.windowed ? items.slice(slice.start, slice.end) : items;
  const style = slice.windowed ? { paddingTop: slice.topSpacerPx, paddingBottom: slice.bottomSpacerPx } : undefined;
  const ListTag = as;
  return <div
    ref={scrollRef}
    data-role-scroll={dataList}
    className={scrollClassName}
    onScroll={event => {
      const el = event.currentTarget;
      const scrollTop = el.scrollTop;
      const width = el.clientWidth;
      const height = el.clientHeight;
      setMetrics(prev => (prev.scrollTop === scrollTop && prev.width === width && prev.height === height
        ? prev : { scrollTop, width, height }));
    }}
  >
    <ListTag className={listClassName} style={style}>
      {visible.map((item, offset) => renderItem(item, slice.start + offset))}
    </ListTag>
  </div>;
}
const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
/** Progress and results stay in view while the panel scrolls, never below the fold. */
const STATUS = 'sticky top-0 z-10 rounded bg-panel-raised px-2 py-1 text-[12px] text-secondary';
/** The kit primary at the same 32 px as the quiet buttons beside it. */
const PRIMARY = `${KIT_PRIMARY} min-h-8`;
/** Quiet secondary button: borderless control fill, 32 px tall, 44 px on a coarse pointer. */
const BUTTON = 'btn btn-quiet focus-ring mo-press inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';
/** Shown beside the result summary when a >300-photo brightness-matched run used a bounded tone-set sample. */
const sampledBrightnessNote = (count: number) => `Brightness was matched from a sample of ${countNoun(count, 'photo')}.`;
/**
 * Picks up to `limit` distinct photo ids spread evenly across `ids` (preserving order and endpoints),
 * so runs above the 300-photo batch limit pass the same bounded tone-set sample to every chunk.
 */
function sampleToneSetPhotoIds(ids: readonly string[], limit: number): readonly string[] {
  if (ids.length <= limit) return ids;
  if (limit <= 0) return [];
  if (limit === 1) return [ids[0]!];
  const sample: string[] = [];
  for (let i = 0; i < limit; i += 1) {
    sample.push(ids[Math.floor((i * (ids.length - 1)) / (limit - 1))]!);
  }
  return sample;
}
/** The folder Export Ready Photos… makes inside the picked one; reused by later exports, whose files never replace it. */
const EDITED_PHOTOS_FOLDER = 'Edited Photos';
const GLYPH = { width: 14, height: 14, strokeWidth: 1.5, absoluteStrokeWidth: true, 'aria-hidden': true, className: 'inline-block shrink-0 align-[-2px]' } as const;
const PEOPLE_REASONS = new Set(['person-detected', 'people-unchecked']);
const OUTLINE_REASONS = new Set(['required-role-missing', 'subject-unreliable', 'outside-matte-delta']);
/** Held-reason glyph: person, outline (scan), or a general alert; the sentence stays the visible text and title. */
function reasonGlyph(reasons: readonly string[]): readonly [string, LucideIcon] {
  if (reasons.some(reason => PEOPLE_REASONS.has(reason))) return ['person', User];
  if (reasons.some(reason => OUTLINE_REASONS.has(reason))) return ['outline', Scan];
  return ['alert', TriangleAlert];
}
/** Recorded hold keys mapped onto the same three glyphs. */
const RECORDED_PEOPLE = new Set(['has-person', 'people-unchecked']);
const RECORDED_OUTLINE = new Set(['part-missing', 'part-ambiguous', 'more-than-one-product']);
/** Text steps the renderer held (does not fit, or its font is missing and it needs the editor). */
const RECORDED_TEXT = new Set(['text-does-not-fit', 'font-missing']);
function recordedReasonGlyph(reasons: readonly string[], textStep = false): readonly [string, LucideIcon] {
  if (reasons.some(reason => RECORDED_TEXT.has(reason) || (textStep && reason === 'needs-the-app'))) return ['text', Type];
  if (reasons.some(reason => RECORDED_PEOPLE.has(reason))) return ['person', User];
  if (reasons.some(reason => RECORDED_OUTLINE.has(reason))) return ['outline', Scan];
  return ['alert', TriangleAlert];
}
/** Held photos grouped by reason, first-seen order: each sentence is shown once, with the photos it held. */
function recordedHoldGroups(rows: readonly RecordedProjectRunRowV1[], textStepIds: ReadonlySet<string>) {
  // Lines are keyed by the sentence shown, so no sentence is ever on two lines (a missing font gets one line per family).
  const sentenceOf = (hold: Readonly<{ reason: RecordedHoldReasonKeyV1; font?: string }>) =>
    // The recorded sentence says "open the photo"; here the button beside it says Open in Editor.
    hold.reason === 'needs-the-app' ? RUN_COPY.heldNeedsEditor
      : hold.reason === 'font-missing' && hold.font !== undefined ? recordedFontMissingSentenceV1(hold.font) : RECORDED_HOLD_REASON_COPY[hold.reason];
  const groups = new Map<string, { reason: RecordedHoldReasonKeyV1; photoIds: string[] }>();
  const onText = new Set<string>();
  for (const row of rows) {
    const seen = new Set<string>();
    for (const hold of row.holds) {
      const key = sentenceOf(hold);
      if (textStepIds.has(hold.stepId)) onText.add(key);
      if (seen.has(key)) continue;
      seen.add(key);
      const group = groups.get(key) ?? { reason: hold.reason, photoIds: [] };
      group.photoIds.push(row.photoId);
      groups.set(key, group);
    }
  }
  return [...groups].map(([sentence, { reason, photoIds }]) => ({ key: sentence, reason, photoIds, textStep: onText.has(sentence), sentence }));
}
/** Ask glyph family stroke for a 14 px glyph on the 16 grid: 1.5 screen px. */
const STROKE_14 = Math.round(askGlyphStrokeWidth(14) * 1000) / 1000;
/** Three sample sheets on the 16 grid, the first one filled. */
const SamplesGlyph = () => <svg data-glyph="samples" aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor"
  strokeWidth={STROKE_14} strokeLinecap="round" strokeLinejoin="round" className="mr-1 inline-block shrink-0 align-[-2px]">
  <rect x="2.25" y="4.25" width="3.25" height="7.5" rx="1" fill="currentColor" /><rect x="6.375" y="4.25" width="3.25" height="7.5" rx="1" /><rect x="10.5" y="4.25" width="3.25" height="7.5" rx="1" />
</svg>;
/** The rail's stock icons at a true 1.5 px; `StepRailV1` renders them with its own size only. */
const railIcon = (Icon: LucideIcon): LucideIcon => forwardRef<SVGSVGElement, LucideProps>(function RailIcon(props, ref) {
  return <Icon {...props} ref={ref} strokeWidth={1.5} absoluteStrokeWidth />;
});
const RUN_RAIL_ICONS: Readonly<Record<ProjectRunRailKeyV1, LucideIcon>> = { samples: railIcon(GalleryThumbnails), check: railIcon(ScanSearch), review: railIcon(CirclePause), export: railIcon(FolderDown) };
/** The photo frame struck through (one path, so a 300-row held list stays cheap to build) with the words for screen readers. */
const NO_RESULT_TILE = <><svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={STROKE_14} strokeLinecap="round" strokeLinejoin="round"><path d="M5 2.25H11A2.75 2.75 0 0 1 13.75 5V11A2.75 2.75 0 0 1 11 13.75H5A2.75 2.75 0 0 1 2.25 11V5A2.75 2.75 0 0 1 5 2.25ZM4.5 4.5L11.5 11.5" /></svg><span className="sr-only">{COPY.noResult}</span></>;
/** A section that opens in place. The row is flex, which drops the native marker, so it draws the app's chevron. */
const SUMMARY = 'focus-ring flex w-fit cursor-pointer list-none items-center gap-1 rounded tabular-nums';
const SummaryChevron = () => <ChevronRight {...GLYPH} className={`${GLYPH.className} text-secondary transition-transform motion-reduce:transition-none group-open:rotate-90`} />;
const CHIP = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums';
const CHIP_TONE = { plain: 'bg-control-fill text-secondary' } as const;
/**
 * A short visible label whose full sentence stays in the page: as screen-reader text and as the tooltip. Tests and
 * screen readers find the sentence; the eye reads the label.
 */
function Short({ full, children, className = '' }: { full: string; children: ReactNode; className?: string }) {
  return <span className={className} title={full}><span aria-hidden="true" className="contents">{children}</span><span className="sr-only">{full}</span></span>;
}
const RunResultInspector = lazy(() => import('./ProjectRunResultInspector'));
/** A before and after pair that opens the Inspect view; the same frame on samples, a trial and the results. */
const INSPECT = 'focus-ring block cursor-zoom-in rounded-[4px] transition-colors duration-150 ease-pro enabled:hover:bg-control-fill-hover disabled:cursor-default';
/** One result tile: two 144 px pictures and the name row. The list windows long runs by these numbers. */
const READY_TILE = { listClassName: 'grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-2', scrollClassName: 'mt-2 max-h-[37.5rem] overflow-y-auto', rowHeightPx: 192, rowGapPx: 8, minColWidthPx: 304, colGapPx: 8 } as const;
/** What a run would do, on one line above its buttons. */
const SCOPE = 'text-[12px] tabular-nums text-primary';
/** What a run made, and what becomes of it: these rows live only in this window. */
function RunResult({ summary }: { summary: string }) {
  return <div className="grid gap-0.5 text-[12px]">
    <p className="font-medium tabular-nums text-primary" data-run-summary="">{summary}</p>
    <p className="text-secondary">{RUN_COPY.afterRun}</p>
  </div>;
}
/** A run in progress: a slim bar under the counted line (which is what assistive tech reads) and what closing does. */
function RunProgress({ done, total }: { done: number; total: number }) {
  return <div className="grid gap-1.5">
    <span aria-hidden="true" className="block h-1 overflow-hidden rounded-full bg-control-track" data-run-progress="">
      <ProgressFill percent={total > 0 ? (done / total) * 100 : 0} />
    </span>
    <p className="text-[12px] text-secondary">{RUN_COPY.whileRunning}</p>
  </div>;
}
/** Icon-only row action: the old label is its accessible name and tooltip. */
const ICON_BUTTON = 'btn btn-quiet focus-ring mo-press inline-grid h-8 w-8 shrink-0 place-items-center rounded bg-button-fill text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';

interface RoleRuntime {
  readonly library: typeof RoleMethodLibrary;
  readonly memory: typeof RoleMethodMemory;
  readonly batch: typeof RoleBatch;
  readonly synthesis: typeof RoleSynthesis;
  readonly recorded: typeof RecordedPrograms;
  readonly route: typeof RecordedRoute;
  readonly projectRun: typeof RecordedProjectRun;
  readonly replayPlan: typeof RecordedReplayPlan;
  readonly wholePhoto: typeof RecordedWholePhoto;
}

// The role runner shares the image task's code, so Project Methods fetches it when this panel opens
// instead of carrying it in the Project Methods closure.
async function loadRoleRuntime(): Promise<RoleRuntime> {
  const [library, memory, batch, synthesis, recorded, route, projectRun, replayPlan, wholePhoto] = await Promise.all([
    import('@/lib/automation/generalImage/projectRoleMethodLibrary'),
    import('@/lib/automation/generalImage/projectRoleMethodMemory'),
    import('@/lib/automation/generalImage/projectRoleBatch'),
    import('@/lib/automation/generalImage/projectMethodSynthesis'),
    import('@/ui/projects/recorded-lazy/projectRunAutomationPrograms'),
    import('@/ui/projects/recorded-lazy/projectRunAutomationRoute'),
    import('@/lib/automation/recorded/recordedProjectRun'),
    import('@/lib/automation/recorded/recordedReplayPlan'),
    import('@/lib/automation/recorded/recordedWholePhoto'),
  ]);
  return { library, memory, batch, synthesis, recorded, route, projectRun, replayPlan, wholePhoto };
}

/**
 * Passes a progress update on at most once per `ms` (the first goes out at once). A 300-photo run would otherwise commit
 * one React render per photo. The caller flushes the final state itself, then `cancel`s so no late update lands.
 */
function throttledUpdate(apply: () => void, ms = 150) {
  let timer = null as ReturnType<typeof setTimeout> | null;
  let last = -Infinity;
  const run = () => { timer = null; last = performance.now(); apply(); };
  return {
    push() {
      if (timer !== null) return;
      const wait = last + ms - performance.now();
      if (wait <= 0) run(); else timer = setTimeout(run, wait);
    },
    cancel() { if (timer !== null) { clearTimeout(timer); timer = null; } },
  };
}

const filename = (title: string) => title.replace(/\.[a-z0-9]+$/i, '').replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0, 80) || 'Photo';

/** A value no saved method id can equal, so the disabled prompt row never collides with a real method. */
const emptyMethodValue = (ids: readonly string[]) => {
  let value = '__choose-method__';
  while (ids.includes(value)) value += '_';
  return value;
};

export function ProjectRoleMethods({ project, selectedIds, repeatGoal, recipeAutomationId, readSource, onOpenInAsk, onOpenInEditor }: {
  readonly project: LibraryProject;
  readonly selectedIds: readonly string[];
  readonly repeatGoal?: string;
  /** Run Automation… chose this recorded automation for the recorded project runner (by id: names are not unique). */
  readonly recipeAutomationId?: string;
  readonly onOpenInEditor?: (photoId: string, opener: HTMLButtonElement) => void;
  readonly readSource: ProjectMethodSourceReader;
  readonly onOpenInAsk?: (photoId: string) => void;
}) {
  const [runtime, setRuntime] = useState<RoleRuntime | null>(null);
  const [stored, setStored] = useState<Awaited<ReturnType<typeof RoleMethodLibrary.listProjectRoleMethods>>>(null);
  // The saved-methods read has finished (a list, null, or a failure); Run Automation… waits for it before opening.
  const [storeRead, setStoreRead] = useState(false);
  /** The results the Inspect view pages through, and how to draw one again at full size. */
  const [inspecting, setInspecting] = useState<Readonly<{ photoIds: readonly string[]; initialId: string; load: (photoId: string) => Promise<RunResultPair> }> | null>(null);
  const panel = useRef<HTMLElement>(null);
  const [method, setMethod] = useState<ProjectRoleMethod | null>(null);
  const [program, setProgram] = useState<RoleProgram | null>(null);
  const [sampleIds, setSampleIds] = useState<readonly string[]>([]);
  const sampleIdSet = useMemo(() => new Set(sampleIds), [sampleIds]);
  const [samples, setSamples] = useState<readonly Sample[]>([]);
  const [approved, setApproved] = useState<readonly ProjectRolePhoto[]>([]);
  const toggleSamplePhoto = useCallback((photoId: string, checked: boolean) => {
    sampleThumbPool.current.revokeAll();
    setSampleIds(previous => (checked ? (previous.includes(photoId) ? previous : [...previous, photoId]) : previous.filter(id => id !== photoId)));
    setSamples(previous => (previous.length ? [] : previous));
    setApproved(previous => (previous.length ? [] : previous));
  }, []);
  const [rows, setRows] = useState<readonly ProjectRoleBatchRow[]>([]);
  const [queue, setQueue] = useState<MethodReviewQueue | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [recipeRows, setRecipeRows] = useState<readonly RecordedProjectRunRowV1[]>([]);
  /** A recipe run is in progress (busy also covers an export, which keeps the summary and its button in place). */
  const [running, setRunning] = useState(false);
  /** How many photos the recipe run in progress covers, fixed at its start (the selection may change mid-run). */
  const [recipeRunTotal, setRecipeRunTotal] = useState(0);
  /**
   * A role-method check is in progress, with the photo count it started on. Separate from `busy`, which also covers
   * exports and saved lists, so the step rail never says "Running" while an export runs.
   */
  const [roleRun, setRoleRun] = useState<number | null>(null);
  /** Sample size when the current role run matched brightness from a bounded sample (>300 targets); null otherwise. */
  const [toneSampleSize, setToneSampleSize] = useState<number | null>(null);
  /** Ready-row thumbnails made during the recipe run from the pixels it read and drew, keyed by that run's row object. */
  const recipeThumbs = useRef(new WeakMap<RecordedProjectRunRowV1, RowThumbs>());
  const sampleThumbPool = useRef<RoleThumbnailPool>(createRoleThumbnailPool());
  const recipeThumbPool = useRef<RoleThumbnailPool>(createRoleThumbnailPool());
  const batchThumbPool = useRef<RoleThumbnailPool>(createRoleThumbnailPool());
  const [thumbRevision, setThumbRevision] = useState(0);
  const thumbNotify = useRef<ReturnType<typeof throttledUpdate> | null>(null);
  thumbNotify.current ??= throttledUpdate(() => setThumbRevision(version => version + 1));
  /** The recipe rows are from Try on One Photo, so the primary offers the photos it left. */
  const [tried, setTried] = useState(false);
  /** This run places text recorded on the product on the whole photo instead; never stored with the automation. */
  const [wholePhoto, setWholePhoto] = useState(false);
  /** The panel's one primary for its state: run, continue, or export once every photo has a result. */
  const primaryButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  /** Counts finished previews: each brings the approval row into view, which a short window leaves below the fold. */
  const [previewed, setPreviewed] = useState(0);
  const approveRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (previewed) approveRow.current?.scrollIntoView?.({ block: 'nearest', behavior: motionStill() ? 'auto' : 'smooth' });
  }, [previewed]);
  /** The last control focused in a run panel; when it leaves the page, focus goes to the control that took its place. */
  const lastFocus = useRef<Element | null>(null);
  const [stopFocused, setStopFocused] = useState(false);
  // Stop hands its focus to Export or Run when a run ends, so a late key on it is held; a late click finds an empty seat.
  const heldAfterStop = useStartHeldAfterStop(busy && stopFocused);
  /** Thumbnails made during a run from the pixels it handed over, keyed by that run's row object (never matches another run). */
  const batchThumbs = useRef(new WeakMap<ProjectRoleBatchRow, RowThumbs>());
  const activity = useRef<AbortController | null>(null);
  const queueFile = useRef<HTMLInputElement>(null);
  const { id: projectId, createdAt } = project;
  const projectRef = useRef(project);
  projectRef.current = project;
  const photos = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ref of project.documents) counts.set(ref.id, (counts.get(ref.id) ?? 0) + 1);
    return project.documents.filter(ref => ref.source.kind !== 'placeholder' && counts.get(ref.id) === 1);
  }, [project.documents]);
  const titleById = useMemo(() => new Map(photos.map(photo => [photo.id, photo.title])), [photos]);
  const thumbnailById = useMemo(() => new Map(photos.map(photo => [photo.id, photo.thumbnail])), [photos]);
  const title = (id: string) => titleById.get(id) ?? id;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const remembered = useMemo(() => runtime?.memory.listRememberedProjectEdits({ id: projectId, createdAt }).filter(entry => !repeatGoal
    || normalized(entry.roleProgram.description) === normalized(repeatGoal)) ?? [], [runtime, projectId, createdAt, repeatGoal]);
  // Run Automation… names a saved recorded automation; its RoleProgram is offered directly. Every recorded program shares
  // one description, so the list shows all methods saved from recorded automations, and only a method whose program is
  // this automation's own opens on arrival (recordedMethodMatch).
  const recorded = useMemo(() => repeatGoal && runtime ? runtime.recorded.recordedRoleProgramsNamedV1(repeatGoal) : [], [runtime, repeatGoal]);
  // The recorded automation Run Automation… chose by id runs through the recorded project runner; a name alone
  // (repeatGoal) never picks it, so a role method sharing its name keeps its own flow.
  const recipe = useMemo(() => {
    if (!recipeAutomationId || !runtime) return null;
    const automation = runtime.route.recordedAutomationByIdV1(recipeAutomationId);
    if (!automation) return null;
    let blocker: ReturnType<typeof runtime.route.projectRunAutomationBlockerV1>;
    try { blocker = runtime.route.projectRunAutomationBlockerV1(automation); } catch { blocker = 'cannot-repeat'; }
    let textOnPart: ReadonlySet<string> = new Set();
    try { textOnPart = new Set(runtime.wholePhoto.recordedTextOnPartStepIdsV1(runtime.replayPlan.compileRecordedForReplayV1(automation))); } catch { /* The run itself says why it can't. */ }
    return { automation, blocker, textOnPart };
  }, [runtime, recipeAutomationId]);
  const goals = new Set([repeatGoal, ...recorded.map(entry => entry.program.description)].filter(Boolean).map(value => normalized(value!)));
  const savedMethods = stored?.methods.filter(item => !repeatGoal || goals.has(normalized(item.program.description))) ?? [];

  useEffect(() => {
    let active = true;
    const samplePool = sampleThumbPool.current;
    const recipePool = recipeThumbPool.current;
    const batchPool = batchThumbPool.current;
    void loadRoleRuntime().then(async loaded => {
      if (!active) return;
      setRuntime(loaded);
      if (typeof indexedDB === 'undefined') return;
      const value = await loaded.library.listProjectRoleMethods({ id: projectId, createdAt }).catch(error => {
        if (active) setStoreRead(true);
        throw error;
      });
      if (active) { setStored(value); setStoreRead(true); }
    }).catch(() => { if (active) setMessage(COPY.loadFailed); });
    return () => {
      active = false;
      activity.current?.abort();
      activity.current = null;
      thumbNotify.current?.cancel();
      samplePool.revokeAll();
      recipePool.revokeAll();
      batchPool.revokeAll();
    };
  }, [projectId, createdAt]);

  async function perform(action: (signal: AbortSignal) => Promise<void>, failure: string) {
    if (activity.current) return;
    const controller = new AbortController();
    activity.current = controller;
    setBusy(true);
    setMessage('');
    try {
      await action(controller.signal);
    } catch {
      if (!controller.signal.aborted) setMessage(failure);
    } finally {
      if (activity.current === controller) { activity.current = null; setBusy(false); }
    }
  }

  const read: ProjectRolePhotoReader = async photoId => {
    const source = await readSource(projectRef.current, photoId);
    const raster = { width: source.width, height: source.height, data: source.rgba };
    try {
      return { source: raster, peopleChecked: await checkPeople(source, activity.current?.signal) };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      return { source: raster };
    }
  };

  // The recipe route asks for the same people check only when the automation has "Skip photos with a person"
  // (rec-people); a check that cannot run says so, and the run holds the photo instead of passing it.
  const readRecorded: RecordedProjectPhotoReaderV1 = async (photoId, need) => {
    const source = await readSource(projectRef.current, photoId);
    const pixels = { width: source.width, height: source.height, data: source.rgba };
    if (!need.people) return pixels;
    try {
      return { ...pixels, peopleChecked: await checkPeople(source, activity.current?.signal) === 'detected' ? 'detected' : 'none' };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      return { ...pixels, peopleChecked: 'unavailable' };
    }
  };

  function chooseProgram(next: RoleProgram, previous: ProjectRoleMethod | null) {
    sampleThumbPool.current.revokeAll();
    batchThumbPool.current.revokeAll();
    batchThumbs.current = new WeakMap();
    setProgram(next);
    setMethod(previous);
    setSampleIds([]);
    setSamples([]);
    setApproved([]);
    setRows([]);
    setToneSampleSize(null);
    setQueue(null);
    setMessage('');
  }

  function chooseMethod(next: ProjectRoleMethod) {
    sampleThumbPool.current.revokeAll();
    batchThumbPool.current.revokeAll();
    batchThumbs.current = new WeakMap();
    setProgram(null);
    setMethod(next);
    setRows([]);
    setToneSampleSize(null);
    setQueue(stored?.queues.get(next.contentDigest) ?? null);
    setMessage('');
  }

  // Run Automation… already named the automation: open straight into its samples, or the method saved from it. A null
  // or failed store read still opens the samples step.
  const autoPicked = useRef(false);
  useEffect(() => {
    if (autoPicked.current || !runtime || !repeatGoal || recorded.length !== 1 || program || method) return;
    if (typeof indexedDB !== 'undefined' && !storeRead) return;
    autoPicked.current = true;
    const pick = recordedAutoPickV1(recorded[0]!.program, savedMethods, runtime.synthesis.projectRoleProgram);
    if (pick.kind === 'method') chooseMethod(pick.method); else if (pick.kind === 'program') chooseProgram(pick.program, null);
  });

  // Small before/after thumbnails for each checked photo, made from the pixels the run handed over (`batchThumbs`), so
  // no photo is rendered a second time. A row the run had no pixels for (unreadable, or brightness could not be
  // matched) shows the no-result placeholder. Only the bounded preview URLs are kept.
  const rowThumbs = useMemo(() => {
    const map = new Map<string, RowThumbs>();
    if (thumbRevision >= 0) {
      for (const row of rows) map.set(row.photoId, batchThumbs.current.get(row) ?? { before: null, after: null });
    }
    return map;
  }, [rows, thumbRevision]);

  // Run gives way to Stop when a run starts, and Stop to the primary when it ends: focus follows instead of falling to
  // the page.
  useEffect(() => {
    const last = lastFocus.current;
    if (last && !last.isConnected && (!document.activeElement || document.activeElement === document.body)) {
      (busy ? stopButton : primaryButton).current?.focus();
    }
  }, [busy]);

  // Warn before tab close or reload while either batch runner holds in-flight results in React state.
  const activeRun = running || roleRun !== null;
  useEffect(() => {
    if (!activeRun) return;
    return registerUnloadGuard(() => true);
  }, [activeRun]);

  // Every photo in scope, the approved samples included: the person called those good, so the finished set holds them too.
  // They run again with the rest (an approval keeps digests, not pixels), one row each.
  const targets = useMemo(() => photos.filter(photo => !selectedSet.size || selectedSet.has(photo.id)), [photos, selectedSet]);
  const trainingIds = useMemo(() => new Set(method?.proof.samples.map(sample => sample.photoId)), [method]);
  const samplesInScope = useMemo(() => targets.filter(photo => trainingIds.has(photo.id)).length, [targets, trainingIds]);
  const ready = useMemo(() => rows.filter(row => row.output !== null), [rows]);
  const held = useMemo(() => rows.filter(row => row.output === null), [rows]);
  const roleLeft = useMemo(() => {
    const done = new Set(rows.map(row => row.photoId));
    return targets.filter(photo => !done.has(photo.id)).length;
  }, [rows, targets]);
  const recipeTargets = useMemo(() => photos.filter(photo => !selectedSet.size || selectedSet.has(photo.id)), [photos, selectedSet]);
  const recipeReady = useMemo(() => recipeRows.filter(row => row.output !== null), [recipeRows]);
  const recipeHeld = useMemo(() => recipeRows.filter(row => row.output === null), [recipeRows]);
  const recipeLeft = useMemo(() => {
    const done = new Set(recipeRows.map(row => row.photoId));
    return recipeTargets.filter(photo => !done.has(photo.id)).length;
  }, [recipeRows, recipeTargets]);
  // Offered only where it would help: a photo whose every hold is text on a product that wasn't found.
  const wholePhotoOffer = useMemo(() => !wholePhoto && recipe !== null && recipeHeld.some(row =>
    row.holds.length > 0 && row.holds.every(hold => hold.reason === 'part-missing' && recipe.textOnPart.has(hold.stepId))), [wholePhoto, recipe, recipeHeld]);
  const recipeHoldGroups = useMemo(() => recipe ? recordedHoldGroups(recipeHeld, new Set(recipe.automation.steps
    .filter(step => step.kind === 'document' && step.literal.type === 'add-text-layer').map(step => step.id))) : [], [recipe, recipeHeld]);

  if (!runtime) return <section className="grid gap-2 rounded bg-panel p-3" aria-busy={!message} aria-label={COPY.heading}>
    <p role="status" className="text-[12px] text-secondary">{message || COPY.loading}</p>
  </section>;
  const { listProjectRoleMethods, saveProjectRoleMethod, saveProjectRoleQueue } = runtime.library;
  const { previewRoleSample, reproduceApprovedRoleOutput, runProjectRoleBatch } = runtime.batch;
  const { MAX_ROLE_METHOD_PHOTOS, synthesizeProjectRoleMethod } = runtime.synthesis;

  /** The AI mark of a project photo for exported copies, respecting the shared export switch. */
  const aiMarkForPhoto = async (photoId: string) => {
    if (!aiMarkChoice.getState().on) return undefined;
    const ref = projectRef.current.documents.find(doc => doc.id === photoId);
    if (!ref) return undefined;
    if (ref.source.kind === 'snapshot') return projectDocumentAiMark(ref.source.tileDocumentId);
    if (ref.source.kind === 'handle' || ref.source.kind === 'folder') {
      const read = await readLinkedFile(ref.source, { prompt: false }).catch(() => null);
      if (read?.ok) {
        const flat = await readBlobAiMark(read.file);
        if (flat) return flat;
        const sig = new Uint8Array(await read.file.slice(0, 4).arrayBuffer());
        if (sig[0] === 0x50 && sig[1] === 0x4b && sig[2] === 0x03 && sig[3] === 0x04) {
          const { readProjectFileAiMark } = await import('@/lib/library/projectFileAiMark');
          return readProjectFileAiMark(read.file);
        }
      }
    }
    return undefined;
  };
  const encodeCopyPng = async (raster: Raster, photoId: string) => {
    const png = encodeRgba8Png(raster);
    const aiMade = await aiMarkForPhoto(photoId);
    return aiMade ? embedPngExportMetadata(png, fileMetadata(undefined, aiMade)) : png;
  };

  /** Exports every ready row, one at a time: a changed photo is skipped and counted, names never collide or replace. */
  const exportReady = <Row extends { readonly photoId: string; readonly output: unknown }>(runRows: readonly Row[],
    reproduce: (row: Row) => Promise<Raster | null>, folderName?: string) => { const before = message; return perform(async signal => {
    const { EXPORT_ALL_COPY, browserDirectoryPicker, exportAllRecordedReady } = await import('./projectRecordedExportAll');
    signal.throwIfAborted();
    const picker = browserDirectoryPicker();
    const count = runRows.filter(row => row.output !== null).length;
    // With a picker the status says "Choose a folder…" until a folder is picked; "Exporting 0 of N" never shows while it is open.
    if (!picker) setMessage(EXPORT_ALL_COPY.progress(0, count));
    try {
      const result = await exportAllRecordedReady(runRows, {
        reproduce, encode: (raster, row) => encodeCopyPng(raster, row.photoId), title, download: downloadBlob,
        // Cancel (or closing the panel) while the picker is open must not leave an empty folder behind.
        pickDirectory: picker && (async () => {
          setMessage(COPY.choosingFolder);
          const parent = await picker();
          signal.throwIfAborted();
          setMessage(EXPORT_ALL_COPY.progress(0, count));
          return folderName ? parent.getDirectoryHandle(folderName, { create: true }) : parent;
        }),
        onProgress: (done, total) => setMessage(EXPORT_ALL_COPY.progress(done, total)), signal,
      });
      // A clean folder run reads "3 copies saved."; a zip, a stop, a skip or a failed write keeps the fuller sentence.
      setMessage(result.kind === 'folder' && !result.cancelled && result.written > 0 && result.written === result.total && !result.skipped.length
        ? COPY.exportDone(result.written) : EXPORT_ALL_COPY.done(result));
    } catch (error) {
      // Closing the folder picker is not a failure.
      // The status goes back to what it was before the click.
      if (error instanceof DOMException && error.name === 'AbortError') { setMessage(before); return; }
      setMessage(EXPORT_ALL_COPY.failed);
    }
  }, COPY.exportFailed); };

  /** Export Copy: the same file name the bulk exports give this photo. */
  const exportCopy = (photoId: string, reproduce: () => Promise<Raster | null>) => perform(async signal => {
    const raster = await reproduce();
    signal.throwIfAborted();
    if (!raster) throw new Error();
    const [{ recordedExportFileName }, png] = await Promise.all([
      import('./projectRecordedExportAll'),
      encodeCopyPng(raster, photoId),
    ]);
    signal.throwIfAborted();
    downloadBlob(new Blob([uint8ArrayToArrayBuffer(png)], { type: 'image/png' }), recordedExportFileName(title(photoId)));
  }, COPY.exportFailed);

  /** Ready photos are judged by eye before an export, so theirs are the larger pair; held rows keep the small one. */
  const rowThumbPair = (photoId: string, pair = rowThumbs.get(photoId) as RowThumbs | undefined, size = 'h-36 min-w-0 flex-1') => {
    const name = title(photoId);
    const cell = (src: string | null | undefined, label: string) => src
      ? <img alt={label} className={`${size} shrink-0 rounded-[4px] object-contain`} src={src} />
      : <span role="img" aria-label={label} className={`grid ${size} shrink-0 place-items-center rounded-[4px] bg-control-fill text-secondary`}
        aria-busy={!pair} title={pair ? COPY.noResult : undefined}>{pair ? NO_RESULT_TILE : ''}</span>;
    return <span className="flex gap-1">{cell(pair?.before, COPY.rowBefore(name))}{cell(pair?.after, COPY.rowAfter(name))}</span>;
  };

  const inspectButton = (photoId: string, photoIds: readonly string[], load: (photoId: string) => Promise<RunResultPair>, children: ReactNode, off = false) =>
    <button aria-label={COPY.inspect(title(photoId))} className={INSPECT} data-inspect-photo={photoId} disabled={busy || off} type="button"
      onClick={() => setInspecting({ photoIds, initialId: photoId, load })}>{children}</button>;
  const inspector = inspecting ? <Suspense fallback={null}><RunResultInspector {...inspecting} title={title} onClose={() => setInspecting(null)}
    returnFocus={photoId => {
      const buttons = [...panel.current?.querySelectorAll<HTMLElement>('[data-inspect-photo]') ?? []];
      return buttons.find(item => item.dataset.inspectPhoto === photoId) ?? buttons.find(item => item.dataset.inspectPhoto === inspecting.initialId) ?? null;
    }} /></Suspense> : null;

  if (recipe) {
    const { automation, blocker, textOnPart } = recipe;
    const { RECORDED_PROJECT_RUN_MAX_PHOTOS, reproduceRecordedProjectOutputV1, runRecordedProjectBatchV1 } = runtime.projectRun;
    /** Draws one result again for the Inspect view, keeping the source it was drawn from: the photo is read once. */
    const loadRecipe = async (photoId: string): Promise<RunResultPair> => {
      const row = recipeRows.find(item => item.photoId === photoId);
      if (!row) return null;
      let before = null as Raster | null;
      const after = await reproduceRecordedProjectOutputV1(automation, row, async (id, need) => {
        const photo = await readRecorded(id, need);
        before = { width: photo.width, height: photo.height, data: new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength) };
        return photo;
      }, { wholePhoto });
      return before && after ? { before, after } : null;
    };
    const total = recipeTargets.length;
    const firstPhoto = recipeTargets[0]?.id;
    // Known from the steps alone: the runner would hold every photo, so there is no run to offer.
    if (blocker) return <section className="grid gap-2 rounded bg-panel p-3" aria-label={COPY.heading}>
      <ProjectRunAutomationRefusal blocker={blocker} name={automation.name} />
      {onOpenInEditor && firstPhoto ? <div><button className={BUTTON} type="button"
        onClick={event => onOpenInEditor(firstPhoto, event.currentTarget)}>{RUN_COPY.openInEditor}</button></div> : null}
    </section>;
    // After a stop the finished rows stay; Continue runs only the photos without one (Start Over, under More, redoes all).
    const resume = !running && recipeRows.length > 0 && recipeLeft > 0;
    const finished = !running && recipeRows.length > 0 && !resume;
    const runRecipe = (fresh: boolean, limit?: number, onWholePhoto = wholePhoto) => perform(async signal => {
      setWholePhoto(onWholePhoto);
      const targetIds = new Set(recipeTargets.map(photo => photo.id));
      if (fresh) {
        recipeThumbPool.current.revokeAll();
        recipeThumbs.current = new WeakMap();
      } else {
        for (const row of recipeRows) {
          if (targetIds.has(row.photoId)) continue;
          const pair = recipeThumbs.current.get(row);
          if (pair) {
            recipeThumbPool.current.revoke(pair.before);
            recipeThumbPool.current.revoke(pair.after);
          }
        }
      }
      const next: RecordedProjectRunRowV1[] = fresh ? [] : recipeRows.filter(row => targetIds.has(row.photoId));
      const done = new Set(next.map(row => row.photoId));
      const ids = recipeTargets.map(photo => photo.id).filter(id => !done.has(id)).slice(0, limit);
      const total = next.length + ids.length;
      setRecipeRows([...next]);
      setRecipeRunTotal(total);
      setTried(limit !== undefined);
      setRunning(true);
      setMessage(COPY.checking(next.length, total));
      // Rows and the count reach the screen at most every ~150 ms (and at the end), not once per photo.
      const progress = throttledUpdate(() => { setRecipeRows([...next]); setMessage(COPY.checking(next.length, total)); });
      signal.addEventListener('abort', () => {
        progress.cancel();
        setRecipeRows([...next]);
        setMessage(RUN_COPY.recipeStopped(next.length, total));
      }, { once: true });
      // The pixels the runner read for the photo it is on, held only until its row arrives (for the before thumbnail).
      let source = null as Readonly<{ photoId: string; pixels: Awaited<ReturnType<RecordedProjectPhotoReaderV1>> }> | null;
      const readForRun: RecordedProjectPhotoReaderV1 = async (photoId, need) => {
        source = null;
        const pixels = await readRecorded(photoId, need);
        source = { photoId, pixels };
        return pixels;
      };
      try {
        // The runner takes up to 300 photos at a time; a larger project runs in turns under the same Cancel.
        for (let start = 0; start < ids.length; start += RECORDED_PROJECT_RUN_MAX_PHOTOS) {
          // Full-size rasters are dropped here: export re-renders a ready photo and checks it against its digests.
          await runRecordedProjectBatchV1(automation, ids.slice(start, start + RECORDED_PROJECT_RUN_MAX_PHOTOS), readForRun, (row, raster) => {
            const before = source?.photoId === row.photoId ? source.pixels : null;
            source = null;
            if (row.output && raster && before) {
              scheduleRowThumbs(recipeThumbs.current, recipeThumbPool.current, row, before, raster, () => thumbNotify.current?.push());
            }
            next.push(row);
            progress.push();
          }, signal, { wholePhoto: onWholePhoto });
        }
      } finally {
        source = null;
        progress.cancel();
        setRecipeRows([...next]);
        setRunning(false);
      }
      setMessage('');
    }, COPY.loadFailed);
    const scope = !total ? RUN_COPY.recipeNoPhotos : selectedIds.length ? RUN_COPY.recipeScopeSelected(total) : RUN_COPY.recipeScope(total);
    const rail = projectRunRailV1({ checked: recipeRows.length, left: running ? Math.max(0, recipeRunTotal - recipeRows.length) : recipeLeft,
      ready: recipeReady.length, held: recipeHeld.length, running });
    // Try on One Photo made this one row, and it is still the only one: it is shown large, not as a list of one.
    const trial = tried && resume && recipeReady.length === 1 && recipeRows.length === 1 ? recipeReady[0]! : null;
    const trialThumbs = trial ? recipeThumbs.current.get(trial) : undefined;
    const keptCount = recipeReady.filter(({ keptAt }) => keptAt === 1).length;
    const keptSize = ({ keptAt }: RecordedProjectRunRowV1) => keptAt !== undefined ? <span className="shrink-0 text-secondary">{recordedKeptSizeCopyV1(keptAt)}</span> : null;
    // Stays mounted (aria-disabled) while it exports, so keyboard focus stays on it.
    const exportButton = recipeReady.length && !running ? <button className={finished ? PRIMARY : BUTTON} type="button" aria-disabled={busy || heldAfterStop || undefined}
      key="export" ref={finished ? primaryButton : undefined}
      onClick={() => { if (!busy && !heldAfterStop) void exportReady(recipeRows, row => reproduceRecordedProjectOutputV1(automation, row, readRecorded, { wholePhoto })); }}><Download {...GLYPH} />{COPY.exportReady}</button> : null;
    const runButton = running ? null : <button className={finished && recipeReady.length ? BUTTON : PRIMARY} type="button" key="run"
      ref={finished && recipeReady.length ? undefined : primaryButton} disabled={busy || total === 0} {...busyRefusal(heldAfterStop, () => void runRecipe(!resume))}>
      <Play {...GLYPH} />{!resume ? finished ? RUN_COPY.recipeAgain : RUN_COPY.recipeRun
        : tried ? RUN_COPY.recipeRunOthers(recipeLeft) : RUN_COPY.recipeContinue(recipeLeft)}</button>;
    return <section className="grid gap-3 rounded bg-panel p-3" aria-label={COPY.heading} ref={panel}
      onFocus={event => { lastFocus.current = event.target; }}>
      <div className="mx-auto w-full max-w-xl"><StepRailV1 icons={RUN_RAIL_ICONS} label={PROJECT_RUN_RAIL_COPY.label} stages={rail} /></div>
      {message ? <p role="status" className={STATUS}>{message}</p> : null}
      <div className="grid gap-1">
        <h3 className="truncate text-[13px] font-medium text-primary" title={automation.name}>{automation.name}</h3>
        <details className="group text-[12px]">
          <summary className={`${SUMMARY} text-secondary`}>
            <SummaryChevron />{RUN_COPY.steps(automation.steps.length)}</summary>
          <ol className="grid list-decimal gap-0.5 py-1 pl-9 text-secondary">{automation.steps.map(step => <li key={step.id}>{wholePhoto && textOnPart.has(step.id) ? RUN_COPY.wholePhotoStep(step.say) : step.say}</li>)}</ol>
        </details>
        {wholePhoto ? <p className="flex flex-wrap items-center gap-2 text-[12px] text-primary" data-run-whole-photo="">
          <Type data-glyph="text" {...GLYPH} />{RUN_COPY.wholePhotoOn}
          {running ? null : <button className={BUTTON} type="button" disabled={busy} onClick={() => void runRecipe(true, undefined, false)}>{RUN_COPY.wholePhotoOff}</button>}
        </p> : null}
      </div>
      {running ? <RunProgress done={recipeRows.length} total={recipeRunTotal} />
        : recipeRows.length ? <RunResult summary={COPY.summary(recipeReady.length, recipeHeld.length)} />
          : <p className={SCOPE}>{scope}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {finished ? [exportButton, runButton] : [runButton, exportButton]}
        {!running && !recipeRows.length && total > 1 ? <button className={BUTTON} type="button" disabled={busy}
          {...busyRefusal(heldAfterStop, () => void runRecipe(true, 1))}>{RUN_COPY.recipeTryOne}</button> : null}
        {/* At the far end, never where Export and Run arrive: a late press on Stop must not start one. */}
        {busy ? <button className={`${BUTTON} ml-auto`} type="button" ref={stopButton} onBlur={() => setStopFocused(false)} onFocus={() => setStopFocused(true)} onClick={() => activity.current?.abort()}>
          <X {...GLYPH} />{running ? RUN_COPY.recipeStop : RUN_COPY.recipeCancel}</button> : null}
      </div>
      {trial ? <div className="grid w-fit max-w-full gap-1 text-[12px]" data-run-trial="">
        {inspectButton(trial.photoId, [trial.photoId], loadRecipe, <span className="grid grid-cols-2 gap-2">{([['before', trialThumbs?.before], ['after', trialThumbs?.after]] as const).map(([side, src]) =>
          <span className="grid gap-1" key={side}>
            <span className="h-72 w-72 max-w-full overflow-hidden rounded bg-control-fill">{src
              ? <img alt={side === 'before' ? COPY.rowBefore(title(trial.photoId)) : COPY.rowAfter(title(trial.photoId))} className="h-full w-full object-contain" src={src} />
              : null}</span>
            <span aria-hidden="true" className="text-secondary">{COPY[side]}</span>
          </span>)}</span>)}
        <p className="flex gap-3 text-secondary"><span className="min-w-0 truncate" title={title(trial.photoId)}>{title(trial.photoId)}</span>{keptSize(trial)}</p>
      </div> : null}
      {recipeHeld.length ? <div className="grid gap-1">
        <h4 className="sr-only">{COPY.held}</h4>
        {recipeHoldGroups.map(({ key, reason, photoIds, sentence, textStep }) => {
          const [kind, Icon] = recordedReasonGlyph([reason], textStep);
          return <details key={key} className="group rounded bg-control-fill border-l-2 border-l-warn text-[12px]">
            <summary className="focus-ring flex cursor-pointer list-none items-center gap-2 rounded px-2 py-1.5 transition-colors duration-150 ease-pro hover:bg-control-fill-hover">
              {/* display:flex drops the native disclosure marker, so the chevron says the line opens. */}
              <ChevronRight {...GLYPH} className={`${GLYPH.className} text-secondary transition-transform group-open:rotate-90`} />
              <span className="flex min-w-0 flex-1 items-center gap-2 tabular-nums"><span data-glyph={kind} className="inline-flex text-warn"><Icon {...GLYPH} /></span>{RUN_COPY.heldGroup(sentence, photoIds.length)}</span>
            </summary>
            <WindowedRoleList
              items={photoIds}
              scrollClassName="max-h-48 overflow-y-auto px-2 pb-2 pl-8"
              listClassName="grid gap-1"
              rowHeightPx={40}
              rowGapPx={4}
              dataList="recipe-held"
              renderItem={photoId => <li key={photoId} className="flex h-10 items-center gap-2">
                <span className="h-10 w-10 shrink-0 overflow-hidden rounded-[4px] bg-control-fill">
                  <LibraryThumbnailImage alt="" className="h-full w-full object-contain" decoding="async" fallback={null} value={thumbnailById.get(photoId)} />
                </span>
                <span className="min-w-0 flex-1 truncate" title={title(photoId)}>{title(photoId)}</span>
                {onOpenInEditor ? <Tooltip content={RUN_COPY.openInEditor} side="top"><button aria-label={RUN_COPY.openInEditor} className={ICON_BUTTON} type="button" disabled={busy}
                  onClick={event => onOpenInEditor(photoId, event.currentTarget)}><ExternalLink {...GLYPH} /></button></Tooltip>
                  : onOpenInAsk ? <button className={BUTTON} type="button" disabled={busy} title={PROJECT_METHODS_COPY.openInAskHelp}
                    onClick={() => onOpenInAsk(photoId)}>{PROJECT_METHODS_COPY.openInAsk}</button> : null}
              </li>}
            />
          </details>;
        })}
        {wholePhotoOffer && !running ? <div className="grid justify-items-start gap-1 text-[12px]">
          <button className={BUTTON} type="button" disabled={busy} onClick={() => void runRecipe(true, undefined, true)}><Type {...GLYPH} />{RUN_COPY.wholePhoto}</button>
          <p className="text-secondary">{RUN_COPY.wholePhotoHelp}</p>
        </div> : null}
      </div> : null}
      {recipeReady.length && !trial ? <details className="group text-[12px]" open>
        <summary className={`${SUMMARY} text-primary`}><SummaryChevron /><CircleCheck data-glyph="ready" {...GLYPH} className={`${GLYPH.className} mr-1 text-success`} /><Short full={`${COPY.ready} (${recipeReady.length})`}>{SHORT.readyTitle} · {recipeReady.length}</Short>
          {keptCount > 0 ? <span className="text-secondary">· {RUN_COPY.keptSize(keptCount)}</span> : null}</summary>
        <WindowedRoleList
          items={recipeReady}
          {...READY_TILE}
          dataList="recipe-ready"
          renderItem={row => <li key={row.photoId} className="grid gap-1 rounded bg-control-fill p-1.5">
            {inspectButton(row.photoId, recipeReady.map(item => item.photoId), loadRecipe, rowThumbPair(row.photoId, recipeThumbs.current.get(row) ?? { before: null, after: null }))}
            <span className="flex items-center gap-1"><span className="min-w-0 flex-1 truncate" title={title(row.photoId)}>{title(row.photoId)}</span>{keptSize(row)}
            <Tooltip content={COPY.exportCopy} side="top"><button aria-label={COPY.exportCopy} aria-description={title(row.photoId)} className={ICON_BUTTON} type="button" disabled={busy} onClick={() => void exportCopy(row.photoId,
              () => reproduceRecordedProjectOutputV1(automation, row, readRecorded, { wholePhoto }))}><Download {...GLYPH} /></button></Tooltip></span>
          </li>}
        />
      </details> : null}
      {resume ? <details className="group text-[12px]">
        <summary className={`${SUMMARY} text-secondary`}><SummaryChevron />{COPY.more}</summary>
        <button className={`${BUTTON} mt-1`} type="button" disabled={busy} onClick={() => void runRecipe(true)}>{RUN_COPY.recipeStartOver}</button>
      </details> : null}
      {inspector}
    </section>;
  }

  const loadRole = async (photoId: string): Promise<RunResultPair> => {
    const row = rows.find(item => item.photoId === photoId);
    if (!method || !row) return null;
    let before = null as Raster | null;
    const after = await reproduceApprovedRoleOutput(method, row, async id => {
      const photo = await read(id);
      before = photo.source;
      return photo;
    });
    return before && after ? { before, after } : null;
  };
  /** Null when the sample no longer renders to the pixels its card shows. */
  const loadSample = async (photoId: string): Promise<RunResultPair> => {
    if (!program) return null;
    const { before, sample } = await previewRoleSample(program, photoId, read);
    const shown = samples.find(item => item.photo.photoId === photoId)?.photo;
    if (!before || !sample.raster || !shown?.raster || shown.outputDigest !== sample.outputDigest) return null;
    return { before, after: sample.raster };
  };
  const roleRunning = roleRun !== null;
  // Under 3 voters the runner matches nothing, so the samples keep the pixels the person approved.
  const samplesMatched = rows.length ? rows.some(row => row.setSummary && trainingIds.has(row.photoId))
    : method?.program.policies?.toneSync === 'set-median' && samplesInScope > 0 && targets.length - samplesInScope >= 3;
  const roleResume = Boolean(method && !program) && !roleRunning && rows.length > 0 && roleLeft > 0 && roleLeft < targets.length;
  const roleFinished = !roleRunning && rows.length > 0 && targets.length > 0 && roleLeft === 0;
  const runRole = (fresh: boolean) => {
    if (!method) return;
    return perform(async signal => {
      const allTargetIds = targets.map(photo => photo.id);
      const targetIdSet = new Set(allTargetIds);
      if (fresh) {
        batchThumbPool.current.revokeAll();
        batchThumbs.current = new WeakMap();
      } else {
        for (const row of rows) {
          if (targetIdSet.has(row.photoId)) continue;
          const pair = batchThumbs.current.get(row);
          if (pair) {
            batchThumbPool.current.revoke(pair.before);
            batchThumbPool.current.revoke(pair.after);
          }
        }
      }
      const next: ProjectRoleBatchRow[] = fresh ? [] : rows.filter(row => targetIdSet.has(row.photoId));
      const finished = new Set(next.map(row => row.photoId));
      const ids = allTargetIds.filter(id => !finished.has(id));
      const total = next.length + ids.length;
      // The samples are matched to the set's brightness but do not vote on it, so having them in the run changes no
      // other photo's pixels.
      const toneVoters = allTargetIds.filter(id => !trainingIds.has(id));
      const sampledToneIds = toneVoters.length > MAX_ROLE_METHOD_PHOTOS
        ? sampleToneSetPhotoIds(toneVoters, MAX_ROLE_METHOD_PHOTOS)
        : null;
      const batchOptions = sampledToneIds
        ? { toneSetPhotoIds: sampledToneIds }
        : fresh && toneVoters.length === allTargetIds.length ? undefined : { toneSetPhotoIds: toneVoters };
      const usesSampledTone = Boolean(sampledToneIds && method.program.policies?.toneSync === 'set-median');
      setRows([...next]);
      if (fresh) setToneSampleSize(usesSampledTone ? sampledToneIds!.length : null);
      else setToneSampleSize(previous => (usesSampledTone ? sampledToneIds!.length : next.length ? previous : null));
      setRoleRun(total);
      setMessage(COPY.checking(next.length, total));
      // Rows and the count reach the screen at most every ~150 ms (and at the end), not once per photo.
      const progress = throttledUpdate(() => { setRows([...next]); setMessage(COPY.checking(next.length, total)); });
      try {
        // The role batch runner accepts at most 300 photos per call; larger sets run in chunks under the same Cancel
        // and share one even sample of up to 300 target ids for set-median brightness matching.
        for (let start = 0; start < ids.length; start += MAX_ROLE_METHOD_PHOTOS) {
          signal.throwIfAborted();
          await runProjectRoleBatch(method, ids.slice(start, start + MAX_ROLE_METHOD_PHOTOS), read, (row, raster, source) => {
            // Thumbnails come from the run itself; the full-size pixels are dropped after this call.
            if (source) {
              scheduleRowThumbs(batchThumbs.current, batchThumbPool.current, row, source, row.output ? raster : null, () => thumbNotify.current?.push());
            }
            next.push(row);
            progress.push();
          }, signal, batchOptions);
        }
      } catch {
        // Cancel or a failed photo keeps every photo already checked.
        progress.cancel();
        setRows([...next]);
        setRoleRun(null);
        setMessage(RUN_COPY.recipeStopped(next.length, total));
        return;
      }
      progress.cancel();
      setRows([...next]);
      setRoleRun(null);
      setMessage('');
    }, COPY.loadFailed);
  };

  const roleExport = method && ready.length && !roleRunning ? <button className={roleFinished ? PRIMARY : BUTTON} type="button" key="export"
    ref={roleFinished ? primaryButton : undefined} aria-disabled={busy || heldAfterStop || undefined}
    onClick={() => { if (!busy && !heldAfterStop) void exportReady(rows, row => reproduceApprovedRoleOutput(method, row, read), EDITED_PHOTOS_FOLDER); }}>
    <Download {...GLYPH} />{COPY.exportReady}</button> : null;
  const roleRunButton = roleRunning ? null : <button className={roleFinished && ready.length ? BUTTON : PRIMARY} type="button" key="run"
    ref={roleFinished && ready.length ? undefined : primaryButton} disabled={busy || targets.length === 0}
    {...busyRefusal(heldAfterStop, () => void runRole(!roleResume))}>{roleResume ? COPY.continueRun(roleLeft) : roleFinished ? COPY.runAgain : COPY.run}</button>;
  // Run Automation… named one automation and it is open: it is this screen's title, not a choice of one.
  const named = recorded.length === 1 && (program === recorded[0]!.program || method !== null)
    && savedMethods.every(item => item.methodId === method?.methodId) ? recorded[0]!.name : null;
  return <section className="grid gap-3 rounded bg-panel p-3" aria-label={COPY.heading} ref={panel} onFocus={event => { lastFocus.current = event.target; }}>
    {named ? <h3 className="truncate text-[13px] font-medium text-primary" title={named}>{named}</h3> : null}
    {message ? <p role="status" className={STATUS}>{message}</p> : null}
    {!remembered.length && !savedMethods.length && !recorded.length
      ? repeatGoal ? <p className="p-6 text-center text-[12px] text-secondary">{COPY.noMatch}</p>
        : <DialogEmptyState message={COPY.empty} spot="looks" /> : null}
    {recorded.length && !named ? <ul className="flex flex-wrap gap-2">{recorded.map(entry => <li key={entry.id}>
      <button className={BUTTON} type="button" disabled={busy} aria-pressed={program === entry.program}
        onClick={() => chooseProgram(entry.program, null)}>{entry.name}</button>
    </li>)}</ul> : null}
    {remembered.length ? <div className="grid gap-1">
      <p className="text-[12px] text-secondary">{COPY.remembered}</p>
      <ul className="flex flex-wrap gap-2">{remembered.map(entry => <li key={entry.entryId}>
        <button className={BUTTON} type="button" disabled={busy} onClick={() => chooseProgram(entry.roleProgram, null)}>{entry.roleProgram.name}</button>
      </li>)}</ul>
    </div> : null}
    {savedMethods.length && !named ? (() => {
      const placeholderValue = emptyMethodValue(savedMethods.map(item => item.methodId));
      return <div className="grid gap-1 text-[12px] text-secondary">
        <span>{COPY.selectMethod}</span>
        <Select
          className="h-8 w-full text-[12px] [&>span]:truncate [&>svg]:shrink-0"
          disabled={busy}
          label={COPY.selectMethod}
          onChange={value => { const next = savedMethods.find(item => item.methodId === value); if (next) chooseMethod(next); }}
          options={[
            { value: placeholderValue, label: COPY.selectMethod, disabled: true },
            ...savedMethods.map(item => ({ value: item.methodId, label: COPY.method(item.program.name, item.version) })),
          ]}
          value={method?.methodId ?? placeholderValue}
        />
      </div>;
    })() : null}
    {program || method ? <div className="mx-auto w-full max-w-xl"><StepRailV1 icons={RUN_RAIL_ICONS} label={PROJECT_RUN_RAIL_COPY.label} stages={projectRunRailV1({
      samples: program ? 'picking' : 'approved', checked: rows.length,
      left: roleRun !== null ? Math.max(0, roleRun - rows.length) : rows.length ? roleLeft : 0,
      ready: ready.length, held: held.length, running: roleRun !== null })} /></div> : null}
    {program ? <>
      <fieldset disabled={busy} className="grid gap-1">
        <legend className="flex items-center gap-2 text-[12px] text-secondary"><SamplesGlyph /><Short full={COPY.samples}>{SHORT.samples}</Short>
          <Short full={COPY.samplesPeopleHint} className={`${CHIP} ${CHIP_TONE.plain}`}><Info {...GLYPH} />{SHORT.samplesHint}</Short></legend>
        <WindowedRoleList
          items={photos}
          as="div"
          scrollClassName="max-h-60 overflow-y-auto pb-2"
          listClassName="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-x-2"
          rowHeightPx={64}
          minColWidthPx={192}
          colGapPx={8}
          dataList="samples"
          renderItem={photo => {
            const checked = sampleIdSet.has(photo.id);
            return <SamplePhotoCheckbox key={photo.id} id={photo.id} title={photo.title} thumbnail={photo.thumbnail}
              checked={checked} disabled={sampleIds.length >= 3 && !checked} onToggle={toggleSamplePhoto} />;
          }}
        />
      </fieldset>
      {/* One filled button at a time: Preview until there is a sample to approve, then Save. */}
      <button className={`${samples.length ? BUTTON : PRIMARY} w-fit`} type="button" disabled={busy || !sampleIds.length} onClick={() => void perform(async signal => {
        sampleThumbPool.current.revokeAll();
        const generation = sampleThumbPool.current.generation();
        setSamples([]); setApproved([]);
        for (const [index, id] of sampleIds.entries()) {
          setMessage(COPY.previewing(index + 1, sampleIds.length));
          const { before, sample } = await previewRoleSample(program, id, read);
          signal.throwIfAborted();
          const [rawBefore, rawAfter] = await Promise.all([
            encodeRoleThumbnail(before),
            encodeRoleThumbnail(sample.raster),
          ]);
          const beforeUrl = sampleThumbPool.current.track(rawBefore, generation);
          const afterUrl = sampleThumbPool.current.track(rawAfter, generation);
          if (signal.aborted) {
            sampleThumbPool.current.revoke(beforeUrl);
            sampleThumbPool.current.revoke(afterUrl);
            signal.throwIfAborted();
          }
          const card = { before: beforeUrl, after: afterUrl, photo: sample };
          setSamples(previous => [...previous, card]);
        }
        setMessage('');
        setPreviewed(version => version + 1);
      }, COPY.loadFailed)}>{COPY.reviewSamples}</button>
      {samples.length ? <ul className="grid gap-2 sm:grid-cols-3">{samples.map(({ before, after, photo }) => <li key={photo.photoId} className="grid min-w-0 content-start gap-2 rounded bg-control-fill p-2 text-[12px]">
        <p className="truncate font-medium" title={title(photo.photoId)}>{title(photo.photoId)}</p>
        {inspectButton(photo.photoId, samples.filter(item => item.after).map(item => item.photo.photoId), loadSample, <span className="grid min-w-0 grid-cols-2 gap-1">
          {before ? <span className="grid gap-0.5"><img alt={COPY.before} className="h-40 w-full rounded-[4px] object-contain" src={before} /><span aria-hidden="true" className="text-center text-secondary">{COPY.before}</span></span> : null}
          {after ? <span className="grid gap-0.5"><img alt={COPY.after} className="h-40 w-full rounded-[4px] object-contain" src={after} /><span aria-hidden="true" className="text-center text-secondary">{COPY.after}</span></span> : null}
        </span>, !after)}
        {after ? <Checkbox rowClassName="min-h-9" disabled={busy} label={COPY.approve}
          checked={approved.includes(photo)} onChange={event => setApproved(event.target.checked
            ? [...approved, photo] : approved.filter(item => item !== photo))} />
          : <div className="grid gap-1"><span>{COPY.reasons(photo.confidence.reasons)}</span>
            <button className={BUTTON} type="button" disabled={busy} onClick={() => {
              sampleThumbPool.current.revoke(before);
              sampleThumbPool.current.revoke(after);
              setSampleIds(sampleIds.filter(id => id !== photo.photoId));
              setSamples(samples.filter(item => item.photo.photoId !== photo.photoId));
              setApproved(approved.filter(item => item.photoId !== photo.photoId));
            }}>{COPY.pickAnother}</button></div>}
      </li>)}</ul> : null}
      {samples.length ? <div className="flex flex-wrap items-center gap-2" ref={approveRow}>
      <button className={PRIMARY} type="button" disabled={busy || !stored || !approved.length} title={!approved.length ? COPY.saveHint : undefined} onClick={() => void perform(async signal => {
        const fresh: ProjectRolePhoto[] = [];
        for (const photo of approved) {
          const { sample } = await previewRoleSample(program, photo.photoId, read);
          signal.throwIfAborted();
          if (!photo.raster || !sample.raster || photo.sourceDigest !== sample.sourceDigest || photo.outputDigest !== sample.outputDigest) {
            throw new Error();
          }
          fresh.push(sample);
        }
        const next = await synthesizeProjectRoleMethod(program, fresh, method ?? undefined);
        signal.throwIfAborted();
        if (!next || !stored || !await saveProjectRoleMethod(project, stored.incarnation, next, () => !signal.aborted)) throw new Error();
        const current = await listProjectRoleMethods(project);
        signal.throwIfAborted();
        setStored(current);
        chooseMethod(next);
      }, COPY.savingFailed)}>{COPY.save}</button>
      {!approved.length ? <p className="text-[12px] text-secondary">{COPY.saveHint}</p> : null}
      </div> : null}
    </> : null}
    {method && !program ? <>
      {roleRunning ? <RunProgress done={rows.length} total={roleRun} />
        : rows.length ? <RunResult summary={COPY.summary(ready.length, held.length)} />
          : <p className={SCOPE}>{!targets.length ? COPY.batchNone : selectedSet.size ? COPY.batchScopeSelected(targets.length, samplesInScope) : COPY.batchScope(targets.length, samplesInScope)}</p>}
      {samplesMatched && !roleRunning ? <p className="text-[12px] text-secondary">{COPY.samplesMatched}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {roleFinished ? [roleExport, roleRunButton] : [roleRunButton, roleExport]}
        {/* At the far end, never where Export and Run arrive: a late press on Stop must not start one. */}
        {busy ? <button className={`${BUTTON} ml-auto`} type="button" ref={stopButton} onBlur={() => setStopFocused(false)} onFocus={() => setStopFocused(true)} onClick={() => activity.current?.abort()}>
          <X {...GLYPH} />{roleRunning ? RUN_COPY.recipeStop : RUN_COPY.recipeCancel}</button> : null}
        {roleRunning ? null : <button className={BUTTON} type="button" disabled={busy} onClick={() => chooseProgram(method.program, method)}>{COPY.replace}</button>}
      </div>
      {rows.length && toneSampleSize !== null && rows.some(row => !row.confidence.reasons.includes('tone-set-unavailable'))
        ? <p className="text-[12px] text-secondary">{sampledBrightnessNote(toneSampleSize)}</p> : null}
      {ready.length ? <details className="group text-[12px]" open>
        <summary className={`${SUMMARY} text-primary`}><SummaryChevron /><CircleCheck data-glyph="ready" {...GLYPH} className={`${GLYPH.className} mr-1 text-success`} /><Short full={`${COPY.ready} (${ready.length})`}>{SHORT.readyTitle} · {ready.length}</Short></summary>
        <WindowedRoleList
          items={ready}
          {...READY_TILE}
          dataList="ready"
          renderItem={row => <li key={row.photoId} className="grid gap-1 rounded bg-control-fill p-1.5">
            {inspectButton(row.photoId, ready.map(item => item.photoId), loadRole, rowThumbPair(row.photoId))}
            <span className="flex items-center gap-1"><span className="min-w-0 flex-1 truncate" title={title(row.photoId)}>{title(row.photoId)}</span>
            <Tooltip content={COPY.exportCopy} side="bottom"><button aria-label={COPY.exportCopy} aria-description={title(row.photoId)} className={ICON_BUTTON} type="button" disabled={busy} onClick={() => void exportCopy(row.photoId,
              () => reproduceApprovedRoleOutput(method, row, read))}><Download {...GLYPH} /></button></Tooltip></span>
          </li>}
        />
      </details> : null}
      {held.length ? <div className="grid gap-2">
        <h4 className="flex items-center gap-1 text-[12px] font-medium text-warn"><CirclePause data-glyph="held" {...GLYPH} /><Short full={COPY.held}>{SHORT.heldTitle} · {held.length}</Short></h4>
        <WindowedRoleList
          items={held}
          scrollClassName="max-h-48 overflow-y-auto pb-2 text-[12px]"
          listClassName="grid gap-1"
          rowHeightPx={44}
          rowGapPx={4}
          dataList="held"
          renderItem={row => <li key={row.photoId} className="flex flex-wrap items-center gap-2">
            {rowThumbPair(row.photoId, undefined, 'h-10 w-10')}
            <strong>{title(row.photoId)}</strong> · {(() => {
              const sentence = COPY.reasons(row.confidence.reasons);
              const [kind, Icon] = reasonGlyph(row.confidence.reasons);
              return <span className="inline-flex items-center gap-1"><span data-glyph={kind} className="inline-flex"><Icon {...GLYPH} /></span>{sentence}</span>;
            })()}
            {onOpenInAsk ? <button className={`${BUTTON} ml-2`} type="button" disabled={busy} title={PROJECT_METHODS_COPY.openInAskHelp}
              onClick={() => onOpenInAsk(row.photoId)}>{PROJECT_METHODS_COPY.openInAsk}</button> : null}
          </li>}
        />
      </div> : null}
    </> : null}
    <input type="file" ref={queueFile} hidden accept="application/json,.json" onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (!file) return;
      void perform(async signal => {
        if (file.size > 512_000) throw new Error();
        const next = readMethodReviewQueue(JSON.parse(await file.text()));
        signal.throwIfAborted();
        if (!next) throw new Error();
        setQueue(next);
      }, COPY.queueFailed);
    }} />
    <details className="group text-[12px]">
      <summary className={`${SUMMARY} text-secondary`}><SummaryChevron />{COPY.more}</summary>
      <div className="flex flex-wrap gap-2">
      {roleResume ? <button className={`${BUTTON} mt-1`} type="button" disabled={busy || targets.length === 0}
        onClick={() => void runRole(true)}>{COPY.startOver}</button> : null}
      {method && !program && held.length ? <button className={`${BUTTON} mt-1`} type="button" disabled={busy || !stored} onClick={() => void perform(async signal => {
          const next = projectRoleReviewQueue(method!.contentDigest, held);
          if (!next || !stored || !await saveProjectRoleQueue(project, stored.incarnation, method!, next, () => !signal.aborted)) throw new Error();
          signal.throwIfAborted();
          setQueue(next);
          setStored(await listProjectRoleMethods(project));
        }, COPY.queueFailed)}>{COPY.saveQueue}</button> : null}
      {method && !program ? <button className={`${BUTTON} mt-1`} type="button" disabled={busy}
        onClick={() => saveTextFile(`${filename(method.program.name)}.role-method.json`, JSON.stringify(method))}>{COPY.exportMethod}</button> : null}
      <button className={`${BUTTON} mt-1`} type="button" disabled={busy} onClick={() => queueFile.current?.click()}>{COPY.openQueue}</button>
      </div>
    </details>
    {queue ? <section aria-label={COPY.queue} className="grid gap-1 rounded bg-control-fill p-2 text-[12px]">
      <h4 className="font-medium tabular-nums">{COPY.queue} ({queue.requests.length})</h4>
      <p>{COPY.queueDetail}</p>
      <ul className="grid max-h-40 gap-1 overflow-y-auto pb-2">{queue.requests.map(request => <li key={request.photo}>
        {title(request.photo)} · {request.reasons.map(COPY.reason).join(' ')}
      </li>)}</ul>
    </section> : null}
    {inspector}
  </section>;
}
