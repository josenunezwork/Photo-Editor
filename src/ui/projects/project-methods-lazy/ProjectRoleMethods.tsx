import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleCheck, CirclePause, FolderDown, Play, Scan, TriangleAlert, Type, User, X, type LucideIcon } from 'lucide-react';
import { downloadBlob, saveTextFile, uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { projectRoleReviewQueue, readMethodReviewQueue, type MethodReviewQueue } from '@/lib/automation/generalImage/methodEscalation';
import type * as RoleMethodLibrary from '@/lib/automation/generalImage/projectRoleMethodLibrary';
import type * as RoleMethodMemory from '@/lib/automation/generalImage/projectRoleMethodMemory';
import type * as RoleBatch from '@/lib/automation/generalImage/projectRoleBatch';
import type * as RoleSynthesis from '@/lib/automation/generalImage/projectMethodSynthesis';
import type * as RecordedPrograms from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import type * as RecordedRoute from '@/ui/projects/recorded-lazy/projectRunAutomationRoute';
import type * as RecordedProjectRun from '@/lib/automation/recorded/recordedProjectRun';
import type { RecordedProjectPhotoReaderV1, RecordedProjectRunRowV1 } from '@/lib/automation/recorded/recordedProjectRun';
import { RECORDED_HOLD_REASON_COPY, recordedFontMissingSentenceV1, type RecordedHoldReasonKeyV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import { ProjectRunAutomationRefusal } from '@/ui/projects/recorded-lazy/ProjectRunAutomationPicker';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';
import type { ProjectRoleBatchRow, ProjectRolePhotoReader } from '@/lib/automation/generalImage/projectRoleBatch';
import type { ProjectRoleMethod, ProjectRolePhoto } from '@/lib/automation/generalImage/projectMethodSynthesis';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodSourceReader } from './projectMethodFlow';
import { rgbaPreviewDataUrl } from './projectMethodPreviewThumb';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';
import { recordedAutoPickV1 } from './recordedMethodMatch';
import { PROJECT_METHODS_COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY } from './projectMethodsStyles';
import type { LocalSegmentationRuntime as PeopleRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

/** One page-thread selfie runtime shared by every project people check. */
let peopleRuntime = null as PeopleRuntime | null;

/**
 * The project run's people check on one photo's working frame: a face, or a body outline covering a large share of
 * the frame, is 'detected'; a few body-outline pixels on a plain product are not (projectPhotoPeopleV1). Throws when
 * the model cannot run.
 */
async function checkPeople(source: { width: number; height: number; rgba: Uint8Array }): Promise<'detected' | 'clear'> {
  const [{ detectProjectPhotoPeople, localProjectPhotoPeopleModel }, { LocalSegmentationRuntime }] = await Promise.all([
    import('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer'),
    import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime'),
  ]);
  const working = localMethodWorkingSource(source);
  peopleRuntime ??= new LocalSegmentationRuntime();
  return detectProjectPhotoPeople({ width: working.width, height: working.height,
    rgba: new Uint8Array(working.data.buffer, working.data.byteOffset, working.data.byteLength) }, localProjectPhotoPeopleModel(peopleRuntime));
}

interface Sample {
  readonly before: string | null;
  readonly after: string | null;
  readonly photo: ProjectRolePhoto;
}

interface RowThumbs { readonly before: string | null; readonly after: string | null }

const thumb = (raster: Raster | null) => raster && rgbaPreviewDataUrl({ ...raster, rgba: raster.data });
const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
/** Lives here so the button needs no lazy chunk; the export module owns the rest of its copy. */
const EXPORT_ALL_READY = 'Export all ready';
const GLYPH = { width: 14, height: 14, strokeWidth: 2, 'aria-hidden': true, className: 'inline-block shrink-0 align-[-2px]' } as const;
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
    // The recorded sentence says "open the photo"; here the button beside it says Open in editor.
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
/** Three sample slots, one filled (24 grid, stroke 2, currentColor). */
const SamplesGlyph = () => <svg data-glyph="samples" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-1 inline-block shrink-0 align-[-2px]">
  <rect x="2" y="7" width="5.5" height="10" rx="1" fill="currentColor" /><rect x="9.25" y="7" width="5.5" height="10" rx="1" /><rect x="16.5" y="7" width="5.5" height="10" rx="1" />
</svg>;
/** Photo stack with a record dot, for the empty state. */
const EmptyGlyph = () => <svg data-glyph="empty" aria-hidden="true" viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor"
  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-secondary">
  <path d="M6 4h12" /><rect x="3" y="7" width="15" height="13" rx="2" /><path d="m3 17 4-4 3 3 2-2 6 6" /><circle cx="19.5" cy="6.5" r="2.5" fill="currentColor" />
</svg>;

interface RoleRuntime {
  readonly library: typeof RoleMethodLibrary;
  readonly memory: typeof RoleMethodMemory;
  readonly batch: typeof RoleBatch;
  readonly synthesis: typeof RoleSynthesis;
  readonly recorded: typeof RecordedPrograms;
  readonly route: typeof RecordedRoute;
  readonly projectRun: typeof RecordedProjectRun;
}

// The role runner shares the image task's code, so Project Methods fetches it when this panel opens
// instead of carrying it in the Project Methods closure.
async function loadRoleRuntime(): Promise<RoleRuntime> {
  const [library, memory, batch, synthesis, recorded, route, projectRun] = await Promise.all([
    import('@/lib/automation/generalImage/projectRoleMethodLibrary'),
    import('@/lib/automation/generalImage/projectRoleMethodMemory'),
    import('@/lib/automation/generalImage/projectRoleBatch'),
    import('@/lib/automation/generalImage/projectMethodSynthesis'),
    import('@/ui/projects/recorded-lazy/projectRunAutomationPrograms'),
    import('@/ui/projects/recorded-lazy/projectRunAutomationRoute'),
    import('@/lib/automation/recorded/recordedProjectRun'),
  ]);
  return { library, memory, batch, synthesis, recorded, route, projectRun };
}

const filename = (title: string) => title.replace(/\.[a-z0-9]+$/i, '').replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0, 80) || 'Photo';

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
  const [method, setMethod] = useState<ProjectRoleMethod | null>(null);
  const [program, setProgram] = useState<RoleProgram | null>(null);
  const [sampleIds, setSampleIds] = useState<readonly string[]>([]);
  const [samples, setSamples] = useState<readonly Sample[]>([]);
  const [approved, setApproved] = useState<readonly ProjectRolePhoto[]>([]);
  const [rows, setRows] = useState<readonly ProjectRoleBatchRow[]>([]);
  const [queue, setQueue] = useState<MethodReviewQueue | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [recipeRows, setRecipeRows] = useState<readonly RecordedProjectRunRowV1[]>([]);
  const [rowThumbs, setRowThumbs] = useState<ReadonlyMap<string, RowThumbs>>(new Map());
  /** Thumbnails made during a run from the rendered pixels, keyed by that run's row object (never matches another run). */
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
  const title = (id: string) => photos.find(photo => photo.id === id)?.title ?? id;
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
    return { automation, blocker };
  }, [runtime, recipeAutomationId]);
  const goals = new Set([repeatGoal, ...recorded.map(entry => entry.program.description)].filter(Boolean).map(value => normalized(value!)));
  const savedMethods = stored?.methods.filter(item => !repeatGoal || goals.has(normalized(item.program.description))) ?? [];

  useEffect(() => {
    let active = true;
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
    return () => { active = false; activity.current?.abort(); activity.current = null; };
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
      return { source: raster, peopleChecked: await checkPeople(source) };
    } catch {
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
      return { ...pixels, peopleChecked: await checkPeople(source) === 'detected' ? 'detected' : 'none' };
    } catch {
      return { ...pixels, peopleChecked: 'unavailable' };
    }
  };

  function chooseProgram(next: RoleProgram, previous: ProjectRoleMethod | null) {
    setProgram(next);
    setMethod(previous);
    setSampleIds([]);
    setSamples([]);
    setApproved([]);
    setRows([]);
    setQueue(null);
    setMessage('');
  }

  function chooseMethod(next: ProjectRoleMethod) {
    setProgram(null);
    setMethod(next);
    setRows([]);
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

  // Small before/after thumbnails for each checked photo. A row the run rendered takes them from the pixels the run
  // handed over (`batchThumbs`); any other row (held, or not from that run) is previewed one photo at a time after the
  // check finishes. Only the bounded preview data URLs are kept; full-size pixels are dropped as soon as each
  // thumbnail is made.
  const rowsProgram = method?.program ?? null;
  useEffect(() => {
    const fromBatch = new Map<string, RowThumbs>();
    for (const row of rows) {
      const entry = batchThumbs.current.get(row);
      if (entry) fromBatch.set(row.photoId, entry);
    }
    setRowThumbs(fromBatch);
    if (!runtime || !rowsProgram || !rows.length) return;
    const controller = new AbortController();
    void (async () => {
      for (const row of rows) {
        if (controller.signal.aborted) return;
        if (fromBatch.has(row.photoId)) continue;
        const result = await runtime.batch.previewRoleSample(rowsProgram, row.photoId, read, row.setSummary).catch(() => null);
        if (controller.signal.aborted) return;
        const entry = { before: thumb(result?.before ?? null), after: thumb(result?.sample.raster ?? null) };
        setRowThumbs(previous => new Map(previous).set(row.photoId, entry));
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` is recreated each render; rows change per run.
  }, [runtime, rowsProgram, rows]);

  const training = new Set(method?.proof.samples.map(sample => sample.photoId));
  const targets = photos.filter(photo => !training.has(photo.id) && (!selectedIds.length || selectedIds.includes(photo.id)));
  const ready = rows.filter(row => row.output !== null);
  const held = rows.filter(row => row.output === null);
  const recipeTargets = photos.filter(photo => !selectedIds.length || selectedIds.includes(photo.id));
  const recipeReady = recipeRows.filter(row => row.output !== null);
  const recipeHeld = recipeRows.filter(row => row.output === null);

  if (!runtime) return <section className="grid gap-2 rounded border border-border bg-panel-raised p-3" aria-busy={!message} aria-label={COPY.heading}>
    <p role="status" className="text-xs text-secondary">{message || COPY.loading}</p>
  </section>;
  const { listProjectRoleMethods, saveProjectRoleMethod, saveProjectRoleQueue } = runtime.library;
  const { previewRoleSample, reproduceApprovedRoleOutput, runProjectRoleBatch } = runtime.batch;
  const { MAX_ROLE_METHOD_PHOTOS, synthesizeProjectRoleMethod } = runtime.synthesis;

  const rowThumbPair = (photoId: string) => {
    const name = title(photoId);
    const pair = rowThumbs.get(photoId);
    const cell = (src: string | null | undefined, label: string) => src
      ? <img alt={label} className="h-10 w-10 shrink-0 rounded-sm object-contain" src={src} />
      : <span role="img" aria-label={label} className="grid h-10 w-10 shrink-0 place-items-center rounded-sm border border-border text-[10px] text-secondary"
        aria-busy={!pair}>{pair ? COPY.noResult : ''}</span>;
    return <span className="flex gap-1">{cell(pair?.before, COPY.rowBefore(name))}{cell(pair?.after, COPY.rowAfter(name))}</span>;
  };

  if (recipe) {
    const { automation, blocker } = recipe;
    const { RECORDED_PROJECT_RUN_MAX_PHOTOS, reproduceRecordedProjectOutputV1, runRecordedProjectBatchV1 } = runtime.projectRun;
    const total = recipeTargets.length;
    const firstPhoto = recipeTargets[0]?.id;
    // Known from the steps alone: the runner would hold every photo, so there is no run to offer.
    if (blocker) return <section className="grid gap-2 rounded border border-border bg-panel-raised p-3" aria-label={COPY.heading}>
      <ProjectRunAutomationRefusal blocker={blocker} name={automation.name} />
      {onOpenInEditor && firstPhoto ? <div><button className={BUTTON} type="button"
        onClick={event => onOpenInEditor(firstPhoto, event.currentTarget)}>{RUN_COPY.openInEditor}</button></div> : null}
    </section>;
    return <section className="grid gap-2 rounded border border-border bg-panel-raised p-3" aria-label={COPY.heading}>
      <p className="text-xs text-secondary">{total ? RUN_COPY.recipeScope(total) : RUN_COPY.recipeNoPhotos}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button className={PRIMARY} type="button" disabled={busy || total === 0 || total > RECORDED_PROJECT_RUN_MAX_PHOTOS}
          onClick={() => void perform(async signal => {
            const next: RecordedProjectRunRowV1[] = [];
            setRecipeRows([]);
            setMessage(COPY.checking(0, total));
            signal.addEventListener('abort', () => setMessage(RUN_COPY.recipeStopped(next.length, total)), { once: true });
            // Rasters are dropped here: export re-renders a ready photo and checks it against its digests.
            await runRecordedProjectBatchV1(automation, recipeTargets.map(photo => photo.id), readRecorded, row => {
              next.push(row);
              setRecipeRows([...next]);
              setMessage(COPY.checking(next.length, total));
            }, signal);
            setMessage('');
          }, COPY.loadFailed)}><Play {...GLYPH} className={`${GLYPH.className} mr-1`} />{RUN_COPY.recipeRun}</button>
        {busy ? <button className={BUTTON} type="button" onClick={() => activity.current?.abort()}>
          <X {...GLYPH} className={`${GLYPH.className} mr-1`} />{RUN_COPY.recipeCancel}</button> : null}
      </div>
      {total > RECORDED_PROJECT_RUN_MAX_PHOTOS ? <p className="text-xs text-secondary">{COPY.chooseFewer}</p> : null}
      {recipeRows.length && !busy ? <p className="text-xs font-medium">{COPY.summary(recipeReady.length, recipeHeld.length)}</p> : null}
      {recipeReady.length && !busy ? <div><button className={BUTTON} type="button"
        onClick={() => void perform(async signal => {
          const { EXPORT_ALL_COPY, browserDirectoryPicker, exportAllRecordedReady } = await import('./projectRecordedExportAll');
          setMessage(EXPORT_ALL_COPY.progress(0, recipeReady.length));
          try {
            const result = await exportAllRecordedReady(recipeRows, {
              reproduce: row => reproduceRecordedProjectOutputV1(automation, row, readRecorded),
              encode: encodeRgba8Png, title, pickDirectory: browserDirectoryPicker(), download: downloadBlob,
              onProgress: (done, count) => setMessage(EXPORT_ALL_COPY.progress(done, count)), signal,
            });
            setMessage(EXPORT_ALL_COPY.done(result));
          } catch (error) {
            // Closing the folder picker is not a failure.
            if (error instanceof DOMException && error.name === 'AbortError') { setMessage(''); return; }
            setMessage(EXPORT_ALL_COPY.failed);
          }
        }, COPY.exportFailed)}><FolderDown {...GLYPH} className={`${GLYPH.className} mr-1`} />{EXPORT_ALL_READY}</button></div> : null}
      {recipeReady.length ? <details className="text-xs">
        <summary className="focus-ring cursor-pointer"><CircleCheck data-glyph="ready" {...GLYPH} className={`${GLYPH.className} mr-1 text-success`} />{COPY.ready} ({recipeReady.length})</summary>
        <ul className="grid gap-1">{recipeReady.map(row => <li key={row.photoId} className="flex flex-wrap items-center gap-2">
          <span>{title(row.photoId)}</span>
          <button className={BUTTON} type="button" disabled={busy} onClick={() => void perform(async signal => {
            const raster = await reproduceRecordedProjectOutputV1(automation, row, readRecorded);
            signal.throwIfAborted();
            if (!raster) throw new Error();
            downloadBlob(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png(raster))], { type: 'image/png' }), `${filename(title(row.photoId))}-result.png`);
          }, COPY.exportFailed)}>{COPY.exportCopy}</button>
        </li>)}</ul>
      </details> : null}
      {recipeHeld.length ? <div className="grid gap-1">
        <h4 className="flex items-center gap-1 text-xs font-medium"><CirclePause data-glyph="held" {...GLYPH} />{COPY.held}</h4>
        {recordedHoldGroups(recipeHeld, new Set(automation.steps.filter(step => step.kind === 'document' && step.literal.type === 'add-text-layer').map(step => step.id))).map(({ key, reason, photoIds, sentence, textStep }) => {
          const [kind, Icon] = recordedReasonGlyph([reason], textStep);
          return <details key={key} className="text-xs">
            <summary className="focus-ring cursor-pointer"><span data-glyph={kind} className="mr-1 inline-flex align-[-2px]"><Icon {...GLYPH} /></span>{RUN_COPY.heldGroup(sentence, photoIds.length)}</summary>
            <ul className="grid max-h-48 gap-1 overflow-y-auto pl-5">{photoIds.map(photoId => <li key={photoId} className="flex flex-wrap items-center gap-2">
              <span>{title(photoId)}</span>
              {onOpenInEditor ? <button className={BUTTON} type="button" disabled={busy}
                onClick={event => onOpenInEditor(photoId, event.currentTarget)}>{RUN_COPY.openInEditor}</button>
                : onOpenInAsk ? <button className={BUTTON} type="button" disabled={busy} title={PROJECT_METHODS_COPY.openInAskHelp}
                  onClick={() => onOpenInAsk(photoId)}>{PROJECT_METHODS_COPY.openInAsk}</button> : null}
            </li>)}</ul>
          </details>;
        })}
      </div> : null}
      {message ? <p role="status" className="text-xs text-secondary">{message}</p> : null}
    </section>;
  }

  return <section className="grid gap-2 rounded border border-border bg-panel-raised p-3" aria-label={COPY.heading}>
    {!remembered.length && !savedMethods.length && !recorded.length
      ? repeatGoal ? <p className="text-xs text-secondary">{COPY.noMatch}</p>
        : <div className="flex items-center gap-2"><EmptyGlyph /><p className="text-xs text-secondary">{COPY.empty}</p></div> : null}
    {recorded.length ? <ul className="flex flex-wrap gap-2">{recorded.map(entry => <li key={entry.id}>
      <button className={BUTTON} type="button" disabled={busy} aria-pressed={program === entry.program}
        onClick={() => chooseProgram(entry.program, null)}>{entry.name}</button>
    </li>)}</ul> : null}
    {remembered.length ? <div className="grid gap-1">
      <p className="text-xs text-secondary">{COPY.remembered}</p>
      <ul className="flex flex-wrap gap-2">{remembered.map(entry => <li key={entry.entryId}>
        <button className={BUTTON} type="button" disabled={busy} onClick={() => chooseProgram(entry.roleProgram, null)}>{entry.roleProgram.name}</button>
      </li>)}</ul>
    </div> : null}
    {savedMethods.length ? <label className="grid gap-1 text-xs text-secondary">{COPY.selectMethod}
      <select value={method?.methodId ?? ''} disabled={busy} className={BUTTON}
        onChange={event => { const next = savedMethods.find(item => item.methodId === event.target.value); if (next) chooseMethod(next); }}>
        <option value="" disabled>{COPY.selectMethod}</option>
        {savedMethods.map(item => <option key={item.methodId} value={item.methodId}>{COPY.method(item.program.name, item.version)}</option>)}
      </select>
    </label> : null}
    {program ? <>
      <fieldset disabled={busy} className="grid gap-1">
        <legend className="text-xs text-secondary"><SamplesGlyph />{COPY.samples}</legend>
        <p className="text-xs text-secondary">{COPY.samplesPeopleHint}</p>
        <div className="grid max-h-40 grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-x-2 overflow-y-auto">
          {photos.map(photo => <label key={photo.id} className="flex min-h-8 items-center gap-2 text-xs">
            <input type="checkbox" checked={sampleIds.includes(photo.id)} disabled={sampleIds.length >= 3 && !sampleIds.includes(photo.id)}
              onChange={event => {
                setSampleIds(event.target.checked ? [...sampleIds, photo.id] : sampleIds.filter(id => id !== photo.id));
                setSamples([]); setApproved([]);
              }} />
            <span className="truncate" title={photo.title}>{photo.title}</span>
          </label>)}
        </div>
      </fieldset>
      <button className={BUTTON} type="button" disabled={busy || !sampleIds.length} onClick={() => void perform(async signal => {
        setSamples([]); setApproved([]);
        for (const id of sampleIds) {
          const { before, sample } = await previewRoleSample(program, id, read);
          signal.throwIfAborted();
          const card = { before: thumb(before), after: thumb(sample.raster), photo: sample };
          setSamples(previous => [...previous, card]);
        }
      }, COPY.loadFailed)}>{COPY.reviewSamples}</button>
      {samples.length ? <ul className="grid gap-2 sm:grid-cols-3">{samples.map(({ before, after, photo }) => <li key={photo.photoId} className="grid min-w-0 content-start gap-2 rounded border border-border p-2 text-xs">
        <p className="truncate font-medium" title={title(photo.photoId)}>{title(photo.photoId)}</p>
        <div className="grid min-w-0 grid-cols-2 gap-1">
          {before ? <figure className="grid gap-0.5"><img alt={COPY.before} className="h-28 w-full object-contain" src={before} /><figcaption aria-hidden="true" className="text-secondary">{COPY.before}</figcaption></figure> : null}
          {after ? <figure className="grid gap-0.5"><img alt={COPY.after} className="h-28 w-full object-contain" src={after} /><figcaption aria-hidden="true" className="text-secondary">{COPY.after}</figcaption></figure> : null}
        </div>
        {after ? <label className="flex min-h-9 items-center gap-2"><input type="checkbox" disabled={busy}
          checked={approved.includes(photo)} onChange={event => setApproved(event.target.checked
            ? [...approved, photo] : approved.filter(item => item !== photo))} />{COPY.approve}</label>
          : <div className="grid gap-1"><span>{COPY.reasons(photo.confidence.reasons)}</span>
            <button className={BUTTON} type="button" disabled={busy} onClick={() => {
              setSampleIds(sampleIds.filter(id => id !== photo.photoId));
              setSamples(samples.filter(item => item.photo.photoId !== photo.photoId));
              setApproved(approved.filter(item => item.photoId !== photo.photoId));
            }}>{COPY.pickAnother}</button></div>}
      </li>)}</ul> : null}
      <button className={PRIMARY} type="button" disabled={busy || !stored || !approved.length} onClick={() => void perform(async signal => {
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
      {!approved.length ? <p className="text-xs text-secondary">{COPY.saveHint}</p> : null}
    </> : null}
    {method && !program ? <>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-secondary">{COPY.batchScope(targets.length)}</p>
        <button className={PRIMARY} type="button" disabled={busy || targets.length === 0 || targets.length > MAX_ROLE_METHOD_PHOTOS}
          onClick={() => void perform(async signal => {
            setRows([]);
            const next: ProjectRoleBatchRow[] = [];
            await runProjectRoleBatch(method, targets.map(photo => photo.id), read, (row, raster, source) => {
              // A ready row's thumbnails come from the run itself; held rows are previewed afterwards as before.
              if (row.output && raster && source) batchThumbs.current.set(row, { before: thumb(source), after: thumb(raster) });
              next.push(row);
              setMessage(COPY.checking(next.length, targets.length));
            }, signal);
            setRows(next);
            setMessage('');
          }, COPY.loadFailed)}>{COPY.run}</button>
        <button className={BUTTON} type="button" disabled={busy} onClick={() => chooseProgram(method.program, method)}>{COPY.replace}</button>
        <button className={BUTTON} type="button" disabled={busy} onClick={() => saveTextFile(`${filename(method.program.name)}.role-method.json`, JSON.stringify(method))}>{COPY.exportMethod}</button>
      </div>
      {targets.length > MAX_ROLE_METHOD_PHOTOS ? <p className="text-xs text-secondary">{COPY.chooseFewer}</p> : null}
      {rows.length ? <p className="text-xs font-medium">{COPY.summary(ready.length, held.length)}</p> : null}
      {ready.length ? <details className="text-xs">
        <summary className="focus-ring cursor-pointer"><CircleCheck data-glyph="ready" {...GLYPH} className={`${GLYPH.className} mr-1 text-success`} />{COPY.ready} ({ready.length})</summary>
        <ul className="grid gap-1">{ready.map(row => <li key={row.photoId} className="flex flex-wrap items-center gap-2">
          {rowThumbPair(row.photoId)}
          <span>{title(row.photoId)}</span>
          <button className={BUTTON} type="button" disabled={busy} onClick={() => void perform(async signal => {
            const raster = await reproduceApprovedRoleOutput(method, row, read);
            signal.throwIfAborted();
            if (!raster) throw new Error();
            downloadBlob(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png(raster))], { type: 'image/png' }), `${filename(title(row.photoId))}-result.png`);
          }, COPY.exportFailed)}>{COPY.exportCopy}</button>
        </li>)}</ul>
      </details> : null}
      {ready.length > 1 && typeof window.showDirectoryPicker === 'function' ? <button className={BUTTON} type="button" disabled={busy}
        onClick={() => void perform(async signal => {
          const parent = await window.showDirectoryPicker!({ mode: 'readwrite' }).catch(() => null);
          if (!parent) return;
          signal.throwIfAborted();
          const directory = await parent.getDirectoryHandle(`Edited Photos ${crypto.randomUUID()}`, { create: true });
          let count = 0;
          try {
            for (const row of ready) {
              signal.throwIfAborted();
              const raster = await reproduceApprovedRoleOutput(method, row, read);
              signal.throwIfAborted();
              if (!raster) throw new Error();
              const bytes = uint8ArrayToArrayBuffer(encodeRgba8Png(raster));
              const file = await directory.getFileHandle(`${count + 1}-${filename(title(row.photoId))}.png`, { create: true });
              const writable = await file.createWritable?.();
              if (!writable) throw new Error();
              try {
                signal.throwIfAborted();
                await writable.write(bytes);
                signal.throwIfAborted();
                await writable.close();
                count++;
              } catch (error) { await writable.abort?.().catch(() => undefined); throw error; }
            }
            setMessage(COPY.exportDone(count));
          } catch {
            if (!signal.aborted) setMessage(COPY.exportPartial(count));
          }
        }, COPY.exportFailed)}>{COPY.exportReady}</button> : null}
      {held.length ? <div className="grid gap-2">
        <h4 className="flex items-center gap-1 text-xs font-medium"><CirclePause data-glyph="held" {...GLYPH} />{COPY.held}</h4>
        <ul className="grid max-h-48 gap-1 overflow-y-auto text-xs">{held.map(row => <li key={row.photoId} className="flex flex-wrap items-center gap-2">
          {rowThumbPair(row.photoId)}
          <strong>{title(row.photoId)}</strong> · {(() => {
            const sentence = COPY.reasons(row.confidence.reasons);
            const [kind, Icon] = reasonGlyph(row.confidence.reasons);
            return <span className="inline-flex items-center gap-1"><span data-glyph={kind} className="inline-flex"><Icon {...GLYPH} /></span>{sentence}</span>;
          })()}
          {onOpenInAsk ? <button className={`${BUTTON} ml-2`} type="button" disabled={busy} title={PROJECT_METHODS_COPY.openInAskHelp}
            onClick={() => onOpenInAsk(row.photoId)}>{PROJECT_METHODS_COPY.openInAsk}</button> : null}
        </li>)}</ul>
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
    <details className="text-xs">
      <summary className="focus-ring w-fit cursor-pointer text-secondary">{COPY.more}</summary>
      <div className="flex flex-wrap gap-2">
      {method && !program && held.length ? <button className={`${BUTTON} mt-1`} type="button" disabled={busy || !stored} onClick={() => void perform(async signal => {
          const next = projectRoleReviewQueue(method!.contentDigest, held);
          if (!next || !stored || !await saveProjectRoleQueue(project, stored.incarnation, method!, next, () => !signal.aborted)) throw new Error();
          signal.throwIfAborted();
          setQueue(next);
          setStored(await listProjectRoleMethods(project));
        }, COPY.queueFailed)}>{COPY.saveQueue}</button> : null}
      <button className={`${BUTTON} mt-1`} type="button" disabled={busy} onClick={() => queueFile.current?.click()}>{COPY.openQueue}</button>
      </div>
    </details>
    {queue ? <section aria-label={COPY.queue} className="grid gap-1 rounded border border-border p-2 text-xs">
      <h4 className="font-medium">{COPY.queue} ({queue.requests.length})</h4>
      <p>{COPY.queueDetail}</p>
      <ul className="grid max-h-40 gap-1 overflow-y-auto">{queue.requests.map(request => <li key={request.photo}>
        {title(request.photo)} · {request.reasons.map(COPY.reason).join(' ')}
      </li>)}</ul>
    </section> : null}
    {message ? <p role="status" className="text-xs text-secondary">{message}</p> : null}
  </section>;
}
