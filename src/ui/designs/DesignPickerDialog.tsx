import { memo, useEffect, useId, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react';
import { ImagePlus, RotateCcw } from 'lucide-react';

import {
  DESIGN_CATALOG,
  DESIGN_GROUPS,
  designById,
  designSizePreset,
  layOutDesign,
  type DesignGroupId,
  type DesignSizeId,
  type DesignSpec,
} from '@/lib/design/designCatalog';
import {
  CURATED_DESIGN_COLOR_SETS,
  curatedDesignColorSet,
  derivePhotoColorSet,
  type DesignColorSet,
  type DesignColorSetId,
} from '@/lib/design/designColorSets';
import { isDesignDocument } from '@/lib/design/designLayerRoles';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { NewFromDesign } from '@/ui/icons/glyphs/file';
import { Dialog, Tooltip } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';

import { createDesignDocument, type DesignPhotoReplacement } from './createDesignDocument';
import { DesignDrawing, type DesignFramePhotoOverride } from './DesignDrawing';
import {
  decodePreviewDataUrlForForeignFile,
  designSamplePhotoUrl,
  pixelsToDataUrl,
  readPhotoColorSetFromBlob,
  readPhotoColorSetFromUrl,
} from './designSamplePhotos';

const WIDTH_CLASS = 'w-[min(1060px,calc(100vw-24px))]';
const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff';
const PREVIEW_BOX = { w: 348, h: 256 };
const PROGRESS_SHOW_DELAY_MS = 1000;

const COPY = {
  title: 'New from a Design',
  all: 'All',
  size: 'Size',
  colors: 'Colors',
  photos: 'Photos',
  choosePhoto: 'Choose Photo…',
  replaceFrame: (index: number) => `Photo ${index.toString()}`,
  resetPhotos: 'Reset',
  openPhotos: 'Open',
  dropHint: 'Opens as live layers. Double-click words to edit, or drop photos here.',
  textOnlyHint: 'Opens as live layers. Double-click any text to edit.',
  create: 'Create',
  creating: 'Creating…',
  cancel: 'Cancel',
  canceling: 'Canceling…',
  failed: 'Could not create the design. Try again.',
  missedOpenPhoto: (name: string) => `Could not read “${name}”. Try again or choose the photo from disk.`,
} as const;

interface CustomFramePhoto {
  readonly key: string;
  readonly url: string | null;
  readonly name: string;
  readonly file?: File;
  readonly tabId?: string;
}

interface OpenTabPhoto {
  readonly id: string;
  readonly name: string;
  readonly url: string | null;
}

interface BuildProgress {
  readonly fraction: number;
  readonly step: string;
}

interface SubmitRun {
  readonly signal: AbortSignal;
  /** Marks that tab creation has started, so Cancel waits for rollback before closing the dialog. */
  readonly markCreating: () => void;
  readonly reportProgress: (fraction: number, step: string) => void;
  readonly end: () => void;
}

/** Open photo tabs (excluding designs already created from this picker, so cards do not clutter photo picks). */
function readOpenTabPhotos(): readonly OpenTabPhoto[] {
  return useDocumentTabsStore.getState().tabs
    .filter((tab) => tab.session?.document && !isDesignDocument(tab.session.document))
    .slice(0, 8)
    .map((tab) => ({ id: tab.id, name: tab.displayTitle ?? tab.title, url: tab.preview ?? null }));
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(?:avif|heic|heif|hif|tiff?|jpe?g|png|webp)$/iu.test(file.name);
}

/** Three-tone split swatch representing a design color set (paper ground, ink, accent). */
export function DesignColorDisc({ palette, size = 18 }: { readonly palette: DesignColorSet['palette']; readonly size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="relative block shrink-0 overflow-hidden rounded-full ring-1 ring-inset ring-border"
      style={{ width: size, height: size, background: palette.ground }}
    >
      <span className="absolute inset-y-0 right-0 w-1/2" style={{ background: palette.ink }} />
      <span className="absolute bottom-0 right-0 h-1/2 w-1/2" style={{ background: palette.accent }} />
    </span>
  );
}

const DesignThumbnailTile = memo(function DesignThumbnailTile({
  chosen,
  design,
  onPick,
}: {
  readonly chosen: boolean;
  readonly design: DesignSpec;
  readonly onPick: (design: DesignSpec) => void;
}) {
  const size = designSizePreset(design.sizes[0]);
  const colorSet = curatedDesignColorSet(design.defaultColorSet);
  const laid = useMemo(() => layOutDesign(design, size, colorSet.palette), [colorSet.palette, design, size]);
  const scale = Math.min(132 / size.w, 132 / size.h);
  const w = Math.max(48, Math.round(size.w * scale));
  const h = Math.max(48, Math.round(size.h * scale));

  return (
    <button
      aria-pressed={chosen}
      className={'flex min-w-0 flex-col items-center gap-1.5 rounded-floating p-2 text-left ' + choiceCard(chosen)}
      data-design-tile={design.id}
      data-dialog-choice=""
      onClick={() => onPick(design)}
      type="button"
    >
      <span className="grid h-[138px] w-full place-items-center rounded bg-canvas p-1.5">
        <span
          className="block overflow-hidden shadow-[0_1px_4px_rgba(0,0,0,0.18)]"
          style={{ width: w, height: h }}
        >
          <DesignDrawing design={laid} fallbackInk={colorSet.palette.muted} frameGround={colorSet.palette.frame} />
        </span>
      </span>
      <span className="w-full truncate text-center text-[11px] font-medium leading-4 text-primary">
        {design.name}
      </span>
    </button>
  );
});

interface DesignPickerBodyProps {
  readonly formId: string;
  readonly firstRef: RefObject<HTMLButtonElement>;
  readonly initialOpenTabs: readonly OpenTabPhoto[];
  readonly onDone: () => void;
  readonly onBeginSubmit: () => SubmitRun;
  readonly onSubtitle: (text: string) => void;
}

function DesignPickerBody({ firstRef, formId, initialOpenTabs, onBeginSubmit, onDone, onSubtitle }: DesignPickerBodyProps) {
  const actions = useCanvasActions();
  const [group, setGroup] = useState<DesignGroupId | 'all'>('all');
  const [designId, setDesignId] = useState<string>(DESIGN_CATALOG[0]!.id);
  const design = useMemo(() => designById(designId), [designId]);
  const [sizeId, setSizeId] = useState<DesignSizeId>(design.sizes[0]);
  const [colorSetId, setColorSetId] = useState<DesignColorSetId>(design.defaultColorSet);
  const [openTabs, setOpenTabs] = useState<readonly OpenTabPhoto[]>(initialOpenTabs);
  const [customPhotos, setCustomPhotos] = useState<Readonly<Record<number, CustomFramePhoto>>>({});
  const [targetFrame, setTargetFrame] = useState(0);
  const [fileOver, setFileOver] = useState(false);
  const [photoColorSet, setPhotoColorSet] = useState<DesignColorSet>(() => derivePhotoColorSet([]));
  const fileInput = useRef<HTMLInputElement>(null);
  const objectUrls = useRef(new Set<string>());
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const seqRef = useRef(1);

  useEffect(() => {
    mountedRef.current = true;
    const made = objectUrls.current;
    return () => {
      mountedRef.current = false;
      for (const url of made) URL.revokeObjectURL(url);
    };
  }, []);

  // Fill in missing thumbnails for open tabs whose `tab.preview` was not yet captured.
  useEffect(() => {
    const missing = initialOpenTabs.filter((tab) => !tab.url);
    if (missing.length === 0 || !actions) return undefined;
    let live = true;
    const loadMissing = async () => {
      const { activeTabId, tabs } = useDocumentTabsStore.getState();
      for (const item of missing) {
        if (!live) return;
        const tab = tabs.find((entry) => entry.id === item.id);
        const doc = item.id === activeTabId ? useEditorStore.getState().document : tab?.session?.document;
        if (!doc) continue;
        let resolvedUrl: string | null = null;
        if (actions.drawPhotoVersions) {
          const rendered = await actions.drawPhotoVersions([doc], 128).catch(() => null);
          const first = rendered?.[0];
          if (first) resolvedUrl = pixelsToDataUrl(first.data, first.width, first.height);
        }
        if (!resolvedUrl && item.id === activeTabId && actions.photoLayouts?.readPicture) {
          const raster = doc.layers.find((layer) => layer.visible && layer.type === 'raster' && !layer.text && !layer.vector);
          if (raster) resolvedUrl = await actions.photoLayouts.readPicture(raster, 128).catch(() => null);
        }
        if (!live || !resolvedUrl) continue;
        const url = resolvedUrl;
        setOpenTabs((current) => current.map((entry) => (entry.id === item.id ? { ...entry, url } : entry)));
        setCustomPhotos((current) => {
          let changed = false;
          const next: Record<number, CustomFramePhoto> = { ...current };
          for (const [slotKey, photo] of Object.entries(current)) {
            if (photo.tabId === item.id && !photo.url) {
              next[Number(slotKey)] = { ...photo, url };
              changed = true;
            }
          }
          return changed ? next : current;
        });
      }
    };
    void loadMissing();
    return () => { live = false; };
  }, [actions, initialOpenTabs]);

  const visibleDesigns = useMemo(
    () => (group === 'all' ? DESIGN_CATALOG : DESIGN_CATALOG.filter((entry) => entry.group === group)),
    [group],
  );

  const hasPhotos = design.photos.length > 0;
  const activeSizeId = design.sizes.includes(sizeId) ? sizeId : design.sizes[0];
  const activeSize = designSizePreset(activeSizeId);

  const primaryPhotoSource = useMemo<{ readonly blob?: Blob; readonly url: string | null }>(() => {
    if (!hasPhotos) return { url: null };
    const custom = customPhotos[0] ?? (design.photos.length > 1 ? customPhotos[1] : undefined);
    if (custom) {
      // Use the preview data URL for foreign formats (TIFF/HEIC) once decoded; use the File directly for browser formats.
      if (custom.file && custom.url?.startsWith('blob:')) return { blob: custom.file, url: custom.url };
      return { url: custom.url };
    }
    const sample = design.photos[0];
    return { url: sample ? designSamplePhotoUrl(sample) : null };
  }, [customPhotos, design.photos, hasPhotos]);

  useEffect(() => {
    let live = true;
    if (!primaryPhotoSource.blob && !primaryPhotoSource.url) {
      setPhotoColorSet(derivePhotoColorSet([]));
      return undefined;
    }
    const pending = primaryPhotoSource.blob
      ? readPhotoColorSetFromBlob(primaryPhotoSource.blob)
      : readPhotoColorSetFromUrl(primaryPhotoSource.url!);
    void pending.then((set) => {
      if (live) setPhotoColorSet(set);
    });
    return () => { live = false; };
  }, [primaryPhotoSource]);

  const allColorSets = useMemo<readonly DesignColorSet[]>(
    () => (hasPhotos ? [...CURATED_DESIGN_COLOR_SETS, photoColorSet] : CURATED_DESIGN_COLOR_SETS),
    [hasPhotos, photoColorSet],
  );
  const activeColorSet = useMemo(
    () => allColorSets.find((entry) => entry.id === colorSetId) ?? CURATED_DESIGN_COLOR_SETS[0]!,
    [allColorSets, colorSetId],
  );

  const laid = useMemo(
    () => layOutDesign(design, activeSize, activeColorSet.palette),
    [activeColorSet.palette, activeSize, design],
  );

  useEffect(() => {
    onSubtitle(`${design.name} · ${activeSize.label} · ${dimensionText(activeSize.w, activeSize.h)}`);
  }, [activeSize.h, activeSize.label, activeSize.w, design.name, onSubtitle]);

  const pickDesign = (next: DesignSpec) => {
    setDesignId(next.id);
    setSizeId(next.sizes[0]);
    setColorSetId((current) => (current === 'from-photo' && next.photos.length > 0 ? 'from-photo' : next.defaultColorSet));
    setTargetFrame(0);
  };

  const assignFiles = (files: readonly File[], startIndex: number) => {
    const images = files.filter(isImageFile);
    if (images.length === 0 || design.photos.length === 0) return;
    const additions: Array<{ readonly slot: number; readonly entry: CustomFramePhoto; readonly file: File }> = [];
    images.forEach((file, offset) => {
      const slot = (startIndex + offset) % design.photos.length;
      const url = URL.createObjectURL(file);
      objectUrls.current.add(url);
      const key = `file-${(seqRef.current++).toString()}`;
      additions.push({ slot, entry: { key, file, name: file.name, url }, file });
    });

    setCustomPhotos((current) => {
      const next = { ...current };
      for (const { entry, slot } of additions) next[slot] = entry;
      return next;
    });
    setTargetFrame((startIndex + images.length) % design.photos.length);

    // Probe each file for browser display; TIFF/HEIC show a filename fallback right away and decode a small preview off-thread.
    for (const { entry, file, slot } of additions) {
      const probe = new Image();
      probe.onerror = () => {
        if (!mountedRef.current) return;
        setCustomPhotos((current) => (
          current[slot]?.key === entry.key ? { ...current, [slot]: { ...current[slot]!, url: null } } : current
        ));
        void decodePreviewDataUrlForForeignFile(file, 480).then((previewUrl) => {
          if (!mountedRef.current || !previewUrl) return;
          setCustomPhotos((current) => (
            current[slot]?.key === entry.key ? { ...current, [slot]: { ...current[slot]!, url: previewUrl } } : current
          ));
        });
      };
      probe.src = entry.url!;
    }
  };

  const assignOpenTab = (tab: OpenTabPhoto) => {
    if (design.photos.length === 0) return;
    const slot = targetFrame % design.photos.length;
    const key = `tab-${tab.id}-${(seqRef.current++).toString()}`;
    setCustomPhotos((current) => ({
      ...current,
      [slot]: { key, tabId: tab.id, name: tab.name, url: tab.url },
    }));
    // Advance so clicking a second open photo fills Photo 2 cleanly.
    setTargetFrame((slot + 1) % design.photos.length);
  };

  const openPickerForFrame = (frameIndex: number) => {
    setTargetFrame(frameIndex);
    fileInput.current?.click();
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setFileOver(false);
    assignFiles(Array.from(event.dataTransfer.files), targetFrame);
  };

  const submit = async () => {
    if (submittingRef.current || !actions) return;
    submittingRef.current = true;
    const run = onBeginSubmit();
    try {
      const resolvedPhotos: Record<number, DesignPhotoReplacement> = {};
      for (let index = 0; index < design.photos.length; index += 1) {
        const entry = customPhotos[index];
        if (!entry) continue;
        if (entry.file) {
          resolvedPhotos[index] = { file: entry.file, name: entry.name };
        } else if (entry.tabId) {
          if (!actions.photoLayouts) {
            actions.showToast(COPY.missedOpenPhoto(entry.name), 'error');
            return;
          }
          run.reportProgress(0.03, `Reading ${entry.name}…`);
          const read = await actions.photoLayouts.readPhotos([entry.tabId]);
          if (run.signal.aborted) return;
          if (read.missed.length > 0 || !read.files[0]) {
            actions.showToast(COPY.missedOpenPhoto(entry.name), 'error');
            return;
          }
          resolvedPhotos[index] = { file: read.files[0], name: entry.name };
        }
      }
      const created = await createDesignDocument({
        actions,
        design,
        size: activeSize,
        palette: activeColorSet.palette,
        syncPhotoColorSet: hasPhotos && activeColorSet.id === 'from-photo',
        photos: resolvedPhotos,
        signal: run.signal,
        onBeforeCreateTab: run.markCreating,
        onProgress: run.reportProgress,
      });
      if (created && !run.signal.aborted) onDone();
    } catch (error) {
      if (!run.signal.aborted) {
        const message = error instanceof Error && error.message.includes('memory limit') ? error.message : COPY.failed;
        actions.showToast(message, 'error');
      }
    } finally {
      submittingRef.current = false;
      run.end();
    }
  };

  const previewScale = Math.min(PREVIEW_BOX.w / activeSize.w, PREVIEW_BOX.h / activeSize.h);
  const previewW = Math.round(activeSize.w * previewScale);
  const previewH = Math.round(activeSize.h * previewScale);
  const photoOverrides = useMemo(() => {
    const out: Record<number, DesignFramePhotoOverride> = {};
    for (const [key, entry] of Object.entries(customPhotos)) {
      out[Number(key)] = { url: entry.url, name: entry.name };
    }
    return out;
  }, [customPhotos]);
  const hasCustomPhotos = design.photos.some((_, index) => Boolean(customPhotos[index]));
  const activeSlot = design.photos.length > 0 ? targetFrame % design.photos.length : 0;

  return (
    <form className="grid grid-cols-[minmax(0,1fr)_372px] gap-5" id={formId} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      {/* Left pane: group filter bar + live device-drawn gallery */}
      <div className="flex min-w-0 flex-col gap-3">
        <div aria-label="Design groups" className="flex flex-wrap items-center gap-1" role="tablist">
          <button
            aria-selected={group === 'all'}
            className={'focus-ring h-7 rounded px-2.5 text-[12px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro '
              + (group === 'all' ? 'bg-control-fill-hover text-primary shadow-[inset_0_0_0_1px_var(--control-edge)]' : 'text-secondary hover:bg-control-fill hover:text-primary')}
            data-design-group="all"
            onClick={() => setGroup('all')}
            ref={firstRef}
            role="tab"
            type="button"
          >
            {COPY.all}
          </button>
          {DESIGN_GROUPS.map((entry) => {
            const active = group === entry.id;
            return (
              <button
                aria-selected={active}
                className={'focus-ring h-7 rounded px-2.5 text-[12px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro '
                  + (active ? 'bg-control-fill-hover text-primary shadow-[inset_0_0_0_1px_var(--control-edge)]' : 'text-secondary hover:bg-control-fill hover:text-primary')}
                data-design-group={entry.id}
                key={entry.id}
                onClick={() => setGroup(entry.id)}
                role="tab"
                type="button"
              >
                {entry.label}
              </button>
            );
          })}
        </div>

        <div
          className="grid h-[476px] grid-cols-3 content-start gap-2.5 overflow-y-auto pr-1 [scrollbar-gutter:stable]"
          data-design-gallery=""
        >
          {visibleDesigns.map((entry) => (
            <DesignThumbnailTile
              chosen={entry.id === design.id}
              design={entry}
              key={entry.id}
              onPick={pickDesign}
            />
          ))}
        </div>
      </div>

      {/* Right pane: live interactive preview + size + color sets + photo replacement */}
      <div className="flex min-w-0 flex-col gap-3">
        <div
          aria-label="Design preview"
          className={'grid place-items-center rounded-floating bg-canvas p-2.5 ' + (fileOver ? 'outline outline-2 outline-offset-2 outline-accent' : '')}
          data-design-preview=""
          onDragLeave={() => setFileOver(false)}
          onDragOver={(event) => {
            if (!hasPhotos) return;
            event.preventDefault();
            setFileOver(true);
          }}
          onDrop={onDrop}
          role="group"
          style={{ height: PREVIEW_BOX.h + 20 }}
        >
          <div
            className="overflow-hidden shadow-[0_2px_10px_rgba(0,0,0,0.22)]"
            style={{ width: previewW, height: previewH }}
          >
            <DesignDrawing
              design={laid}
              fallbackInk={activeColorSet.palette.muted}
              frameGround={activeColorSet.palette.frame}
              highlightedFrame={fileOver ? activeSlot : null}
              onFrameClick={hasPhotos ? (frame) => openPickerForFrame(frame.index) : undefined}
              photoOverrides={photoOverrides}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.size}</div>
          <div aria-label={COPY.size} className={`grid ${design.sizes.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} gap-1.5`} role="group">
            {design.sizes.map((id) => {
              const preset = designSizePreset(id);
              const chosen = id === activeSizeId;
              const edge = 16 / Math.max(preset.w, preset.h);
              return (
                <button
                  aria-pressed={chosen}
                  className={'flex h-10 min-w-0 items-center justify-center gap-2 rounded-floating px-2 ' + choiceCard(chosen)}
                  data-design-size={id}
                  data-dialog-choice=""
                  key={id}
                  onClick={() => setSizeId(id)}
                  title={`${preset.label} · ${dimensionText(preset.w, preset.h)}`}
                  type="button"
                >
                  <span
                    aria-hidden="true"
                    className={'block shrink-0 rounded-[2px] border-[1.5px] ' + (chosen ? 'border-accent bg-accent-surface-strong' : 'border-control bg-button-fill')}
                    style={{ width: Math.max(6, Math.round(preset.w * edge)), height: Math.max(6, Math.round(preset.h * edge)) }}
                  />
                  <span className="truncate text-[11px] font-medium text-primary">{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.colors}</span>
            <span className="text-[11px] text-secondary">{activeColorSet.name}</span>
          </div>
          <div aria-label={COPY.colors} className={`grid ${allColorSets.length === 6 ? 'grid-cols-6' : 'grid-cols-5'} gap-1.5`} role="group">
            {allColorSets.map((set) => {
              const chosen = set.id === activeColorSet.id;
              return (
                <Tooltip content={set.name} key={set.id} side="top">
                  <button
                    aria-label={set.name}
                    aria-pressed={chosen}
                    className={'flex h-9 items-center justify-center rounded-floating ' + choiceCard(chosen)}
                    data-design-color-set={set.id}
                    data-dialog-choice=""
                    onClick={() => setColorSetId(set.id)}
                    type="button"
                  >
                    <DesignColorDisc palette={set.palette} size={20} />
                  </button>
                </Tooltip>
              );
            })}
          </div>
        </div>

        {hasPhotos ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.photos}</span>
              {hasCustomPhotos ? (
                <button
                  className="focus-ring inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-secondary hover:bg-control-fill hover:text-primary"
                  onClick={() => {
                    setCustomPhotos({});
                    setTargetFrame(0);
                  }}
                  type="button"
                >
                  <RotateCcw aria-hidden size={11} />
                  {COPY.resetPhotos}
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {design.photos.length === 1 ? (
                <button
                  className={BUTTON_SECONDARY}
                  onClick={() => openPickerForFrame(0)}
                  type="button"
                >
                  <ImagePlus aria-hidden size={13} />
                  {COPY.choosePhoto}
                </button>
              ) : (
                design.photos.map((_, index) => (
                  <button
                    className={BUTTON_SECONDARY + (activeSlot === index ? ' ring-1 ring-inset ring-accent' : '')}
                    data-design-slot-button={index}
                    key={index}
                    onClick={() => openPickerForFrame(index)}
                    type="button"
                  >
                    <ImagePlus aria-hidden size={13} />
                    {COPY.replaceFrame(index + 1)}
                  </button>
                ))
              )}
              {openTabs.length > 0 ? (
                <div aria-label="Open photos" className="ml-auto flex items-center gap-1.5" role="group">
                  <span className="text-[11px] text-muted">{COPY.openPhotos}</span>
                  <div className="flex items-center gap-1">
                    {openTabs.slice(0, 4).map((tab) => (
                      <Tooltip content={`Use ${tab.name} in ${design.photos.length > 1 ? COPY.replaceFrame(activeSlot + 1) : 'photo'}`} key={tab.id} side="top">
                        <button
                          aria-label={`Use ${tab.name}`}
                          className="focus-ring grid h-7 w-7 place-items-center overflow-hidden rounded bg-control-fill text-[10px] font-medium text-secondary ring-1 ring-inset ring-border hover:ring-accent"
                          data-design-open-tab={tab.id}
                          onClick={() => assignOpenTab(tab)}
                          type="button"
                        >
                          {tab.url
                            ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={tab.url} />
                            : <span aria-hidden="true" className="truncate px-0.5">{tab.name.slice(0, 2).toUpperCase()}</span>}
                        </button>
                      </Tooltip>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
            <input
              accept={PHOTO_ACCEPT}
              aria-label={COPY.choosePhoto}
              className="hidden"
              data-design-photo-input=""
              multiple={design.photos.length > 1}
              onChange={(event) => {
                assignFiles(Array.from(event.target.files ?? []), targetFrame);
                event.target.value = '';
              }}
              ref={fileInput}
              tabIndex={-1}
              type="file"
            />
          </div>
        ) : null}

        <p className="mt-auto text-[11px] leading-4 text-secondary">{hasPhotos ? COPY.dropHint : COPY.textOnlyHint}</p>
      </div>
    </form>
  );
}

/** File ▸ New from a Design…: cards, invitations, menus, sale signs and stories built from live layers. */
export function DesignPickerDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const formId = useId();
  const visit = useDialogVisit(open);
  const firstRef = useRef<HTMLButtonElement>(null);
  const [subtitle, setSubtitle] = useState('');
  const [busyVisit, setBusyVisit] = useState<unknown>(null);
  const [canceling, setCanceling] = useState(false);
  const [progress, setProgress] = useState<BuildProgress | null>(null);
  const [showProgress, setShowProgress] = useState(false);
  const runRef = useRef<{ visit: unknown; controller: AbortController; creating: boolean } | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per open visit so tabs stay stable while choosing.
  const openTabs = useMemo(() => (open ? readOpenTabPhotos() : []), [visit]);

  const busy = busyVisit === visit;

  useEffect(() => () => { runRef.current?.controller.abort(); }, []);

  useEffect(() => {
    if (!busy) {
      setShowProgress(false);
      setProgress(null);
      setCanceling(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowProgress(true), PROGRESS_SHOW_DELAY_MS);
    return () => { window.clearTimeout(timer); };
  }, [busy]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      const active = runRef.current;
      if (active && active.visit === visit) {
        active.controller.abort();
        // Once the new tab is being built, hold the dialog open until rollback closes it cleanly.
        if (active.creating) {
          setCanceling(true);
          return;
        }
        runRef.current = null;
        setBusyVisit(null);
      }
    }
    onOpenChange(next);
  };

  const beginSubmit = (): SubmitRun => {
    const controller = new AbortController();
    const run = { visit, controller, creating: false };
    runRef.current = run;
    setBusyVisit(visit);
    setCanceling(false);
    setProgress({ fraction: 0.04, step: 'Preparing design…' });
    return {
      signal: controller.signal,
      markCreating: () => { run.creating = true; },
      reportProgress: (fraction, step) => {
        if (runRef.current === run && !controller.signal.aborted) {
          setProgress({ fraction, step });
        }
      },
      end: () => {
        if (runRef.current === run) runRef.current = null;
        setBusyVisit((current: unknown) => (current === visit ? null : current));
        setCanceling(false);
        if (run.creating && controller.signal.aborted) onOpenChange(false);
      },
    };
  };

  const pct = progress ? Math.max(4, Math.min(100, Math.round(progress.fraction * 100))) : 0;

  return (
    <Dialog
      footer={(
        <>
          {busy && showProgress && progress ? (
            <div
              aria-label={progress.step}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={pct}
              className="mr-auto flex min-w-0 max-w-[320px] flex-1 items-center gap-2.5"
              data-design-progress=""
              role="progressbar"
            >
              <span className="truncate text-[11px] text-secondary">{progress.step}</span>
              <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-control-fill">
                <ProgressFill percent={pct} />
              </span>
              <span className="numeric shrink-0 text-[11px] text-secondary">{pct}%</span>
            </div>
          ) : null}
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            type="button"
            {...busyRefusal(canceling, () => handleOpenChange(false))}
          >
            <SteadyLabel busy={canceling} rest={COPY.cancel} working={COPY.canceling} />
          </button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} form={formId} type="submit" {...busyRefusal(busy)}>
            <SteadyLabel busy={busy} rest={COPY.create} working={COPY.creating} />
          </button>
        </>
      )}
      icon={NewFromDesign}
      initialFocusRef={firstRef as RefObject<HTMLElement>}
      onOpenChange={handleOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      <DesignPickerBody
        firstRef={firstRef}
        formId={formId}
        initialOpenTabs={openTabs}
        key={visit}
        onBeginSubmit={beginSubmit}
        onDone={() => onOpenChange(false)}
        onSubtitle={setSubtitle}
      />
    </Dialog>
  );
}
