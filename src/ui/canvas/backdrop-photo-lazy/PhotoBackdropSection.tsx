import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { Check, Image as ImageIcon, RotateCcw } from 'lucide-react';

import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { fileOpenFailure } from '@/ui/canvas/hooks/documentOpenFailure';
import { currentBackdropReview } from '@/ui/canvas/hooks/useBackgroundReplacement';
import type { OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';
import { isOverCanvas, isPhotoSheetBackdrop } from '@/ui/dialogs/photoSheet';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Slider } from '@/ui/primitives/Slider';

import {
  clampBackdropPan,
  DEFAULT_PHOTO_BACKDROP_OPTIONS,
  type PhotoBackdropOptions,
} from './photoBackdropFit';
import {
  createPhotoBackdropSession,
  loadBackdropPhotoFromFile,
  loadBackdropPhotoFromTab,
  type PhotoBackdropSession,
} from './photoBackdropSession';

const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff';

const COPY = {
  openPhotos: 'Open photos',
  drop: 'Drop a photo here',
  choose: 'Choose Photo…',
  chooseAnother: 'Change',
  opening: (name: string) => `Opening “${name}”…`,
  unreadable: (name: string) => `“${name}” could not be opened. Choose another photo.`,
  matchHeading: 'Match to photo',
  light: 'Light',
  softness: 'Softness',
  grain: 'Grain',
  shadow: 'Shadow',
  size: 'Size',
  dragHint: 'Drag on the photo to position the background.',
  zoomToDragHint: 'Increase Size to reposition this photo.',
  reset: 'Reset',
} as const;

export interface PhotoBackdropControl {
  readonly ready: boolean;
  readonly busy: boolean;
  readonly photoName: string | null;
  readonly thumbnailUrl: string | null;
  readonly keep: (onProgress?: (fraction: number) => void, signal?: AbortSignal) => Promise<boolean | string>;
}

interface Props {
  /** Tab id to load immediately when Ask offered a single open photo by name. */
  readonly initialTabId?: string | null;
  readonly disabled?: boolean;
  readonly onControlChange: (control: PhotoBackdropControl) => void;
  readonly onProblem: (message: string | null) => void;
}

/**
 * The Photo choice inside Replace Background: picks an open tab or a photo from disk,
 * previews it live behind the cut-out with one-press Light / Softness / Grain / Shadow
 * toggles, and lets the person drag and resize the background photo under the subject.
 */
export function PhotoBackdropSection({ disabled = false, initialTabId, onControlChange, onProblem }: Props) {
  const actions = useCanvasActions();
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  const tabs = useDocumentTabsStore((state) => state.tabs);
  const otherTabs = tabs.filter(({ id, session }) => id !== activeTabId && session?.document);

  const [session, setSession] = useState<PhotoBackdropSession | null>(null);
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const [options, setOptions] = useState<PhotoBackdropOptions>(DEFAULT_PHOTO_BACKDROP_OPTIONS);
  const [openingName, setOpeningName] = useState<string | null>(null);
  const [pickingAnother, setPickingAnother] = useState(false);

  const sessionRef = useRef<PhotoBackdropSession | null>(null);
  const optionsRef = useRef<PhotoBackdropOptions>(options);
  optionsRef.current = options;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const autoLoadedRef = useRef(false);

  const releaseSession = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    setOpeningName(null);
    setSession(null);
    setThumbnail(null);
  }, []);

  useEffect(() => () => {
    autoLoadedRef.current = false;
    releaseSession();
  }, [releaseSession]);

  // Publish live keep handle, thumbnail, and readiness back to BackgroundReplacementDialog.
  useEffect(() => {
    onControlChange({
      ready: session !== null && openingName === null && !pickingAnother,
      busy: openingName !== null,
      photoName: session?.name ?? null,
      thumbnailUrl: session && !pickingAnother ? thumbnail : null,
      keep: async (onProgress, signal) => {
        const live = sessionRef.current;
        if (!live) return false;
        return live.keep(optionsRef.current, onProgress, signal);
      },
    });
  }, [onControlChange, openingName, pickingAnother, session, thumbnail]);

  // Update the transient canvas preview whenever toggles, pan, or zoom change.
  useEffect(() => {
    sessionRef.current?.updatePreview(options);
  }, [options, session]);

  // Allow dragging directly on the photo sheet backdrop over the canvas without dismissing the dialog.
  useEffect(() => {
    if (!session || pickingAnother) return;
    let drag: { readonly pointerId: number; readonly startX: number; readonly startY: number; readonly basePanX: number; readonly basePanY: number } | null = null;
    let activeBackdrop: HTMLElement | null = null;
    let prevCursor = '';

    const setBackdropCursor = (el: HTMLElement | null, cursor: string) => {
      if (activeBackdrop && activeBackdrop !== el) activeBackdrop.style.cursor = prevCursor;
      if (el && el !== activeBackdrop) {
        activeBackdrop = el;
        prevCursor = el.style.cursor;
      }
      if (el) el.style.cursor = cursor;
    };
    const canPanNow = () => {
      const { maxPanX, maxPanY } = clampBackdropPan(
        session.frame,
        { w: session.width, h: session.height },
        optionsRef.current.panX,
        optionsRef.current.panY,
        optionsRef.current.zoom,
      );
      return maxPanX > 0 || maxPanY > 0;
    };
    const onCanvas = (event: MouseEvent) => isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY);
    const letGo = () => {
      drag = null;
      if (activeBackdrop) activeBackdrop.style.cursor = canPanNow() ? 'grab' : prevCursor;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!onCanvas(event)) return;
      // Stop Radix Dialog from dismissing on outside pointerdown over the canvas.
      event.preventDefault();
      event.stopPropagation();
      if (disabledRef.current || drag || event.button !== 0 || !event.isPrimary) return;
      if (!canPanNow()) return;
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        basePanX: optionsRef.current.panX,
        basePanY: optionsRef.current.panY,
      };
      setBackdropCursor(event.target as HTMLElement, 'grabbing');
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag) {
        if (isPhotoSheetBackdrop(event.target)) {
          setBackdropCursor(event.target, isOverCanvas(event.clientX, event.clientY) && canPanNow() ? 'grab' : prevCursor);
        }
        return;
      }
      if (event.pointerId !== drag.pointerId) return;
      if (event.buttons === 0) { letGo(); return; }
      event.preventDefault();
      const zoom = Math.max(0.05, useEditorStore.getState().viewport.zoom);
      const rawPanX = drag.basePanX + (event.clientX - drag.startX) / zoom;
      const rawPanY = drag.basePanY + (event.clientY - drag.startY) / zoom;
      const clamped = clampBackdropPan(session.frame, { w: session.width, h: session.height }, rawPanX, rawPanY, optionsRef.current.zoom);
      setOptions((prev) => (prev.panX === clamped.panX && prev.panY === clamped.panY ? prev : { ...prev, panX: clamped.panX, panY: clamped.panY }));
    };
    const onPointerUp = (event: PointerEvent) => {
      if (drag && event.pointerId === drag.pointerId) letGo();
    };
    const keepFocus = (event: MouseEvent) => {
      if (onCanvas(event)) event.preventDefault();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (!drag || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const { basePanX, basePanY } = drag;
      setOptions((prev) => ({ ...prev, panX: basePanX, panY: basePanY }));
      letGo();
    };
    const onWheel = (event: WheelEvent) => {
      if ((event.target instanceof Element && event.target.closest('[role="dialog"]')) || !isOverCanvas(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('mousedown', keepFocus, true);
    const stopEscape = addCanvasKeyListener(window, 'keydown', onEscape, { capture: true });
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      if (activeBackdrop) activeBackdrop.style.cursor = prevCursor;
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('mousedown', keepFocus, true);
      stopEscape();
      window.removeEventListener('wheel', onWheel, true);
    };
  }, [pickingAnother, session]);

  const startLoad = useCallback(async (
    name: string,
    thumb: string | null,
    load: (signal: AbortSignal) => Promise<OtherPhoto | null>,
  ) => {
    const review = currentBackdropReview();
    if (!review || !actions) return;
    releaseSession();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    setOpeningName(name);
    setPickingAnother(false);
    onProblem(null);

    try {
      const other = await load(signal);
      if (signal.aborted) {
        other?.close();
        return;
      }
      if (!other) throw new Error('The photo could not be read.');
      const nextOptions = DEFAULT_PHOTO_BACKDROP_OPTIONS;
      setOptions(nextOptions);
      const created = await createPhotoBackdropSession(review, other, actions, nextOptions, signal, (message) => onProblem(message));
      if (signal.aborted) {
        created.dispose();
        return;
      }
      sessionRef.current = created;
      setSession(created);
      setThumbnail(thumb);
    } catch (error) {
      if (signal.aborted) return;
      onProblem(fileOpenFailure(error, COPY.unreadable(name), name));
    } finally {
      if (!signal.aborted) setOpeningName(null);
    }
  }, [actions, onProblem, releaseSession]);

  const pickTab = useCallback((tab: DocumentTabSession) => {
    if (!actions) return;
    const title = tab.displayTitle ?? tab.title;
    void startLoad(title, tab.preview ?? null, (signal) => loadBackdropPhotoFromTab(tab, actions, signal));
  }, [actions, startLoad]);

  const pickFile = useCallback((file: File | undefined) => {
    if (!file) return;
    const previewUrl = URL.createObjectURL(file);
    void startLoad(file.name, previewUrl, async (signal) => {
      try {
        return await loadBackdropPhotoFromFile(file, signal);
      } catch (error) {
        URL.revokeObjectURL(previewUrl);
        throw error;
      }
    });
  }, [startLoad]);

  useEffect(() => () => {
    if (thumbnail?.startsWith('blob:')) URL.revokeObjectURL(thumbnail);
  }, [thumbnail]);

  // When a specific open tab was requested (or exactly one other photo is open), load it straight into preview.
  useEffect(() => {
    if (autoLoadedRef.current || session || openingName || pickingAnother) return;
    const targetTab = initialTabId
      ? otherTabs.find((tab) => tab.id === initialTabId)
      : otherTabs.length === 1 ? otherTabs[0] : undefined;
    if (targetTab) {
      autoLoadedRef.current = true;
      pickTab(targetTab);
    }
  }, [initialTabId, openingName, otherTabs, pickTab, pickingAnother, session]);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    if (!disabled) pickFile(event.dataTransfer.files[0]);
  };

  const toggle = (key: 'light' | 'softness' | 'grain' | 'shadow') => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const panLimits = session
    ? clampBackdropPan(session.frame, { w: session.width, h: session.height }, options.panX, options.panY, options.zoom)
    : null;
  const canDragPhoto = Boolean(panLimits && (panLimits.maxPanX > 0 || panLimits.maxPanY > 0));
  const movedOrZoomed = options.panX !== 0 || options.panY !== 0 || options.zoom !== 1;

  const fitToggles: readonly { readonly key: 'light' | 'softness' | 'grain' | 'shadow'; readonly label: string }[] = session ? [
    { key: 'light', label: COPY.light },
    ...(session.fit.blur > 0 ? [{ key: 'softness' as const, label: COPY.softness }] : []),
    ...(session.fit.grain ? [{ key: 'grain' as const, label: COPY.grain }] : []),
    ...(session.fit.shadow ? [{ key: 'shadow' as const, label: COPY.shadow }] : []),
  ] : [];

  return (
    <div
      className="space-y-3"
      data-backdrop-photo-section=""
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      {openingName ? (
        <div className="flex items-center gap-2 rounded-floating bg-control-fill px-3 py-3 text-[12px] text-secondary" role="status">
          <BusyMark size={14} />
          <span className="truncate">{COPY.opening(openingName)}</span>
        </div>
      ) : session && !pickingAnother ? (
        <>
          <div className="flex items-center gap-2.5 rounded-floating bg-control-fill p-2.5">
            <span className="flex h-8 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-panel shadow-[inset_0_0_0_1px_var(--control-edge)]">
              {thumbnail ? (
                <img alt="" className="h-full w-full object-cover" draggable={false} src={thumbnail} />
              ) : (
                <ImageIcon aria-hidden="true" className="h-4 w-4 text-secondary" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-medium text-primary" data-backdrop-photo-name="">{session.name}</div>
              <div className="text-[11px] tabular-nums text-secondary">{session.width} × {session.height}</div>
            </div>
            <button
              className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover disabled:opacity-dim"
              data-backdrop-photo-change=""
              disabled={disabled}
              onClick={() => {
                if (otherTabs.length > 0) setPickingAnother(true);
                else fileInputRef.current?.click();
              }}
              type="button"
            >
              {COPY.chooseAnother}
            </button>
          </div>

          {fitToggles.length > 0 && (
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.matchHeading}</div>
              <div className="flex flex-wrap gap-1.5" data-backdrop-photo-toggles="">
                {fitToggles.map(({ key, label }) => {
                  const active = options[key];
                  return (
                    <button
                      aria-pressed={active}
                      className={
                        'focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded-floating px-2.5 text-[12px] font-medium transition-colors duration-150 disabled:opacity-dim '
                        + (active
                          ? 'bg-action text-on-action'
                          : 'bg-control-fill text-secondary hover:bg-button-fill-hover hover:text-primary')
                      }
                      data-backdrop-photo-toggle={key}
                      disabled={disabled}
                      key={key}
                      onClick={() => toggle(key)}
                      type="button"
                    >
                      {active ? <Check aria-hidden="true" className="h-3 w-3" strokeWidth={2.75} /> : null}
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1.5 rounded-floating bg-control-fill px-3 py-2.5" data-backdrop-photo-zoom="">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-secondary">{COPY.size}</span>
              <span className="text-[11px] font-medium tabular-nums text-primary">{Math.round(options.zoom * 100)}%</span>
            </div>
            <Slider
              defaultValue={100}
              disabled={disabled}
              label={COPY.size}
              max={250}
              min={100}
              onChange={(value) => {
                const nextZoom = value / 100;
                setOptions((prev) => {
                  const clamped = clampBackdropPan(session.frame, { w: session.width, h: session.height }, prev.panX, prev.panY, nextZoom);
                  return { ...prev, zoom: nextZoom, panX: clamped.panX, panY: clamped.panY };
                });
              }}
              step={1}
              value={Math.round(options.zoom * 100)}
              valueText={`${Math.round(options.zoom * 100)}%`}
            />
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] text-muted">{canDragPhoto ? COPY.dragHint : COPY.zoomToDragHint}</span>
              {movedOrZoomed ? (
                <button
                  className="focus-ring inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-secondary hover:bg-button-fill-hover hover:text-primary disabled:opacity-dim"
                  data-backdrop-photo-reset=""
                  disabled={disabled}
                  onClick={() => setOptions((prev) => ({ ...prev, panX: 0, panY: 0, zoom: 1 }))}
                  type="button"
                >
                  <RotateCcw aria-hidden="true" className="h-3 w-3" />
                  {COPY.reset}
                </button>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-2.5">
          {otherTabs.length > 0 && (
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.openPhotos}</div>
              <div className="grid max-h-[144px] grid-cols-3 gap-2 overflow-y-auto p-0.5">
                {otherTabs.map((tab) => {
                  const title = tab.displayTitle ?? tab.title;
                  return (
                    <button
                      className="focus-ring mo-press min-w-0 rounded text-left"
                      data-backdrop-photo-tab={tab.id}
                      key={tab.id}
                      onClick={() => pickTab(tab)}
                      title={title}
                      type="button"
                    >
                      <span className="block aspect-[4/3] overflow-hidden rounded bg-control-fill shadow-[inset_0_0_0_1px_var(--control-edge)]">
                        {tab.preview ? <img alt="" className="h-full w-full object-cover" draggable={false} src={tab.preview} /> : null}
                      </span>
                      <span className="mt-1 block truncate text-[11px] leading-4 text-secondary">{title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col items-center justify-center gap-2 rounded-floating bg-control-fill px-4 py-4 text-center text-[12px] text-secondary shadow-[inset_0_0_0_1px_var(--control-hairline)]">
            <p>{COPY.drop}</p>
            <div className="flex items-center gap-2">
              <button
                className={BUTTON_SECONDARY}
                data-backdrop-photo-choose=""
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                {COPY.choose}
              </button>
              {pickingAnother && session ? (
                <button
                  className="btn btn-quiet focus-ring h-7 rounded px-2 text-[12px] text-secondary hover:bg-button-fill-hover hover:text-primary"
                  onClick={() => setPickingAnother(false)}
                  type="button"
                >
                  Back
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <input
        accept={PHOTO_ACCEPT}
        aria-label={COPY.choose}
        className="hidden"
        data-backdrop-photo-input=""
        onChange={(event) => {
          pickFile(event.target.files?.[0]);
          event.target.value = '';
        }}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />
    </div>
  );
}
