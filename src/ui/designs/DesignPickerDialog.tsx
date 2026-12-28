import { memo, useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type RefObject } from 'react';
import { ImagePlus, RotateCcw } from 'lucide-react';
import { DESIGN_CATALOG, DESIGN_GROUPS, designById, designSizePreset, layOutDesign, type DesignGroupId, type DesignSizeId, type DesignSpec } from '@/lib/design/designCatalog';
import { CURATED_DESIGN_COLOR_SETS, curatedDesignColorSet, derivePhotoColorSet, type DesignColorSet, type DesignColorSetId } from '@/lib/design/designColorSets';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { inferGridColumnsFromContainer, nextGridIndex } from '@/lib/shell/gridRoving';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { isPhotoFile, PHOTO_ACCEPT, readOpenPhotoTabs } from '@/ui/dialogs/multiPhotoDocument';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { LEAVE_QUESTION_COPY, useLeaveQuestion } from '@/ui/dialogs/useLeaveQuestion';
import { NewFromDesign } from '@/ui/icons/glyphs/file';
import { Dialog, Tooltip } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { createDesignDocument } from './createDesignDocument';
import { DesignColorDisc } from './DesignColorStrip';
import { DesignDrawing, type DesignFramePhotoOverride } from './DesignDrawing';
import { designSamplePhotoUrl, readPhotoColorSet } from './designSamplePhotos';

const PREVIEW_BOX = { w: 348, h: 256 };
const MAX_DESIGN_FRAMES = Math.max(0, ...DESIGN_CATALOG.map((d) => d.photos.length));
const EMPTY_TABS: readonly DocumentTabSession[] = [];
const EMPTY_OVERRIDES: Readonly<Record<number, DesignFramePhotoOverride>> = {};
type CustomFramePhoto =
  | { readonly url: string | null; readonly name: string; readonly file: File }
  | { readonly url: string | null; readonly name: string; readonly tabId: string };

/** Reads open photo tabs once per visit, front tab first, skipping blank canvases, layouts, calendar pages and designs. */
export function readOpenDesignPhotos(): Readonly<Record<number, CustomFramePhoto>> {
  return Object.fromEntries(readOpenPhotoTabs(MAX_DESIGN_FRAMES).map(({ name, tabId, url }, index) => [
    index,
    { name, tabId, url },
  ]));
}

const DesignThumbnailTile = memo(function DesignThumbnailTile({ chosen, design, onPick, tabStop }: { readonly chosen: boolean; readonly design: DesignSpec; readonly onPick: (d: DesignSpec) => void; readonly tabStop: boolean }) {
  const size = designSizePreset(design.sizes[0]), cs = curatedDesignColorSet(design.defaultColorSet);
  const laid = useMemo(() => layOutDesign(design, size, cs.palette), [cs.palette, design, size]), s = Math.min(132 / size.w, 132 / size.h);
  return (
    <button aria-pressed={chosen} className={'flex min-w-0 flex-col items-center gap-1.5 rounded-floating p-2 text-left ' + choiceCard(chosen)} data-design-tile={design.id} data-dialog-choice="" onClick={() => onPick(design)} tabIndex={tabStop ? 0 : -1} type="button">
      <span className="grid h-[138px] w-full place-items-center rounded bg-canvas p-1.5"><span className="block overflow-hidden shadow-[0_1px_4px_rgba(0,0,0,0.18)]" style={{ width: Math.max(48, Math.round(size.w * s)), height: Math.max(48, Math.round(size.h * s)) }}><DesignDrawing design={laid} fallbackInk={cs.palette.muted} frameGround={cs.palette.frame} /></span></span>
      <span className="w-full truncate text-center text-[11px] font-medium leading-4 text-primary">{design.name}</span>
    </button>
  );
});

function DesignPickerContent({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const actions = useCanvasActions(), formId = useId(), firstRef = useRef<HTMLButtonElement>(null), fileInput = useRef<HTMLInputElement>(null);
  const [group, setGroup] = useState<DesignGroupId | 'all'>('all'), [designId, setDesignId] = useState<string>(DESIGN_CATALOG[0]!.id);
  const design = useMemo(() => designById(designId), [designId]);
  const [sizeId, setSizeId] = useState<DesignSizeId>(design.sizes[0]), [colorSetId, setColorSetId] = useState<DesignColorSetId>(design.defaultColorSet);
  const [customPhotos, setCustomPhotos] = useState<Readonly<Record<number, CustomFramePhoto>>>(() => (open ? readOpenDesignPhotos() : {})), [targetFrame, setTargetFrame] = useState(0), [fileOver, setFileOver] = useState(false);
  const liveTabs = useDocumentTabsStore((s) => (open ? s.tabs : EMPTY_TABS));
  const [photoColorSet, setPhotoColorSet] = useState<DesignColorSet>(() => derivePhotoColorSet([]));
  const [busy, setBusy] = useState<{ readonly canceling: boolean; readonly show: boolean; readonly pct: number; readonly step: string } | null>(null);
  const objectUrls = useRef(new Set<string>()), runRef = useRef<{ controller: AbortController; waitOnCancel: boolean } | null>(null);
  const isBusy = busy !== null;

  useEffect(() => { const made = objectUrls.current; return () => { runRef.current?.controller.abort(); for (const url of made) URL.revokeObjectURL(url); }; }, []);
  useEffect(() => {
    if (!isBusy) return undefined;
    const timer = window.setTimeout(() => setBusy((c) => (c ? { ...c, show: true } : c)), 1000);
    return () => { window.clearTimeout(timer); };
  }, [isBusy]);

  const visibleDesigns = useMemo(() => (group === 'all' ? DESIGN_CATALOG : DESIGN_CATALOG.filter((e) => e.group === group)), [group]);
  const hasPhotos = design.photos.length > 0, activeSize = designSizePreset(design.sizes.includes(sizeId) ? sizeId : design.sizes[0]);
  const photoOverrides = useMemo<Readonly<Record<number, DesignFramePhotoOverride>>>(() => {
    if (!open) return EMPTY_OVERRIDES;
    const livePreview = new Map(liveTabs.map((t) => [t.id, t.preview ?? null]));
    return Object.fromEntries(Object.entries(customPhotos).map(([k, v]) => [
      Number(k),
      { url: 'tabId' in v ? (livePreview.get(v.tabId) ?? v.url) : v.url, name: v.name },
    ]));
  }, [customPhotos, liveTabs, open]);
  const primaryPhotoUrl = useMemo(() => {
    if (!open || !hasPhotos) return null;
    const customUrl = photoOverrides[0]?.url ?? (design.photos.length > 1 ? photoOverrides[1]?.url : null);
    if (customUrl) return customUrl;
    const hasCustom = Boolean(photoOverrides[0] || (design.photos.length > 1 && photoOverrides[1]));
    return hasCustom ? null : (design.photos[0] ? designSamplePhotoUrl(design.photos[0]) : null);
  }, [design.photos, hasPhotos, open, photoOverrides]);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    if (!primaryPhotoUrl) { setPhotoColorSet(derivePhotoColorSet([])); return undefined; }
    void readPhotoColorSet(primaryPhotoUrl).then((set) => { if (live) setPhotoColorSet(set); });
    return () => { live = false; };
  }, [open, primaryPhotoUrl]);

  const allColorSets = useMemo<readonly DesignColorSet[]>(() => (hasPhotos ? [...CURATED_DESIGN_COLOR_SETS, photoColorSet] : CURATED_DESIGN_COLOR_SETS), [hasPhotos, photoColorSet]);
  const activeColorSet = useMemo(() => allColorSets.find((e) => e.id === colorSetId) ?? CURATED_DESIGN_COLOR_SETS[0]!, [allColorSets, colorSetId]);
  const laid = useMemo(() => layOutDesign(design, activeSize, activeColorSet.palette), [activeColorSet.palette, activeSize, design]);
  const pickDesign = (next: DesignSpec) => { setDesignId(next.id); setSizeId(next.sizes[0]); setColorSetId((c) => (c === 'from-photo' && next.photos.length > 0 ? 'from-photo' : next.defaultColorSet)); setTargetFrame(0); };
  const activeTileId = visibleDesigns.some((e) => e.id === design.id) ? design.id : visibleDesigns[0]?.id;
  const moveGalleryFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-design-tile]') : null;
    if (!from) return;
    const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-design-tile]')];
    const currentIndex = tiles.indexOf(from);
    if (currentIndex < 0) return;
    const columns = inferGridColumnsFromContainer(event.currentTarget, '[data-design-tile]', 3);
    const nextIndex = nextGridIndex(event.key, currentIndex, tiles.length, columns);
    if (nextIndex === null) return;
    event.preventDefault();
    const next = tiles[nextIndex];
    if (!next || next === from) return;
    next.focus();
    next.scrollIntoView?.({ block: 'nearest' });
    const nextSpec = visibleDesigns.find((entry) => entry.id === next.dataset.designTile);
    if (nextSpec) pickDesign(nextSpec);
  };

  const assignFiles = (files: readonly File[], startIndex: number) => {
    const images = files.filter(isPhotoFile);
    if (images.length === 0 || !hasPhotos) return;
    const additions = images.map((file, offset) => {
      const url = URL.createObjectURL(file), slot = (startIndex + offset) % design.photos.length;
      objectUrls.current.add(url);
      const probe = new Image();
      probe.onerror = () => setCustomPhotos((c) => (c[slot]?.url === url ? { ...c, [slot]: { file, name: file.name, url: null } } : c));
      probe.src = url;
      return [slot, { file, name: file.name, url }] as const;
    });
    setCustomPhotos((c) => ({ ...c, ...Object.fromEntries(additions) }));
    setTargetFrame((startIndex + images.length) % design.photos.length);
  };

  const chosenPhotos = design.photos.filter((_, i) => Boolean(customPhotos[i] && 'file' in customPhotos[i])).length;

  const closeNow = () => {
    if (runRef.current) {
      runRef.current.controller.abort();
      if (runRef.current.waitOnCancel) { setBusy((c) => (c ? { ...c, canceling: true } : c)); return; }
      runRef.current = null; setBusy(null);
    }
    onOpenChange(false);
  };

  const leave = useLeaveQuestion({
    open,
    hasWork: !isBusy && chosenPhotos > 0,
    body: LEAVE_QUESTION_COPY.body([countNoun(chosenPhotos, 'photo')]),
    onLeave: closeNow,
  });

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      if (runRef.current) { closeNow(); return; }
      leave.ask();
      return;
    }
    onOpenChange(true);
  };

  const submit = async () => {
    if (runRef.current || !actions) return;
    const controller = new AbortController(), run = { controller, waitOnCancel: false };
    runRef.current = run; setBusy({ canceling: false, show: false, pct: 4, step: 'Preparing design…' });
    try {
      const photos: Record<number, { readonly file: Blob; readonly name: string }> = {};
      const openSlots: number[] = [];
      for (let i = 0; i < design.photos.length; i += 1) {
        const entry = customPhotos[i];
        if (!entry) continue;
        if ('file' in entry) photos[i] = { file: entry.file, name: entry.name };
        else openSlots.push(i);
      }
      if (openSlots.length > 0) {
        run.waitOnCancel = true;
        for (let k = 0; k < openSlots.length; k += 1) {
          const i = openSlots[k]!, entry = customPhotos[i]!;
          if (!('tabId' in entry)) continue;
          if (controller.signal.aborted) return;
          const step = openSlots.length > 1 ? `Preparing photo ${(k + 1).toString()} of ${openSlots.length.toString()}…` : 'Preparing photo…';
          setBusy((c) => (c ? { ...c, pct: 4 + Math.round((k / openSlots.length) * 32), step } : c));
          const read = actions.photoLayouts ? await actions.photoLayouts.readPhotos([entry.tabId], controller.signal).catch(() => null) : null;
          if (controller.signal.aborted) return;
          if (!read || read.missed.length > 0 || !read.files[0]) {
            actions.showToast('Could not read the open photo. Choose it as a file.', 'error');
            return;
          }
          photos[i] = { file: read.files[0], name: entry.name };
          setBusy((c) => (c ? { ...c, pct: 4 + Math.round(((k + 1) / openSlots.length) * 32) } : c));
        }
        run.waitOnCancel = false;
      }
      if (controller.signal.aborted) return;
      const hasOpenReads = openSlots.length > 0;
      const created = await createDesignDocument({
        actions, design, size: activeSize, palette: activeColorSet.palette, syncPhotoColorSet: hasPhotos && activeColorSet.id === 'from-photo',
        photos,
        signal: controller.signal, onBeforeCreateTab: () => { run.waitOnCancel = true; },
        onProgress: (f, step) => {
          if (runRef.current === run && !controller.signal.aborted) {
            const scaled = hasOpenReads ? 0.36 + f * 0.64 : f;
            setBusy((c) => (c ? { ...c, pct: Math.max(4, Math.min(100, Math.round(scaled * 100))), step } : c));
          }
        },
      });
      if (created && !controller.signal.aborted) onOpenChange(false);
    } catch (error) {
      if (!controller.signal.aborted) actions.showToast(error instanceof Error && error.message.includes('memory limit') ? error.message : 'Could not create the design. Try again.', 'error');
    } finally { if (runRef.current === run) runRef.current = null; setBusy(null); if (run.waitOnCancel && controller.signal.aborted) onOpenChange(false); }
  };

  const previewScale = Math.min(PREVIEW_BOX.w / activeSize.w, PREVIEW_BOX.h / activeSize.h), activeSlot = hasPhotos ? targetFrame % design.photos.length : 0;

  return (
    <>
      <Dialog
        footer={(
          <>
            {busy?.show ? <div aria-label={busy.step} aria-valuemax={100} aria-valuemin={0} aria-valuenow={busy.pct} className="mr-auto flex min-w-0 max-w-[320px] flex-1 items-center gap-2.5" data-design-progress="" role="progressbar"><span className="truncate text-[11px] text-secondary">{busy.step}</span><span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-control-fill"><ProgressFill percent={busy.pct} /></span><span className="numeric shrink-0 text-[11px] text-secondary">{busy.pct}%</span></div> : null}
            <button className={DIALOG_CANCEL_BUTTON_CLASS} type="button" {...busyRefusal(Boolean(busy?.canceling), closeNow)}><SteadyLabel busy={Boolean(busy?.canceling)} rest="Cancel" working="Canceling…" /></button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} form={formId} type="submit" {...busyRefusal(isBusy)}><SteadyLabel busy={isBusy} rest="Create" working="Creating…" /></button>
          </>
        )}
      icon={NewFromDesign} initialFocusRef={firstRef as RefObject<HTMLElement>} onOpenChange={handleOpenChange} open={open}
      subtitle={`${design.name} · ${activeSize.label} · ${dimensionText(activeSize.w, activeSize.h)}`} surfaceWidthClass="w-[min(1060px,calc(100vw-24px))]" title="New from a Design" tone="tool"
    >
      <form className="grid grid-cols-[minmax(0,1fr)_372px] gap-5" id={formId} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="flex min-w-0 flex-col gap-3">
          <div aria-label="Design groups" className="flex flex-wrap items-center gap-1" role="tablist">
            {[{ id: 'all' as const, label: 'All' }, ...DESIGN_GROUPS].map((entry) => (
              <button aria-selected={group === entry.id} className={'focus-ring h-7 rounded px-2.5 text-[12px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro ' + (group === entry.id ? 'bg-control-fill-hover text-primary shadow-[inset_0_0_0_1px_var(--control-edge)]' : 'text-secondary hover:bg-control-fill hover:text-primary')} data-design-group={entry.id} key={entry.id} onClick={() => setGroup(entry.id)} ref={entry.id === 'all' ? firstRef : undefined} role="tab" type="button">{entry.label}</button>
            ))}
          </div>
          <div className="grid h-[476px] grid-cols-3 content-start gap-2.5 overflow-y-auto pr-1 [scrollbar-gutter:stable]" data-design-gallery="" onKeyDown={moveGalleryFocus}>
            {visibleDesigns.map((entry) => <DesignThumbnailTile chosen={entry.id === design.id} design={entry} key={entry.id} onPick={pickDesign} tabStop={entry.id === activeTileId} />)}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <div aria-label="Design preview" className={'grid place-items-center rounded-floating bg-canvas p-2.5 ' + (fileOver ? 'outline outline-2 outline-offset-2 outline-accent' : '')} data-design-preview="" onDragLeave={() => setFileOver(false)} onDragOver={(e: DragEvent) => { if (hasPhotos) { e.preventDefault(); setFileOver(true); } }} onDrop={(e: DragEvent) => { e.preventDefault(); setFileOver(false); assignFiles(Array.from(e.dataTransfer.files), targetFrame); }} role="group" style={{ height: PREVIEW_BOX.h + 20 }}>
            <div className="overflow-hidden shadow-[0_2px_10px_rgba(0,0,0,0.22)]" style={{ width: Math.round(activeSize.w * previewScale), height: Math.round(activeSize.h * previewScale) }}>
              <DesignDrawing design={laid} fallbackInk={activeColorSet.palette.muted} frameGround={activeColorSet.palette.frame} highlightedFrame={fileOver ? activeSlot : null} onFrameClick={hasPhotos ? (f) => { setTargetFrame(f.index); fileInput.current?.click(); } : undefined} photoOverrides={photoOverrides} />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Size</div>
            <div aria-label="Size" className={`grid ${design.sizes.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} gap-1.5`} role="group">
              {design.sizes.map((id) => {
                const preset = designSizePreset(id), chosen = id === activeSize.id, edge = 16 / Math.max(preset.w, preset.h);
                return (
                  <button aria-pressed={chosen} className={'flex h-10 min-w-0 items-center justify-center gap-2 rounded-floating px-2 ' + choiceCard(chosen)} data-design-size={id} data-dialog-choice="" key={id} onClick={() => setSizeId(id)} title={`${preset.label} · ${dimensionText(preset.w, preset.h)}`} type="button">
                    <span aria-hidden="true" className={'block shrink-0 rounded-[2px] border-[1.5px] ' + (chosen ? 'border-accent bg-accent-surface-strong' : 'border-control bg-button-fill')} style={{ width: Math.max(6, Math.round(preset.w * edge)), height: Math.max(6, Math.round(preset.h * edge)) }} />
                    <span className="truncate text-[11px] font-medium text-primary">{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2"><span className={DIALOG_SECTION_LABEL_CLASS}>Colors</span><span className="text-[11px] text-secondary">{activeColorSet.name}</span></div>
            <div aria-label="Colors" className={`grid ${allColorSets.length === 6 ? 'grid-cols-6' : 'grid-cols-5'} gap-1.5`} role="group">
              {allColorSets.map((set) => <Tooltip content={set.name} key={set.id} side="top"><button aria-label={set.name} aria-pressed={set.id === activeColorSet.id} className={'flex h-9 items-center justify-center rounded-floating ' + choiceCard(set.id === activeColorSet.id)} data-design-color-set={set.id} data-dialog-choice="" onClick={() => setColorSetId(set.id)} type="button"><DesignColorDisc palette={set.palette} size={20} /></button></Tooltip>)}
            </div>
          </div>
          {hasPhotos ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className={DIALOG_SECTION_LABEL_CLASS}>Photos</span>
                {design.photos.some((_, i) => Boolean(customPhotos[i])) ? <button className="focus-ring inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-secondary hover:bg-control-fill hover:text-primary" onClick={() => { setCustomPhotos({}); setTargetFrame(0); }} type="button"><RotateCcw aria-hidden size={11} />Reset</button> : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {design.photos.map((_, i) => <button className={BUTTON_SECONDARY + (design.photos.length > 1 && activeSlot === i ? ' ring-1 ring-inset ring-accent' : '')} data-design-slot-button={design.photos.length > 1 ? i : undefined} key={i} onClick={() => { setTargetFrame(i); fileInput.current?.click(); }} type="button"><ImagePlus aria-hidden size={13} />{design.photos.length === 1 ? 'Choose Photo…' : `Photo ${(i + 1).toString()}`}</button>)}
              </div>
              <input accept={PHOTO_ACCEPT} aria-label="Choose Photo…" className="hidden" data-design-photo-input="" multiple={design.photos.length > 1} onChange={(e) => { assignFiles(Array.from(e.target.files ?? []), targetFrame); e.target.value = ''; }} ref={fileInput} tabIndex={-1} type="file" />
            </div>
          ) : null}
          <p className="mt-auto text-[11px] leading-4 text-secondary">{hasPhotos ? 'Opens as live layers. Double-click words to edit, or drop photos here.' : 'Opens as live layers. Double-click any text to edit.'}</p>
        </div>
      </form>
      </Dialog>
      {leave.question}
    </>
  );
}

/** File ▸ New from a Design…: cards, invitations, menus, sale signs and stories built from live layers. */
export function DesignPickerDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const visit = useDialogVisit(open);
  return <DesignPickerContent key={visit} onOpenChange={onOpenChange} open={open} />;
}
