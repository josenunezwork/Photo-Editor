import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type RefObject } from 'react';
import { ChevronDown, FolderOpen, ImagePlus, Library, RotateCcw, X } from 'lucide-react';

import {
  applyTilePhotoSwap, columnsForLongEdge, DEFAULT_MOSAIC_SETTINGS, findAlternativePhotosForTile,
  MIN_MOSAIC_PHOTOS, MOSAIC_MIN_REPEAT_DISTANCE,
  type MosaicPhotoDescriptor, type MosaicPlan, type MosaicSettings, type MosaicTileShape,
} from '@/lib/image/photoMosaic/photoMosaicCore';
import { PhotoMosaicWorkerClient, type AnalyzedPhotoResult } from '@/lib/image/photoMosaic/photoMosaicWorkerClient';
import type { LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { LEAVE_QUESTION_COPY, useLeaveQuestion } from '@/ui/dialogs/useLeaveQuestion';
import { NewPhotoMosaic } from '@/ui/icons/glyphs/file';
import { Dialog, Slider, ToggleGroup } from '@/ui/primitives';
import { BUTTON_ICON_SMALL, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import {
  decodeTargetImage, exportMosaicPrintPdf, exportMosaicPrintPng, listMosaicProjects,
  loadActiveTabTarget, loadProjectMosaicSources, MOSAIC_PHOTO_ACCEPT, openMosaicInEditor,
  pickFolderFiles, sourcesFromFiles, type MosaicSourcePhotoEntry, type MosaicTargetImage,
} from './photoMosaicIO';
import { PhotoMosaicStage, type StageThumbnail } from './PhotoMosaicStage';

const DIALOG_WIDTH = 'w-[min(1160px,calc(100vw-24px))]';
const PRINT_SIZES = [6_000, 12_000, 20_000] as const;
const SHAPE_ITEMS = [{ value: 'square', label: 'Square' }, { value: '3:2', label: '3:2' }, { value: 'hexagon', label: 'Hexagon' }];
const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

function buildThumb(p: AnalyzedPhotoResult): StageThumbnail {
  let canvas: OffscreenCanvas | null = null;
  let url: string | null | undefined;
  const getCanvas = () => {
    if (canvas) return canvas;
    canvas = new OffscreenCanvas(p.thumbWidth, p.thumbHeight);
    canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' })?.putImageData(new ImageData(new Uint8ClampedArray(p.thumbRgba), p.thumbWidth, p.thumbHeight), 0, 0);
    return canvas;
  };
  const drawUrl = () => {
    const page = document.createElement('canvas');
    page.width = p.thumbWidth; page.height = p.thumbHeight;
    page.getContext('2d', { colorSpace: 'srgb' })?.drawImage(getCanvas(), 0, 0);
    return page.toDataURL('image/jpeg', 0.82);
  };
  return { photoId: p.photoId, width: p.thumbWidth, height: p.thumbHeight, getCanvas, getDataUrl: () => (url !== undefined ? url : (url = drawUrl())) };
}

function TileInspector({ onClose, onRestore, onSwap, photos, plan, sourcesById, thumbnailsById, tileIndex }: {
  readonly plan: MosaicPlan; readonly tileIndex: number; readonly photos: readonly MosaicPhotoDescriptor[];
  readonly thumbnailsById: ReadonlyMap<string, StageThumbnail>; readonly sourcesById: ReadonlyMap<string, MosaicSourcePhotoEntry>;
  readonly onSwap: (tileIdx: number, photoIdx: number) => void; readonly onRestore: (tileIdx: number) => void; readonly onClose: () => void;
}) {
  const [sharpUrl, setSharpUrl] = useState<string | null>(null);
  const assignment = plan.assignments[tileIndex], current = assignment ? photos[assignment.photoIndex] : undefined;
  const alts = useMemo(() => findAlternativePhotosForTile(plan, photos, tileIndex, 8), [photos, plan, tileIndex]);

  useEffect(() => {
    setSharpUrl(null);
    if (!current) return;
    const src = sourcesById.get(current.photoId);
    if (!src) return;
    let cancelled = false, objUrl: string | null = null;
    void src.loadFullBlob().then((blob) => { if (!cancelled) { objUrl = URL.createObjectURL(blob); setSharpUrl(objUrl); } }).catch(() => undefined);
    return () => { cancelled = true; if (objUrl) URL.revokeObjectURL(objUrl); };
  }, [current, sourcesById]);

  if (!assignment || !current) return null;
  const preview = sharpUrl ?? thumbnailsById.get(current.photoId)?.getDataUrl() ?? null;
  return (
    <div className="space-y-2.5 rounded-floating bg-control-fill p-3" data-mosaic-tile-panel="">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-medium text-primary">Selected tile</span>
          {assignment.manual ? <span className="rounded bg-accent-surface px-1.5 py-0.5 text-[10px] font-medium text-primary" data-mosaic-swapped-badge="">Swapped</span> : null}
        </div>
        <button aria-label="Close tile details" className={BUTTON_ICON_SMALL} onClick={onClose} type="button"><X aria-hidden size={13} /></button>
      </div>
      <div className="flex items-center gap-2.5">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-inner bg-canvas shadow-[0_0_0_1px_var(--hairline)]">
          {preview ? <img alt={current.name} className="block h-full w-full object-cover" src={preview} /> : null}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="truncate text-[12px] font-medium text-primary" data-mosaic-tile-name="" title={current.name}>{current.name}</div>
          <div className="text-[11px] text-secondary">{current.width} × {current.height} px</div>
          {assignment.manual ? <button className={BUTTON_SECONDARY + ' !min-h-6 !px-2 !text-[11px]'} data-mosaic-tile-restore="" onClick={() => onRestore(tileIndex)} type="button"><RotateCcw aria-hidden size={11} />Restore</button> : null}
        </div>
      </div>
      <div className="space-y-1.5">
        <span className="text-[11px] text-secondary">Good fits for this spot</span>
        <div className="grid grid-cols-4 gap-1.5" data-mosaic-swap-grid="">
          {alts.map(({ photoIndex }) => {
            const c = photos[photoIndex]!, url = thumbnailsById.get(c.photoId)?.getDataUrl();
            return (
              <button aria-label={`Swap with ${c.name}`} className="focus-ring aspect-square overflow-hidden rounded-inner bg-canvas shadow-[0_0_0_1px_var(--hairline)] transition-transform duration-[var(--mo-hover)] ease-pro hover:scale-[1.03] hover:shadow-[0_0_0_1.5px_var(--text-primary)]"
                data-mosaic-swap-candidate={photoIndex} key={c.photoId} onClick={() => onSwap(tileIndex, photoIndex)} title={c.name} type="button">
                {url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={url} /> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PhotoMosaicBody({ chooseFolderRef, chooseTargetRef, onBusyChange, onDone, onLeaveBody, onSubLayerChange, onSubtitle, registerFooter }: {
  readonly chooseFolderRef: RefObject<HTMLButtonElement>; readonly chooseTargetRef: RefObject<HTMLButtonElement>;
  readonly onBusyChange: (busy: boolean) => void; readonly onDone: () => void; readonly onLeaveBody: (body: string | null) => void;
  readonly onSubLayerChange: (open: boolean) => void; readonly onSubtitle: (text: string) => void;
  readonly registerFooter: (node: React.ReactNode) => void;
}) {
  const actions = useCanvasActions();
  const workerRef = useRef<PhotoMosaicWorkerClient | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const targetInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const manualPickRef = useRef(false);
  const baseAssignRef = useRef<readonly number[]>([]);
  const swapsRef = useRef(new Map<number, string>());
  const gridKeyRef = useRef('');

  const [projects, setProjects] = useState<readonly LibraryProject[]>([]);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [target, setTarget] = useState<MosaicTargetImage | null>(null);
  const [pickedTarget, setPickedTarget] = useState(false);
  const [loadingTarget, setLoadingTarget] = useState(true);
  const [sources, setSources] = useState<readonly MosaicSourcePhotoEntry[]>([]);
  const [analyzed, setAnalyzed] = useState<readonly AnalyzedPhotoResult[]>([]);
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, StageThumbnail>>(() => new Map());
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [settings, setSettings] = useState<MosaicSettings>(DEFAULT_MOSAIC_SETTINGS);
  const [debouncedCols, setDebouncedCols] = useState(DEFAULT_MOSAIC_SETTINGS.columns);
  const [plan, setPlan] = useState<MosaicPlan | null>(null);
  const [selectedTile, setSelectedTile] = useState<number | null>(null);
  const [printEdge, setPrintEdge] = useState<number>(12_000);
  const [busy, setBusy] = useState<{ kind: 'analyze' | 'export' | 'open'; label: string; fraction: number | null } | null>(null);
  const [matching, setMatching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;

  const getWorker = useCallback(() => (workerRef.current ??= new PhotoMosaicWorkerClient()), []);
  useEffect(() => { onBusyChange(busy !== null); }, [busy, onBusyChange]);
  useEffect(() => { onSubLayerChange(selectedTile !== null || projectsOpen); }, [onSubLayerChange, projectsOpen, selectedTile]);
  useEffect(() => { if (selectedTile !== null && sidebarRef.current) sidebarRef.current.scrollTop = 0; }, [selectedTile]);
  useEffect(() => () => { abortRef.current?.abort(); workerRef.current?.dispose(); workerRef.current = null; }, []);
  useEffect(() => { const t = window.setTimeout(() => setDebouncedCols(settings.columns), 120); return () => window.clearTimeout(t); }, [settings.columns]);

  useEffect(() => {
    if (!pickedTarget && sources.length === 0) { onLeaveBody(null); return; }
    const parts = [
      ...(pickedTarget ? ['main picture'] : []),
      ...(sources.length > 0 ? [countNoun(sources.length, pickedTarget ? 'tile photo' : 'photo')] : []),
    ];
    onLeaveBody(LEAVE_QUESTION_COPY.body(parts));
  }, [onLeaveBody, pickedTarget, sources.length]);

  useEffect(() => {
    if (!busy && selectedTile === null && !projectsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.target instanceof Element && e.target.closest('[role="alertdialog"]')) return;
      e.preventDefault(); e.stopPropagation();
      if (busy) abortRef.current?.abort();
      else if (projectsOpen) setProjectsOpen(false);
      else setSelectedTile(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, projectsOpen, selectedTile]);

  useEffect(() => {
    const ctrl = new AbortController();
    void listMosaicProjects().then((list) => { if (!ctrl.signal.aborted) setProjects(list); });
    void loadActiveTabTarget(actions, ctrl.signal).then((decoded) => { if (!ctrl.signal.aborted && !manualPickRef.current && decoded) setTarget(decoded); })
      .catch(() => undefined).finally(() => { if (!ctrl.signal.aborted) setLoadingTarget(false); });
    return () => { ctrl.abort(); };
  }, [actions]);

  const descriptors = useMemo<readonly MosaicPhotoDescriptor[]>(() => analyzed.map((p) => {
    const s = p.byShape[settings.shape];
    return { photoId: p.photoId, name: p.name, width: p.width, height: p.height, cropX: s.cropX, cropY: s.cropY, oklab3x3: s.oklab3x3 };
  }), [analyzed, settings.shape]);

  const sourcesById = useMemo(() => new Map(sources.map((e) => [e.photoId, e])), [sources]);
  const matchingPlan = plan && target && plan.assignments.length > 0 && plan.targetWidth === target.width && plan.targetHeight === target.height ? plan : null;

  useEffect(() => {
    if (matchingPlan) onSubtitle(`${countNoun(matchingPlan.assignments.length, 'tile')} · ${matchingPlan.usedUniqueCount.toLocaleString()} of ${countNoun(matchingPlan.totalPhotos, 'photo')} used`);
    else if (analyzed.length > 0 && analyzed.length < MIN_MOSAIC_PHOTOS) onSubtitle(`${analyzed.length.toString()} of ${countNoun(MIN_MOSAIC_PHOTOS, 'photo')} needed`);
    else onSubtitle('Build one picture out of many photos');
  }, [analyzed.length, matchingPlan, onSubtitle]);

  const ingest = useCallback(async (next: readonly MosaicSourcePhotoEntry[], label: string | null, append: boolean, dupes = 0) => {
    let list = next, skippedDupes = dupes;
    if (append) {
      const seen = new Set(sourcesRef.current.map((e) => e.photoId));
      list = next.filter((e) => (seen.has(e.photoId) ? (skippedDupes += 1, false) : (seen.add(e.photoId), true)));
    }
    if (list.length === 0) { setNotice(skippedDupes > 0 ? `Skipped ${countNoun(skippedDupes, 'duplicate photo')}.` : 'No supported photos found.'); return; }
    abortRef.current?.abort();
    const ctrl = new AbortController(); abortRef.current = ctrl;
    setNotice(null); if (!append) setSelectedTile(null);
    setBusy({ kind: 'analyze', label: `Reading photos… 0 of ${list.length.toString()}`, fraction: 0 });
    try {
      const items = list.map((e, index) => ({ index, photoId: e.photoId, name: e.name, blob: e.analysisBlob }));
      const reply = await getWorker().send((requestId) => ({ kind: 'analyze-batch', requestId, items }), {
        signal: ctrl.signal, onProgress: (done, total) => setBusy({ kind: 'analyze', label: `Reading photos… ${done.toString()} of ${total.toString()}`, fraction: done / Math.max(1, total) }),
      });
      if (ctrl.signal.aborted || reply.kind !== 'analyze-result') return;
      const okIds = new Set(reply.photos.map((p) => p.photoId)), valid = list.filter((e) => okIds.has(e.photoId));
      if (append) {
        setThumbs((prev) => { const m = new Map(prev); reply.photos.forEach((p) => m.set(p.photoId, buildThumb(p))); return m; });
        setSources((prev) => [...prev, ...valid]); setAnalyzed((prev) => [...prev, ...reply.photos]);
        if (label) setSourceLabel((prev) => prev ?? label);
      } else {
        setThumbs(new Map(reply.photos.map((p) => [p.photoId, buildThumb(p)])));
        setSources(valid); setAnalyzed(reply.photos); setSourceLabel(label);
        baseAssignRef.current = []; swapsRef.current.clear();
      }
      const notes = [skippedDupes > 0 ? `Skipped ${countNoun(skippedDupes, 'duplicate photo')}.` : '', reply.skipped > 0 ? `Skipped ${countNoun(reply.skipped, 'unreadable file')}.` : ''].filter(Boolean);
      if (notes.length) setNotice(notes.join(' '));
    } catch (err) { if (!isAbort(err)) setNotice(err instanceof Error ? err.message : 'Could not read those photos.'); }
    finally { if (abortRef.current === ctrl) { abortRef.current = null; setBusy(null); } }
  }, [getWorker]);

  useEffect(() => {
    if (!target || descriptors.length < MIN_MOSAIC_PHOTOS) { setPlan(null); baseAssignRef.current = []; return; }
    const cols = columnsForLongEdge(target.width, target.height, debouncedCols, settings.shape);
    const key = `${target.width.toString()}:${target.height.toString()}:${target.name}:${settings.shape}:${cols.toString()}`;
    if (gridKeyRef.current && gridKeyRef.current !== key && swapsRef.current.size > 0) {
      setNotice(`Reset ${countNoun(swapsRef.current.size, 'swapped tile')} for the new grid.`); swapsRef.current.clear();
    }
    gridKeyRef.current = key;
    const byId = new Map(descriptors.map((d, i) => [d.photoId, i]));
    const overrides: [number, number][] = [];
    for (const [t, id] of swapsRef.current) { const idx = byId.get(id); if (idx !== undefined) overrides.push([t, idx]); }
    const ctrl = new AbortController(); setMatching(true);
    const copy = new Uint8Array(target.analysisRgba);
    void getWorker().send((requestId) => ({
      kind: 'match-plan', requestId, targetWidth: target.width, targetHeight: target.height,
      targetAnalysisWidth: target.analysisWidth, targetAnalysisHeight: target.analysisHeight, targetAnalysisRgba: copy.buffer,
      shape: settings.shape, columns: cols, gapRatio: 0, photos: descriptors, manualOverrides: overrides,
    }), { transfer: [copy.buffer], signal: ctrl.signal }).then((reply) => {
      if (ctrl.signal.aborted || reply.kind !== 'match-result') return;
      baseAssignRef.current = reply.plan.assignments.map((a) => a.photoIndex);
      setPlan(reply.plan); setSelectedTile((p) => (p !== null && p < reply.plan.cells.length ? p : null));
    }).catch((err) => { if (!isAbort(err)) setNotice(err instanceof Error ? err.message : 'Could not match tiles.'); })
      .finally(() => { if (!ctrl.signal.aborted) setMatching(false); });
    return () => ctrl.abort();
  }, [debouncedCols, descriptors, getWorker, settings.shape, target]);

  const pickTargetFile = async (file: File) => {
    manualPickRef.current = true; setLoadingTarget(true);
    try { setPlan(null); setTarget(await decodeTargetImage(file, file.name)); setPickedTarget(true); setSelectedTile(null); setNotice(null); }
    catch { setNotice('Could not open that picture.'); } finally { setLoadingTarget(false); }
  };

  const runOutput = useCallback(async (kind: 'open' | 'png' | 'pdf-a2' | 'pdf-a1') => {
    if (!matchingPlan || !target || busy) return;
    abortRef.current?.abort();
    const ctrl = new AbortController(); abortRef.current = ctrl;
    setNotice(null); setBusy({ kind: kind === 'open' ? 'open' : 'export', label: kind === 'open' ? 'Opening…' : 'Preparing print file…', fraction: 0.02 });
    const ctx = { plan: matchingPlan, photos: descriptors, sourcesById, settings, targetName: target.name, worker: getWorker(), signal: ctrl.signal, onProgress: (f: number, s: string) => setBusy({ kind: kind === 'open' ? 'open' : 'export', label: s, fraction: f }) };
    try {
      if (kind === 'open') {
        if (!actions) throw new Error('The canvas is not ready yet.');
        if ((await openMosaicInEditor(ctx, actions)) && !ctrl.signal.aborted) onDone();
      } else if (kind === 'png') {
        const res = await exportMosaicPrintPng(ctx, printEdge);
        if (res && !ctrl.signal.aborted) { setNotice(`Saved ${res.fileName} (${res.width.toLocaleString()} × ${res.height.toLocaleString()} px).`); actions?.showToast?.(`Saved ${res.fileName}`, 'success'); }
      } else {
        const paper = kind === 'pdf-a2' ? 'a2' : 'a1';
        const res = await exportMosaicPrintPdf(ctx, paper);
        if (res && !ctrl.signal.aborted) { setNotice(`Saved ${res.fileName} (${paper.toUpperCase()} · 300 dpi).`); actions?.showToast?.(`Saved ${res.fileName}`, 'success'); }
      }
    } catch (err) { if (!isAbort(err)) setNotice(err instanceof Error ? err.message : 'Export did not finish.'); }
    finally { if (abortRef.current === ctrl) { abortRef.current = null; setBusy(null); } }
  }, [actions, busy, descriptors, getWorker, matchingPlan, onDone, printEdge, settings, sourcesById, target]);

  const canOutput = Boolean(matchingPlan && !busy && !matching);
  useEffect(() => {
    registerFooter(
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-[12px] text-secondary">Save for print</span>
          <div className="inline-flex items-center overflow-hidden rounded bg-button-fill">
            <div className="relative inline-flex items-center">
              <select aria-label="Long side" className="focus-ring h-8 appearance-none bg-transparent pl-2.5 pr-6 text-[12px] text-secondary" data-mosaic-print-size="" disabled={!canOutput} onChange={(e) => setPrintEdge(Number(e.target.value))} value={printEdge}>
                {PRINT_SIZES.map((edge) => <option key={edge} value={edge}>{edge.toLocaleString()} px</option>)}
              </select>
              <ChevronDown aria-hidden className="pointer-events-none absolute right-1.5 text-secondary" size={12} />
            </div>
            <button className={BUTTON_SECONDARY + ' !rounded-none !border-l !border-hairline'} data-mosaic-export-png="" disabled={!canOutput} onClick={() => void runOutput('png')} type="button">PNG</button>
          </div>
          <button className={BUTTON_SECONDARY} data-mosaic-export-a2="" disabled={!canOutput} onClick={() => void runOutput('pdf-a2')} type="button">A2 PDF</button>
          <button className={BUTTON_SECONDARY} data-mosaic-export-a1="" disabled={!canOutput} onClick={() => void runOutput('pdf-a1')} type="button">A1 PDF</button>
        </div>
        <div className="flex items-center gap-2">
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => (busy ? abortRef.current?.abort() : onDone())} type="button">{busy ? 'Stop' : 'Cancel'}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-mosaic-open-editor="" disabled={!canOutput} onClick={() => void runOutput('open')} type="button">
            <SteadyLabel busy={busy?.kind === 'open'} rest="Open in Editor" working="Opening…" />
          </button>
        </div>
      </div>,
    );
  }, [busy, canOutput, onDone, printEdge, registerFooter, runOutput]);

  const emptyMessage = loadingTarget ? 'Opening picture…' : !target ? 'Choose a main picture to start'
    : analyzed.length < MIN_MOSAIC_PHOTOS ? (analyzed.length === 0 ? `Choose a project or a folder of at least ${countNoun(MIN_MOSAIC_PHOTOS, 'photo')}.` : `Add ${countNoun(MIN_MOSAIC_PHOTOS - analyzed.length, 'more photo')} to build the mosaic.`) : null;
  const onDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault(); setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    if (files.length === 1 && !target) { await pickTargetFile(files[0]!); return; }
    const { entries, duplicates } = await sourcesFromFiles(files);
    await ingest(entries, null, sourcesRef.current.length > 0, duplicates);
  };
  const onChooseFiles = async (e: ChangeEvent<HTMLInputElement>, replace: boolean) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    if (!files.length) return;
    const label = replace ? ((files[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split('/')[0] || 'Folder') : null;
    const { entries, duplicates } = await sourcesFromFiles(files);
    await ingest(entries, label, !replace && sourcesRef.current.length > 0, duplicates);
  };

  return (
    <div className={'grid h-[clamp(440px,calc(100vh-220px),600px)] gap-4 md:grid-cols-[minmax(0,1fr)_312px] ' + (dragOver ? 'rounded-floating outline outline-2 outline-offset-2 outline-[var(--door)]' : '')}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }} onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDrop={(e) => void onDrop(e)}>
      <input accept={MOSAIC_PHOTO_ACCEPT} className="hidden" data-mosaic-target-input="" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pickTargetFile(f); }} ref={targetInputRef} type="file" />
      <input accept={MOSAIC_PHOTO_ACCEPT} className="hidden" data-mosaic-folder-input="" multiple onChange={(e) => void onChooseFiles(e, true)} ref={(el) => { folderInputRef.current = el; el?.setAttribute('webkitdirectory', ''); }} type="file" />
      <input accept={MOSAIC_PHOTO_ACCEPT} className="hidden" data-mosaic-files-input="" multiple onChange={(e) => void onChooseFiles(e, false)} ref={filesInputRef} type="file" />

      <PhotoMosaicStage busyFraction={busy ? busy.fraction : null} busyLabel={busy ? busy.label : (matching ? 'Matching tiles…' : null)} emptyMessage={emptyMessage}
        onSelectTile={setSelectedTile} onStopBusy={busy ? () => abortRef.current?.abort() : undefined} photos={descriptors} plan={matchingPlan} selectedTileIndex={selectedTile}
        settings={settings} sourcesById={sourcesById} targetHeight={target?.height ?? 900} targetPreviewUrl={target?.previewUrl ?? null} targetWidth={target?.width ?? 1200} thumbnailsById={thumbs} />

      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1" ref={sidebarRef}>
        {matchingPlan && selectedTile !== null ? (
          <TileInspector onClose={() => setSelectedTile(null)}
            onRestore={(t) => { swapsRef.current.delete(t); const orig = baseAssignRef.current[t]; if (orig !== undefined) setPlan((p) => (p ? applyTilePhotoSwap(p, descriptors, t, orig, false) : p)); }}
            onSwap={(t, pIdx) => { const ph = descriptors[pIdx]; if (ph) swapsRef.current.set(t, ph.photoId); setPlan((p) => (p ? applyTilePhotoSwap(p, descriptors, t, pIdx, true) : p)); }}
            photos={descriptors} plan={matchingPlan} sourcesById={sourcesById} thumbnailsById={thumbs} tileIndex={selectedTile} />
        ) : null}

        <section className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Main picture</div>
          <div className="flex items-center gap-2.5 rounded-floating bg-control-fill p-2.5">
            <div className="h-11 w-11 shrink-0 overflow-hidden rounded-inner bg-canvas shadow-[0_0_0_1px_var(--hairline)]">
              {target ? <img alt="" className="block h-full w-full object-contain" src={target.previewUrl} /> : <div className="grid h-full w-full place-items-center text-muted"><ImagePlus aria-hidden size={16} /></div>}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-medium text-primary" data-mosaic-target-name="">{loadingTarget && !target ? 'Opening picture…' : (target ? target.name : 'No picture chosen')}</div>
              {target ? <div className="numeric text-[11px] text-secondary">{target.width} × {target.height} px</div> : null}
            </div>
            <button className={BUTTON_SECONDARY} data-mosaic-choose-target="" onClick={() => targetInputRef.current?.click()} ref={chooseTargetRef} type="button">{target ? 'Change…' : 'Choose…'}</button>
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>Tile photos</span>
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="numeric truncate text-[11px] text-secondary" data-mosaic-photo-count="">
                {analyzed.length > 0 ? (sourceLabel ? `${analyzed.length.toLocaleString()} · ${sourceLabel}` : countNoun(analyzed.length, 'photo')) : `${MIN_MOSAIC_PHOTOS.toString()}+ needed`}
              </span>
              {analyzed.length > 0 ? <button className="focus-ring shrink-0 rounded text-[11px] text-secondary hover:text-primary hover:underline" data-mosaic-clear-photos="" disabled={busy !== null} onClick={() => { abortRef.current?.abort(); setSources([]); setAnalyzed([]); setThumbs(new Map()); setSourceLabel(null); setPlan(null); setSelectedTile(null); setNotice(null); baseAssignRef.current = []; swapsRef.current.clear(); }} type="button">Clear</button> : null}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button className={BUTTON_SECONDARY + ' !px-2 !text-[11px]'} data-mosaic-choose-folder="" onClick={() => { setProjectsOpen(false); void pickFolderFiles().then((p) => (p ? sourcesFromFiles(p.files).then(({ entries, duplicates }) => ingest(entries, p.folderName, false, duplicates)) : (typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker !== 'function' ? folderInputRef.current?.click() : undefined))).catch((err) => { if (!isAbort(err)) setNotice(err instanceof Error ? err.message : 'Could not open that folder.'); }); }} ref={chooseFolderRef} type="button"><FolderOpen aria-hidden size={13} />Folder…</button>
            <button className={BUTTON_SECONDARY + ' !px-2 !text-[11px]'} data-mosaic-choose-files="" onClick={() => filesInputRef.current?.click()} type="button"><ImagePlus aria-hidden size={13} />{analyzed.length > 0 ? 'Add…' : 'Photos…'}</button>
            <button aria-expanded={projectsOpen} className={BUTTON_SECONDARY + ' !px-2 !text-[11px]'} data-mosaic-use-project="" disabled={projects.length === 0} onClick={() => setProjectsOpen((v) => !v)} type="button"><Library aria-hidden size={13} />Project</button>
          </div>
          {projectsOpen && projects.length > 0 ? (
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-floating bg-control-fill p-1.5">
              {projects.map((p) => (
                <button className="focus-ring flex w-full items-center justify-between gap-2 rounded-inner px-2 py-1.5 text-left text-[12px] text-primary hover:bg-button-fill" data-mosaic-project-option={p.id} key={p.id} onClick={() => { setProjectsOpen(false); setBusy({ kind: 'analyze', label: `Loading ${p.name}…`, fraction: 0.05 }); void loadProjectMosaicSources(p).then((entries) => ingest(entries, p.name, false)).catch((err) => { if (!isAbort(err)) setNotice(err instanceof Error ? err.message : 'Could not read project.'); setBusy(null); }); }} type="button">
                  <span className="truncate">{p.name}</span><span className="numeric shrink-0 text-[11px] text-secondary">{p.documents.length}</span>
                </button>
              ))}
            </div>
          ) : null}
        </section>

        <section className="space-y-3">
          <div className="space-y-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Tile shape</div>
            <div className="grid"><ToggleGroup coarse="floor" items={SHAPE_ITEMS} label="Tile shape" onValueChange={(v) => setSettings((p) => ({ ...p, shape: v as MosaicTileShape }))} value={settings.shape} /></div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between text-[12px]"><span className="text-secondary">Tiles</span><span className="numeric text-primary" data-mosaic-grid-readout="">{matchingPlan ? `${matchingPlan.columns.toString()} × ${matchingPlan.rows.toString()}` : settings.columns.toString()}</span></div>
            <Slider defaultValue={DEFAULT_MOSAIC_SETTINGS.columns} label="Tiles" max={100} min={18} onChange={(v) => setSettings((p) => ({ ...p, columns: Math.round(v) }))} value={settings.columns} valueText={`${countNoun(settings.columns, 'tile')} on long side`} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between text-[12px]"><span className="text-secondary">Gap</span><span className="numeric text-secondary">{settings.gapRatio < 0.005 ? 'None' : `${Math.round(settings.gapRatio * 100).toString()}%`}</span></div>
            <Slider defaultValue={Math.round(DEFAULT_MOSAIC_SETTINGS.gapRatio * 100)} label="Gap" max={10} min={0} onChange={(v) => setSettings((p) => ({ ...p, gapRatio: Math.round(v) / 100 }))} value={Math.round(settings.gapRatio * 100)} valueText={settings.gapRatio < 0.005 ? 'None' : `${Math.round(settings.gapRatio * 100).toString()}%`} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between text-[12px]"><span className="text-secondary">Blend</span><span className="numeric text-primary" data-mosaic-tint-value="">{Math.round(settings.tintStrength * 100)}%</span></div>
            <Slider defaultValue={Math.round(DEFAULT_MOSAIC_SETTINGS.tintStrength * 100)} label="Blend" max={100} min={0} onChange={(v) => setSettings((p) => ({ ...p, tintStrength: Math.round(v) / 100 }))} value={Math.round(settings.tintStrength * 100)} valueText={`${Math.round(settings.tintStrength * 100).toString()}%`} />
            <div className="flex justify-between text-[11px] text-muted"><span>True photos</span><span>True picture</span></div>
          </div>
        </section>

        {matchingPlan && matchingPlan.minSamePhotoDistance < MOSAIC_MIN_REPEAT_DISTANCE ? (
          <p className="text-[11px] leading-4 text-secondary" data-mosaic-spacing-note="">Repeats are at least {matchingPlan.minSamePhotoDistance.toFixed(1)} tiles apart. Add more photos for wider spacing.</p>
        ) : null}
        {notice ? <div className="rounded-inner bg-control-fill px-2.5 py-2 text-[11px] text-primary" data-mosaic-notice="" role="status">{notice}</div> : null}
      </div>
    </div>
  );
}

export function PhotoMosaicDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const visit = useDialogVisit(open);
  const hasOpenDoc = useEditorStore((state) => Boolean(state.document));
  const chooseFolderRef = useRef<HTMLButtonElement>(null), chooseTargetRef = useRef<HTMLButtonElement>(null);
  const [subtitle, setSubtitle] = useState('Build one picture out of many photos');
  const [footer, setFooter] = useState<React.ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const [hasSubLayer, setHasSubLayer] = useState(false);
  const [leaveState, setLeaveState] = useState<{ visit: unknown; body: string | null }>({ visit: null, body: null });
  const leaveBody = leaveState.visit === visit ? leaveState.body : null;
  const setLeaveBody = useCallback((body: string | null) => setLeaveState({ visit, body }), [visit]);
  const leave = useLeaveQuestion({ open, hasWork: !busy && leaveBody !== null, body: leaveBody ?? '', onLeave: () => onOpenChange(false) });
  return (
    <>
      <Dialog dismissable={!busy} escapeDismissable={!busy && !hasSubLayer} footer={footer} icon={NewPhotoMosaic}
        initialFocusRef={(hasOpenDoc ? chooseFolderRef : chooseTargetRef) as RefObject<HTMLElement>}
        onOpenChange={(next) => { if (!next) { if (!busy) leave.ask(); } else onOpenChange(true); }} open={open}
        showCloseButton={!busy} subtitle={subtitle} surfaceWidthClass={DIALOG_WIDTH} title="Photo Mosaic" tone="tool">
        <PhotoMosaicBody chooseFolderRef={chooseFolderRef} chooseTargetRef={chooseTargetRef} key={visit}
          onBusyChange={setBusy} onDone={() => onOpenChange(false)} onLeaveBody={setLeaveBody} onSubLayerChange={setHasSubLayer} onSubtitle={setSubtitle} registerFooter={setFooter} />
      </Dialog>
      {leave.question}
    </>
  );
}
