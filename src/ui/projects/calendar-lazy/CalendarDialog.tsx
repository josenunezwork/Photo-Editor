/**
 * New Calendar / Change Calendar Design dialog.
 *
 * Calm, uncluttered, modern: live proportional page preview + draggable 13-page
 * filmstrip on the left; three focused inspector tabs (Design, Style, Dates) on
 * the right. Uses only `tokens.css` neutral grays, black/white, and `--door`.
 */

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  X,
} from 'lucide-react';

import {
  calendarPageLabels,
  computeCalendarPageLayout,
} from '@/lib/document/calendar/calendarLayout';
import { daysInMonth } from '@/lib/document/calendar/calendarDates';
import { CALENDAR_HOLIDAY_COUNTRIES, type CalendarHolidayCountry } from '@/lib/document/calendar/calendarHolidays';
import { CALENDAR_LOCALE_OPTIONS, formatMonthName } from '@/lib/document/calendar/calendarLocale';
import {
  CALENDAR_PAPERS,
  formatPaperSizeCaption,
  type CalendarOrientation,
  type CalendarPaperId,
} from '@/lib/document/calendar/calendarPaper';
import {
  CALENDAR_DESIGNS,
  CALENDAR_PALETTES,
  CALENDAR_TYPOGRAPHY,
  calendarPageCount,
  calendarPaletteColors,
  createDefaultCalendarSpec,
  deriveCalendarColors,
  type CalendarDesignId,
  type CalendarOwnDay,
  type CalendarPhotoOrderMode,
  type CalendarSpec,
  type CalendarTypographyId,
} from '@/lib/document/calendar/calendarTypes';
import {
  assignPhotosToCalendarSlots,
  CENTER_FOCUS,
} from '@/lib/document/calendar/photoFocalPoint';
import { prepareCalendarPhotoPreview } from '@/lib/document/calendar/calendarDocument';
import {
  applyCalendarDesignToAllPages,
  createCalendarProject,
  loadCalendarProjectPreviewSlots,
  loadCalendarRecord,
  type CalendarBuildProgress,
  type CalendarPhotoSlotInput,
} from './calendarProject';
import { photoLayoutIn } from '@/lib/layer/photoLayouts';
import { readCaptureMetadata } from '@/lib/library/captureMetadata';
import { findCalendarPageIdentity } from '@/lib/shell/calendarState';
import { countNoun } from '@/lib/shell/copyFormat';
import { createId } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import {
  ColorSwatch,
  Dialog,
  Select,
  Switch,
  TextField,
  ToggleGroup,
} from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_FILL } from '@/ui/primitives/buttonStyles';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { CALENDAR_COPY as COPY } from './calendarCopy';
import { CalendarPagePreview } from './CalendarPagePreview';

const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff';
const PREVIEW_MAX_W = 492;
const PREVIEW_MAX_H = 368;
/** Poster hides the 13-slot filmstrip + pager (~108 px); expand preview by the same amount so the dialog never jumps. */
const POSTER_PREVIEW_MAX_H = PREVIEW_MAX_H + 108;
/** Max concurrent photo decodes when importing up to 13 camera files so 24 MP batches stay responsive. */
const PREVIEW_DECODE_CONCURRENCY = 3;

interface PoolPhoto {
  readonly key: string;
  readonly name: string;
  readonly url: string | null;
  readonly file?: File;
  readonly tabId?: string;
  readonly existingPageIndex?: number;
  readonly capturedAt?: number;
  readonly size?: Size;
  readonly focus: Point;
  /** True once the user manually dragged the crop focus (so async saliency won't overwrite it). */
  readonly manualFocus?: boolean;
}

type InspectorTab = 'design' | 'style' | 'dates';

function DesignGlyph({ id, chosen }: { readonly id: CalendarDesignId; readonly chosen: boolean }) {
  const stroke = chosen ? 'var(--text-primary)' : 'var(--text-secondary)';
  const muted = chosen ? 'var(--text-secondary)' : 'var(--text-muted)';
  const fill = chosen ? 'var(--accent-surface-strong)' : 'var(--field-fill)';
  const accent = 'var(--door)';

  return (
    <svg aria-hidden="true" className="h-11 w-9 shrink-0" viewBox="0 0 36 44">
      <rect fill="none" height="42" rx="2.5" stroke={stroke} strokeWidth="1.2" width="34" x="1" y="1" />
      {id === 'strip' ? (
        <>
          <rect fill={fill} height="27" rx="1" width="28" x="4" y="4" />
          <line stroke={muted} strokeWidth="0.9" x1="4" x2="32" y1="34" y2="34" />
          <line stroke={stroke} strokeDasharray="1.5 1.8" strokeWidth="1.4" x1="4" x2="32" y1="38" y2="38" />
          <circle cx="14" cy="40.5" fill={accent} r="1.1" />
        </>
      ) : id === 'grid' ? (
        <>
          <rect fill={fill} height="17" rx="1" width="28" x="4" y="4" />
          <line stroke={muted} strokeWidth="0.9" x1="4" x2="32" y1="25" y2="25" />
          <line stroke={muted} strokeWidth="0.7" x1="4" x2="32" y1="29.5" y2="29.5" />
          <line stroke={muted} strokeWidth="0.7" x1="4" x2="32" y1="34" y2="34" />
          <line stroke={muted} strokeWidth="0.7" x1="4" x2="32" y1="38.5" y2="38.5" />
          <circle cx="10" cy="31.5" fill={accent} r="1.1" />
        </>
      ) : id === 'poster' ? (
        <>
          <rect fill={fill} height="16" rx="1" width="14" x="11" y="14" />
          {/* Top 4 mini months */}
          {[4, 11.5, 19, 26.5].map((x) => (
            <rect fill={muted} height="5" key={`t-${x}`} opacity="0.55" rx="0.6" width="5.5" x={x} y="6" />
          ))}
          {/* Side 4 mini months */}
          {[14, 22.5].map((y) => (
            <g key={`s-${y}`}>
              <rect fill={muted} height="7" opacity="0.55" rx="0.6" width="5.5" x="4" y={y} />
              <rect fill={muted} height="7" opacity="0.55" rx="0.6" width="5.5" x="26.5" y={y} />
            </g>
          ))}
          {/* Bottom 4 mini months */}
          {[4, 11.5, 19, 26.5].map((x) => (
            <rect fill={muted} height="5" key={`b-${x}`} opacity="0.55" rx="0.6" width="5.5" x={x} y="33" />
          ))}
        </>
      ) : (
        <>
          {/* Desk tent fold line + inverted back + front photo & grid */}
          <line stroke={muted} strokeWidth="0.7" x1="10" x2="26" y1="10" y2="10" />
          <line stroke={muted} strokeWidth="0.7" x1="10" x2="26" y1="14" y2="14" />
          <line stroke={accent} strokeDasharray="2.2 1.8" strokeWidth="1" x1="3" x2="33" y1="22" y2="22" />
          <rect fill={fill} height="14" rx="1" width="13" x="4" y="25.5" />
          <line stroke={muted} strokeWidth="0.8" x1="19.5" x2="32" y1="29" y2="29" />
          <line stroke={muted} strokeWidth="0.7" x1="19.5" x2="32" y1="33" y2="33" />
          <line stroke={muted} strokeWidth="0.7" x1="19.5" x2="32" y1="37" y2="37" />
        </>
      )}
    </svg>
  );
}

function readOpenTabPhotos(): PoolPhoto[] {
  const tabs = useDocumentTabsStore.getState().tabs.filter(
    ({ session, origin }) =>
      session?.document
      && origin !== undefined
      && !findCalendarPageIdentity(session.document)
      && !photoLayoutIn(session.document),
  );
  return tabs.slice(0, 13).map(({ displayTitle, id, preview, session, title }): PoolPhoto => {
    const doc = session!.document!;
    return {
      key: `tab-${id}`,
      name: displayTitle ?? title,
      url: preview ?? null,
      tabId: id,
      size: { w: doc.width, h: doc.height },
      focus: CENTER_FOCUS,
    };
  });
}

interface CalendarBodyProps {
  readonly mode: 'create' | 'edit';
  readonly editCalendarId: string | null;
  readonly formId: string;
  readonly onDone: () => void;
  readonly onSubtitle: (text: string) => void;
  readonly onPrimaryLabel: (label: string) => void;
  readonly busy: boolean;
  readonly progress: CalendarBuildProgress | null;
  readonly onProgress: (progress: CalendarBuildProgress | null) => void;
  readonly beginRun: () => { readonly signal: AbortSignal; readonly end: () => void };
}

function CalendarBody({
  mode,
  editCalendarId,
  formId,
  onDone,
  onSubtitle,
  onPrimaryLabel,
  busy,
  onProgress,
  beginRun,
}: CalendarBodyProps) {
  const actions = useCanvasActions();
  const existingRecord = useMemo(
    () => (mode === 'edit' && editCalendarId ? loadCalendarRecord(editCalendarId) : null),
    [editCalendarId, mode],
  );

  const [spec, setSpec] = useState<CalendarSpec>(() =>
    existingRecord ? existingRecord.spec : createDefaultCalendarSpec(),
  );
  const [tab, setTab] = useState<InspectorTab>('design');
  const [activePageIndex, setActivePageIndex] = useState(() => {
    if (existingRecord?.spec.design === 'poster') return 0;
    if (mode === 'edit' && existingRecord) {
      const liveId = findCalendarPageIdentity(useEditorStore.getState().document);
      if (liveId?.calendarId === existingRecord.calendarId) return liveId.pageIndex;
    }
    return 1;
  });
  const [orderMode, setOrderMode] = useState<CalendarPhotoOrderMode>(mode === 'edit' ? 'manual' : 'date-taken');

  // Photo pool and explicit 13-slot assignment (Cover + 12 months).
  const [pool, setPool] = useState<PoolPhoto[]>(() => (mode === 'create' ? readOpenTabPhotos() : []));
  const [manualSlots, setManualSlots] = useState<readonly (string | null)[]>(() => new Array<string | null>(13).fill(null));
  const [customEditedPageCount, setCustomEditedPageCount] = useState(0);
  const [dragFromSlot, setDragFromSlot] = useState<number | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null);

  // Own-day quick input state.
  const [ownMonth, setOwnMonth] = useState<number>(spec.startMonth);
  const [ownDay, setOwnDay] = useState<number>(7);
  const [ownLabel, setOwnLabel] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const previewQueueRef = useRef<{ readonly key: string; readonly file: File }[]>([]);
  const activeDecodesRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const abort = new AbortController();
    previewAbortRef.current = abort;
    const urls = objectUrlsRef.current;
    const queue = previewQueueRef.current;
    return () => {
      mountedRef.current = false;
      abort.abort();
      queue.length = 0;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  // Load saved preview slots (including parked month pages) and custom-edit count when editing an existing calendar.
  useEffect(() => {
    if (mode !== 'edit' || !existingRecord) return;
    const controller = new AbortController();
    const liveId = findCalendarPageIdentity(useEditorStore.getState().document);
    const priorityPageIndex = liveId?.calendarId === existingRecord.calendarId
      ? liveId.pageIndex
      : (existingRecord.spec.design === 'poster' ? 0 : 1);

    void loadCalendarProjectPreviewSlots(existingRecord, {
      priorityPageIndex,
      signal: controller.signal,
      onThumbnail: (pageIndex, url) => {
        if (controller.signal.aborted || !mountedRef.current) return;
        const targetKey = `existing-${pageIndex.toString()}`;
        setPool((prev) => prev.map((item) => (item.key === targetKey ? { ...item, url } : item)));
      },
    }).then((loaded) => {
      if (controller.signal.aborted || !mountedRef.current) return;
      setCustomEditedPageCount(loaded.customEditedPageCount);
      setPool((prev) => {
        const existingUrlByKey = new Map(prev.map((item) => [item.key, item.url]));
        return loaded.slots.map((slot) => {
          const key = `existing-${slot.pageIndex.toString()}`;
          return {
            key,
            name: slot.name,
            url: existingUrlByKey.get(key) ?? slot.url,
            existingPageIndex: slot.pageIndex,
            focus: slot.focus,
            manualFocus: true,
          };
        });
      });
      const nextSlots = new Array<string | null>(13).fill(null);
      loaded.slots.forEach((slot, idx) => {
        const target = slot.pageIndex ?? idx;
        if (target >= 0 && target < 13) nextSlots[target] = `existing-${slot.pageIndex.toString()}`;
      });
      setManualSlots(nextSlots);
    });
    return () => { controller.abort(); };
  }, [existingRecord, mode]);

  const poolByKey = useMemo(() => new Map(pool.map((photo) => [photo.key, photo])), [pool]);

  const computedSlots = useMemo<readonly (PoolPhoto | null)[]>(() => {
    if (orderMode === 'manual') {
      return manualSlots.map((key) => (key ? poolByKey.get(key) ?? null : null));
    }
    return assignPhotosToCalendarSlots(pool, spec.year, spec.startMonth, orderMode);
  }, [manualSlots, orderMode, pool, poolByKey, spec.startMonth, spec.year]);

  const pageLabels = useMemo(() => calendarPageLabels(spec), [spec]);
  const totalPages = calendarPageCount(spec.design);
  const safePageIndex = Math.max(0, Math.min(totalPages - 1, activePageIndex));

  const layout = useMemo(
    () => computeCalendarPageLayout(spec, safePageIndex),
    [safePageIndex, spec],
  );

  // For Year Poster, slot 0 is the center hero photo (only fall back to first available before manual removal).
  const activePhoto = spec.design === 'poster'
    ? (orderMode === 'manual'
        ? (computedSlots[0] ?? null)
        : (computedSlots[0] ?? computedSlots.find((p): p is PoolPhoto => p !== null) ?? null))
    : (computedSlots[safePageIndex] ?? null);

  const datedCount = useMemo(
    () => pool.filter((photo) => typeof photo.capturedAt === 'number').length,
    [pool],
  );

  useEffect(() => {
    const sizeText = formatPaperSizeCaption(spec.paper, spec.orientation);
    const pagesText = countNoun(totalPages, 'page');
    const photoText = spec.design === 'poster'
      ? (activePhoto ? ' · 1 photo' : '')
      : pool.length > 0
        ? ` · ${countNoun(pool.length, 'photo')}`
        : '';
    onSubtitle(`${sizeText} · ${pagesText}${photoText}`);
    onPrimaryLabel(mode === 'edit' ? COPY.applyAll : spec.design === 'poster' ? COPY.create1 : COPY.create13);
  }, [activePhoto, mode, onPrimaryLabel, onSubtitle, pool.length, spec.design, spec.orientation, spec.paper, totalPages]);

  const drainPreviewQueue = useCallback(() => {
    const signal = previewAbortRef.current?.signal;
    while (activeDecodesRef.current < PREVIEW_DECODE_CONCURRENCY && previewQueueRef.current.length > 0) {
      const task = previewQueueRef.current.shift()!;
      activeDecodesRef.current += 1;
      void (async () => {
        try {
          const [prepared, meta] = await Promise.all([
            prepareCalendarPhotoPreview(task.file, signal),
            readCaptureMetadata(task.file).catch(() => null),
          ]);
          if (!mountedRef.current || signal?.aborted) {
            if (prepared.url) URL.revokeObjectURL(prepared.url);
            return;
          }
          if (prepared.url) objectUrlsRef.current.add(prepared.url);
          setPool((prev) =>
            prev.map((item) =>
              item.key === task.key
                ? {
                    ...item,
                    url: prepared.url,
                    ...(prepared.size ? { size: prepared.size } : {}),
                    ...(meta?.capturedAt ? { capturedAt: meta.capturedAt } : {}),
                    focus: item.manualFocus ? item.focus : prepared.focus,
                  }
                : item,
            ),
          );
        } finally {
          activeDecodesRef.current = Math.max(0, activeDecodesRef.current - 1);
          if (mountedRef.current && !signal?.aborted) drainPreviewQueue();
        }
      })();
    }
  }, []);

  const addFiles = useCallback((files: readonly File[], targetSlot?: number) => {
    const valid = files.filter(
      (file) => file.type.startsWith('image/') || /\.(?:avif|heic|heif|hif|tiff?|jpe?g|png|webp)$/iu.test(file.name),
    );
    if (valid.length === 0) return;

    const added: PoolPhoto[] = valid.map((file) => {
      const key = createId('cal-photo');
      previewQueueRef.current.push({ key, file });
      return {
        key,
        name: file.name,
        url: null,
        file,
        focus: CENTER_FOCUS,
      };
    });

    setPool((prev) => [...prev, ...added]);
    drainPreviewQueue();

    // Year poster: choosing or dropping a photo immediately replaces the center hero slot (slot 0).
    if (spec.design === 'poster') {
      const baseKeys = computedSlots.map((slot) => slot?.key ?? null);
      baseKeys[0] = added[0]!.key;
      setManualSlots(baseKeys);
      setOrderMode('manual');
      return;
    }

    // Explicit drop onto a specific month slot, or adding/replacing in manual (`edit`) mode.
    if (targetSlot !== undefined || orderMode === 'manual') {
      const baseKeys = orderMode === 'manual'
        ? [...manualSlots]
        : computedSlots.map((slot) => slot?.key ?? null);
      const anchor = Math.max(0, Math.min(12, targetSlot ?? safePageIndex));

      if (added.length === 1 || targetSlot !== undefined) {
        // Replace starting at the active or dropped slot so choosing a photo is never silently ignored.
        for (let i = 0; i < added.length && anchor + i < 13; i += 1) {
          baseKeys[anchor + i] = added[i]!.key;
        }
      } else {
        // Multi-file add in manual mode: fill empty slots first, then overwrite from the active slot.
        let cursor = 0;
        if (baseKeys[anchor] === null && cursor < added.length) {
          baseKeys[anchor] = added[cursor]!.key;
          cursor += 1;
        }
        for (let i = 0; i < 13 && cursor < added.length; i += 1) {
          if (baseKeys[i] === null) {
            baseKeys[i] = added[cursor]!.key;
            cursor += 1;
          }
        }
        for (let offset = 0; offset < 13 && cursor < added.length; offset += 1) {
          baseKeys[(anchor + offset) % 13] = added[cursor]!.key;
          cursor += 1;
        }
      }

      setManualSlots(baseKeys);
      setOrderMode('manual');
    }
  }, [computedSlots, drainPreviewQueue, manualSlots, orderMode, safePageIndex, spec.design]);

  const swapSlots = useCallback((from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= 13 || to >= 13) return;
    const baseKeys = computedSlots.map((slot) => slot?.key ?? null);
    const next = [...baseKeys];
    const tmp = next[from]!;
    next[from] = next[to]!;
    next[to] = tmp;
    setManualSlots(next);
    setOrderMode('manual');
  }, [computedSlots]);

  const removeSlotPhoto = useCallback((slotIndex: number) => {
    const baseKeys = computedSlots.map((slot) => slot?.key ?? null);
    baseKeys[slotIndex] = null;
    setManualSlots(baseKeys);
    setOrderMode('manual');
  }, [computedSlots]);

  const handleFocusChange = useCallback((nextFocus: Point) => {
    if (!activePhoto) return;
    setPool((prev) =>
      prev.map((item) => (item.key === activePhoto.key ? { ...item, focus: nextFocus, manualFocus: true } : item)),
    );
  }, [activePhoto]);

  const handleAddOwnDay = () => {
    const label = ownLabel.trim();
    if (!label) return;
    const maxDay = daysInMonth(2024, ownMonth); // Allow Feb 29 for leap-year birthdays.
    const clampedDay = Math.max(1, Math.min(maxDay, Math.floor(ownDay) || 1));
    const entry: CalendarOwnDay = {
      id: createId('ownday'),
      month: ownMonth,
      day: clampedDay,
      label: label.slice(0, 40),
    };
    setSpec((prev) => ({ ...prev, ownDays: [...prev.ownDays, entry] }));
    setOwnLabel('');
  };

  const handleRemoveOwnDay = (id: string) => {
    setSpec((prev) => ({ ...prev, ownDays: prev.ownDays.filter((item) => item.id !== id) }));
  };

  const handleSubmit = async () => {
    if (busy) return;
    const run = beginRun();
    try {
      const slotInputs: (CalendarPhotoSlotInput | null)[] = computedSlots.map((photo) =>
        photo
          ? {
              name: photo.name,
              file: photo.file,
              tabId: photo.tabId,
              existingPageIndex: photo.existingPageIndex,
              focus: photo.focus,
            }
          : null,
      );

      if (mode === 'edit' && existingRecord) {
        await applyCalendarDesignToAllPages({
          record: existingRecord,
          nextSpec: spec,
          slotOverrides: slotInputs,
          actions,
          onProgress,
          signal: run.signal,
        });
        actions?.showToast('Updated calendar design across all pages.', 'info');
      } else {
        await createCalendarProject({
          spec,
          slots: slotInputs,
          openPageIndex: safePageIndex,
          actions,
          onProgress,
          signal: run.signal,
        });
        actions?.showToast(
          spec.design === 'poster' ? 'Created year poster project.' : 'Created 13-page calendar project.',
          'info',
        );
      }
      if (!run.signal.aborted) onDone();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      const message = error instanceof Error ? error.message : 'Could not build the calendar.';
      actions?.showToast(message, 'error');
    } finally {
      onProgress(null);
      run.end();
    }
  };

  const canTurn = spec.paper !== 'square';
  const monthOptions = useMemo(
    () => Array.from({ length: 12 }, (_, idx) => ({ value: (idx + 1).toString(), label: formatMonthName(idx + 1, spec.locale, 'long') })),
    [spec.locale],
  );
  const holidayOptions = useMemo(
    () => [
      { value: 'off', label: COPY.holidaysOff },
      ...CALENDAR_HOLIDAY_COUNTRIES.map((country) => ({ value: country.code, label: country.name })),
    ],
    [],
  );
  const localeOptions = useMemo(
    () => CALENDAR_LOCALE_OPTIONS.map((item) => ({ value: item.code || '__system__', label: item.label })),
    [],
  );

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_316px] gap-5"
      id={formId}
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
    >
      {/* Left column: Live preview + quiet page pager + 13-page photo strip */}
      <div className="flex min-w-0 flex-col gap-2">
        <CalendarPagePreview
          layout={layout}
          maxHeight={totalPages === 1 ? POSTER_PREVIEW_MAX_H : PREVIEW_MAX_H}
          maxWidth={PREVIEW_MAX_W}
          onChoosePhoto={() => fileInputRef.current?.click()}
          onDropFiles={(dropped) => addFiles(dropped, spec.design === 'poster' ? 0 : undefined)}
          onFocusChange={activePhoto ? handleFocusChange : undefined}
          onRemovePhoto={spec.design === 'poster' && activePhoto ? () => removeSlotPhoto(0) : undefined}
          photo={activePhoto}
        />
        {totalPages > 1 ? (
          <div className="flex items-center justify-between px-0.5">
            <button
              aria-label="Previous page"
              className="focus-ring grid h-6 w-6 place-items-center rounded text-secondary hover:bg-button-fill hover:text-primary"
              onClick={() => setActivePageIndex((i) => (i <= 0 ? totalPages - 1 : i - 1))}
              type="button"
            >
              <ChevronLeft aria-hidden="true" size={14} />
            </button>
            <span className="text-[11.5px] font-medium text-primary">
              {layout.title}
            </span>
            <button
              aria-label="Next page"
              className="focus-ring grid h-6 w-6 place-items-center rounded text-secondary hover:bg-button-fill hover:text-primary"
              onClick={() => setActivePageIndex((i) => (i + 1) % totalPages)}
              type="button"
            >
              <ChevronRight aria-hidden="true" size={14} />
            </button>
          </div>
        ) : null}

        {/* 13-slot filmstrip (Cover + 12 months) with drag-to-swap */}
        {totalPages > 1 ? (
          <div
            aria-label="Calendar pages"
            className="grid grid-cols-13 gap-1"
            data-calendar-page-strip="true"
            role="list"
            style={{ gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' }}
          >
            {pageLabels.map((entry) => {
              const slotPhoto = computedSlots[entry.pageIndex] ?? null;
              const isSelected = entry.pageIndex === safePageIndex;
              const isDropTarget = dragOverSlot === entry.pageIndex && dragFromSlot !== null && dragFromSlot !== entry.pageIndex;
              return (
                <div
                  className="group relative flex flex-col items-center gap-0.5"
                  draggable={slotPhoto !== null}
                  key={entry.pageIndex}
                  onDragEnd={() => {
                    setDragFromSlot(null);
                    setDragOverSlot(null);
                  }}
                  onDragLeave={() => setDragOverSlot((curr) => (curr === entry.pageIndex ? null : curr))}
                  onDragOver={(event: DragEvent) => {
                    event.preventDefault();
                    if (dragFromSlot !== null) setDragOverSlot(entry.pageIndex);
                  }}
                  onDragStart={() => setDragFromSlot(entry.pageIndex)}
                  onDrop={(event: DragEvent) => {
                    event.preventDefault();
                    if (dragFromSlot !== null) {
                      swapSlots(dragFromSlot, entry.pageIndex);
                      setDragFromSlot(null);
                      setDragOverSlot(null);
                    } else if (event.dataTransfer.files.length > 0) {
                      addFiles(Array.from(event.dataTransfer.files), entry.pageIndex);
                    }
                  }}
                  role="listitem"
                >
                  <button
                    aria-current={isSelected ? 'page' : undefined}
                    aria-label={`${entry.title}${slotPhoto ? ` — ${slotPhoto.name}` : ' — empty'}`}
                    className={
                      'focus-ring relative aspect-[3/4] w-full overflow-hidden rounded-[4px] bg-control-fill transition-colors duration-[var(--motion-fast)] '
                      + (isDropTarget
                        ? 'ring-2 ring-[var(--door)]'
                        : isSelected
                          ? 'ring-2 ring-[var(--accent)]'
                          : 'ring-1 ring-[var(--hairline)] hover:ring-[var(--border-control)]')
                    }
                    data-calendar-slot={entry.pageIndex}
                    onClick={() => setActivePageIndex(entry.pageIndex)}
                    title={slotPhoto ? `${entry.title}: ${slotPhoto.name}` : entry.title}
                    type="button"
                  >
                    {slotPhoto?.url ? (
                      <img
                        alt=""
                        className="block h-full w-full object-cover"
                        draggable={false}
                        src={slotPhoto.url}
                        style={{ objectPosition: `${(slotPhoto.focus.x * 100).toFixed(0)}% ${(slotPhoto.focus.y * 100).toFixed(0)}%` }}
                      />
                    ) : (
                      <span className="grid h-full w-full place-items-center text-muted">
                        <ImagePlus aria-hidden="true" size={11} />
                      </span>
                    )}
                  </button>
                  {slotPhoto ? (
                    <button
                      aria-label={`Remove photo from ${entry.title}`}
                      className="focus-ring absolute -right-1 -top-1 hidden h-4 w-4 place-items-center rounded-full bg-elevated text-primary shadow-floating group-hover:grid focus-visible:grid"
                      onClick={(event) => {
                        event.stopPropagation();
                        removeSlotPhoto(entry.pageIndex);
                      }}
                      type="button"
                    >
                      <X aria-hidden="true" size={9} />
                    </button>
                  ) : null}
                  <span className={'max-w-full truncate text-[10px] leading-3 ' + (isSelected ? 'font-medium text-primary' : 'text-muted')}>
                    {entry.label}
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}

        {/* Photo picker & EXIF date order controls */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              className={`btn focus-ring mo-press inline-flex h-7 shrink-0 items-center rounded border px-2.5 text-[12px] font-medium transition-colors duration-[var(--motion-fast)] ${BUTTON_FILL.secondary}`}
              data-calendar-choose-photos="true"
              onClick={() => fileInputRef.current?.click()}
              type="button"
            >
              {spec.design === 'poster'
                ? (activePhoto ? COPY.replacePhoto : COPY.choosePhoto)
                : mode === 'edit' && activePhoto
                  ? COPY.replacePhoto
                  : pool.length > 0
                    ? COPY.addPhotos
                    : COPY.choosePhotos}
            </button>
            <input
              accept={PHOTO_ACCEPT}
              aria-label={spec.design === 'poster' ? COPY.choosePhoto : COPY.choosePhotos}
              className="hidden"
              data-calendar-photo-input="true"
              multiple={spec.design !== 'poster'}
              onChange={(event) => {
                addFiles(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
              ref={fileInputRef}
              tabIndex={-1}
              type="file"
            />
            <span className="truncate text-[11px] text-secondary">
              {spec.design === 'poster'
                ? (activePhoto ? COPY.posterPanHint : COPY.posterDropHint)
                : pool.length === 0
                  ? COPY.dropHint
                  : datedCount > 0 && orderMode === 'date-taken'
                    ? `${countNoun(datedCount, 'photo')} placed by date taken`
                    : COPY.panHint}
            </span>
          </div>
          {mode === 'create' && totalPages > 1 && pool.length > 1 ? (
            <div className="shrink-0 whitespace-nowrap">
              <ToggleGroup
                items={[
                  { label: COPY.orderByDate, value: 'date-taken' },
                  { label: COPY.orderChosen, value: 'chosen' },
                ]}
                label="Photo order"
                onValueChange={(value) => setOrderMode(value as 'date-taken' | 'chosen')}
                value={orderMode === 'manual' ? '' : orderMode}
              />
            </div>
          ) : null}
        </div>
        {mode === 'edit' && customEditedPageCount > 0 ? (
          <p
            className="flex items-center gap-2 rounded bg-control-fill px-2.5 py-1.5 text-[11px] leading-4 text-secondary"
            data-calendar-custom-edit-notice="true"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--door)]" />
            <span>
              {countNoun(customEditedPageCount, 'page')} {customEditedPageCount === 1 ? 'has' : 'have'} edited text or extra layers. Applying rebuilds layout; prior versions stay saved so you can undo.
            </span>
          </p>
        ) : null}
      </div>

      {/* Right column: Clean 3-tab inspector */}
      <div className="flex min-w-0 flex-col gap-3.5">
        <ToggleGroup
          items={[
            { label: COPY.tabs.design, value: 'design' },
            { label: COPY.tabs.style, value: 'style' },
            { label: COPY.tabs.dates, value: 'dates' },
          ]}
          label="Calendar settings"
          onValueChange={(value) => setTab(value as InspectorTab)}
          value={tab}
        />

        {tab === 'design' ? (
          <div className="space-y-4">
            {/* Four quiet, distinct designs */}
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.design}</div>
              <div aria-label={COPY.design} className="grid grid-cols-2 gap-2" role="group">
                {CALENDAR_DESIGNS.map((option) => {
                  const chosen = option.id === spec.design;
                  return (
                    <button
                      aria-pressed={chosen}
                      className={'flex min-w-0 items-center gap-2.5 rounded-floating px-2.5 py-2 text-left ' + choiceCard(chosen)}
                      data-calendar-design={option.id}
                      data-dialog-choice=""
                      key={option.id}
                      onClick={() => {
                        setSpec((prev) => ({ ...prev, design: option.id }));
                        if (option.id === 'poster') setActivePageIndex(0);
                      }}
                      type="button"
                    >
                      <DesignGlyph chosen={chosen} id={option.id} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-medium leading-4 text-primary">{option.name}</span>
                        <span className="mt-0.5 block line-clamp-2 text-[10.5px] leading-3.5 text-secondary">{option.description}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Paper size & standing/lying */}
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.paper}</div>
              <div className="grid grid-cols-4 gap-1.5" role="group">
                {CALENDAR_PAPERS.map((paper) => {
                  const chosen = paper.id === spec.paper;
                  return (
                    <button
                      aria-pressed={chosen}
                      className={'flex h-9 items-center justify-center rounded-floating text-[12px] font-medium ' + choiceCard(chosen)}
                      data-calendar-paper={paper.id}
                      data-dialog-choice=""
                      key={paper.id}
                      onClick={() => setSpec((prev) => ({ ...prev, paper: paper.id as CalendarPaperId }))}
                      type="button"
                    >
                      {paper.label}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2 pt-1.5">
                <span className="text-[12px] text-secondary">{COPY.orientation}</span>
                <ToggleGroup
                  items={[
                    { icon: <RectangleVertical aria-hidden="true" size={14} />, label: COPY.standing, value: 'portrait', disabled: !canTurn },
                    { icon: <RectangleHorizontal aria-hidden="true" size={14} />, label: COPY.lying, value: 'landscape', disabled: !canTurn },
                  ]}
                  label={COPY.orientation}
                  onValueChange={(value) => setSpec((prev) => ({ ...prev, orientation: value as CalendarOrientation }))}
                  value={canTurn ? spec.orientation : ''}
                />
              </div>
            </div>

            {/* Year & Start Month */}
            <div className="space-y-2.5 pt-0.5">
              <div className="grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2">
                <span className="text-[12px] text-secondary">{COPY.year}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    aria-label="Previous year"
                    className="focus-ring grid h-7 w-7 place-items-center rounded bg-control-fill text-primary hover:bg-control-fill-hover"
                    onClick={() => setSpec((prev) => ({ ...prev, year: Math.max(1900, prev.year - 1) }))}
                    type="button"
                  >
                    <ChevronLeft aria-hidden="true" size={14} />
                  </button>
                  <input
                    aria-label={COPY.year}
                    className="numeric focus-ring h-7 w-20 rounded bg-control-fill px-2 text-center text-[13px] font-medium text-primary"
                    data-calendar-year-input="true"
                    max={2199}
                    min={1900}
                    onChange={(event) => {
                      const val = Number.parseInt(event.target.value, 10);
                      if (Number.isFinite(val) && val >= 1900 && val <= 2199) {
                        setSpec((prev) => ({ ...prev, year: val }));
                      }
                    }}
                    type="number"
                    value={spec.year}
                  />
                  <button
                    aria-label="Next year"
                    className="focus-ring grid h-7 w-7 place-items-center rounded bg-control-fill text-primary hover:bg-control-fill-hover"
                    onClick={() => setSpec((prev) => ({ ...prev, year: Math.min(2199, prev.year + 1) }))}
                    type="button"
                  >
                    <ChevronRight aria-hidden="true" size={14} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2">
                <span className="text-[12px] text-secondary">{COPY.startMonth}</span>
                <Select
                  label={COPY.startMonth}
                  onChange={(value) => setSpec((prev) => ({ ...prev, startMonth: Number(value) }))}
                  options={monthOptions}
                  value={spec.startMonth.toString()}
                />
              </div>
            </div>
          </div>
        ) : null}

        {tab === 'style' ? (
          <div className="space-y-4">
            {/* Paper & Ink palettes */}
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.palette}</div>
              <div className="grid grid-cols-2 gap-2" role="group">
                {CALENDAR_PALETTES.map((preset) => {
                  const chosen = spec.paletteId === preset.id;
                  return (
                    <button
                      aria-pressed={chosen}
                      className={'flex items-center gap-2 rounded-floating px-2.5 py-2 text-left ' + choiceCard(chosen)}
                      data-calendar-palette={preset.id}
                      data-dialog-choice=""
                      key={preset.id}
                      onClick={() =>
                        setSpec((prev) => ({
                          ...prev,
                          paletteId: preset.id,
                          colors: { ...calendarPaletteColors(preset.id) },
                        }))
                      }
                      type="button"
                    >
                      <span
                        aria-hidden="true"
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-[4px] border border-[var(--control-edge)] text-[10px] font-medium"
                        style={{ backgroundColor: preset.colors.paper, color: preset.colors.ink }}
                      >
                        Aa
                      </span>
                      <span className="truncate text-[12px] text-primary">{preset.label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1.5">
                <div className="flex items-center gap-1.5">
                  <ColorSwatch
                    hideLabel
                    label={COPY.paperColor}
                    onChange={(paper) =>
                      setSpec((prev) => ({
                        ...prev,
                        paletteId: 'custom',
                        colors: deriveCalendarColors(paper, prev.colors.ink, prev.colors.accent),
                      }))
                    }
                    value={spec.colors.paper}
                  />
                  <span className="text-[11px] text-secondary">{COPY.paperColor}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <ColorSwatch
                    hideLabel
                    label={COPY.inkColor}
                    onChange={(ink) =>
                      setSpec((prev) => ({
                        ...prev,
                        paletteId: 'custom',
                        colors: deriveCalendarColors(prev.colors.paper, ink, prev.colors.accent),
                      }))
                    }
                    value={spec.colors.ink}
                  />
                  <span className="text-[11px] text-secondary">{COPY.inkColor}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <ColorSwatch
                    hideLabel
                    label={COPY.accentColor}
                    onChange={(accent) =>
                      setSpec((prev) => ({
                        ...prev,
                        paletteId: 'custom',
                        colors: deriveCalendarColors(prev.colors.paper, prev.colors.ink, accent),
                      }))
                    }
                    value={spec.colors.accent}
                  />
                  <span className="text-[11px] text-secondary">{COPY.accentColor}</span>
                </div>
              </div>
            </div>

            {/* Typography */}
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.typography}</div>
              <div className="grid grid-cols-2 gap-2" role="group">
                {CALENDAR_TYPOGRAPHY.map((voice) => {
                  const chosen = spec.typography === voice.id;
                  return (
                    <button
                      aria-pressed={chosen}
                      className={'flex flex-col items-center gap-0.5 rounded-floating px-2.5 py-2 ' + choiceCard(chosen)}
                      data-calendar-type={voice.id}
                      data-dialog-choice=""
                      key={voice.id}
                      onClick={() => setSpec((prev) => ({ ...prev, typography: voice.id as CalendarTypographyId }))}
                      type="button"
                    >
                      <span className="text-[16px] leading-5 text-primary" style={{ fontFamily: voice.displayFont }}>
                        2027
                      </span>
                      <span className="max-w-full truncate text-[11px] text-secondary">{voice.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional cover title — jumps preview to Cover so the person sees edits live */}
            <div className="pt-0.5">
              <TextField
                id={`${formId}-cover-title`}
                label={COPY.coverTitle}
                onChange={(event) => {
                  setActivePageIndex(0);
                  setSpec((prev) => ({ ...prev, coverTitle: event.target.value }));
                }}
                onFocus={() => setActivePageIndex(0)}
                placeholder={COPY.coverTitlePlaceholder}
                value={spec.coverTitle ?? ''}
              />
            </div>
          </div>
        ) : null}

        {tab === 'dates' ? (
          <div className="space-y-3.5">
            <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-y-2.5 gap-x-2">
              <span className="text-[12px] text-secondary">{COPY.weekStarts}</span>
              <ToggleGroup
                items={[
                  { label: COPY.sunday, value: 'sunday' },
                  { label: COPY.monday, value: 'monday' },
                ]}
                label={COPY.weekStarts}
                onValueChange={(value) => setSpec((prev) => ({ ...prev, weekStart: value as 'sunday' | 'monday' }))}
                value={spec.weekStart}
              />

              <span className="text-[12px] text-secondary">{COPY.language}</span>
              <Select
                label={COPY.language}
                onChange={(value) => setSpec((prev) => ({ ...prev, locale: value === '__system__' ? '' : value }))}
                options={localeOptions}
                value={spec.locale || '__system__'}
              />

              <span className="text-[12px] text-secondary">{COPY.weekNumbers}</span>
              <div className="flex justify-end">
                <Switch
                  checked={spec.showWeekNumbers}
                  label={<span className="sr-only">{COPY.weekNumbers}</span>}
                  onChange={(event) => setSpec((prev) => ({ ...prev, showWeekNumbers: event.target.checked }))}
                />
              </div>

              <span className="text-[12px] text-secondary">{COPY.holidays}</span>
              <Select
                label={COPY.holidays}
                onChange={(value) =>
                  setSpec((prev) => ({
                    ...prev,
                    holidayCountry: value === 'off' ? null : (value as CalendarHolidayCountry),
                  }))
                }
                options={holidayOptions}
                value={spec.holidayCountry ?? 'off'}
              />
            </div>

            {/* Own days ("Anna 7") */}
            <div className="space-y-2 border-t border-[var(--hairline)] pt-3">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.ownDays}</div>
              <div className="grid grid-cols-[92px_50px_minmax(0,1fr)_auto] items-center gap-1.5">
                <Select
                  label="Own day month"
                  onChange={(value) => setOwnMonth(Number(value))}
                  options={monthOptions}
                  value={ownMonth.toString()}
                />
                <input
                  aria-label="Own day number"
                  className="numeric focus-ring h-7 rounded bg-control-fill px-1.5 text-center text-[12px] text-primary"
                  max={31}
                  min={1}
                  onChange={(event) => setOwnDay(Math.max(1, Math.min(31, Number.parseInt(event.target.value, 10) || 1)))}
                  type="number"
                  value={ownDay}
                />
                <input
                  aria-label="Own day name"
                  className="focus-ring h-7 min-w-0 rounded bg-control-fill px-2 text-[12px] text-primary placeholder:text-muted"
                  data-calendar-ownday-input="true"
                  maxLength={40}
                  onChange={(event) => setOwnLabel(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleAddOwnDay();
                    }
                  }}
                  placeholder={COPY.ownDayPlaceholder}
                  type="text"
                  value={ownLabel}
                />
                <button
                  aria-label={COPY.addOwnDay}
                  className="focus-ring grid h-7 w-7 place-items-center rounded bg-button-fill text-primary hover:bg-button-fill-hover disabled:opacity-dim"
                  data-calendar-ownday-add="true"
                  disabled={!ownLabel.trim()}
                  onClick={handleAddOwnDay}
                  type="button"
                >
                  <Plus aria-hidden="true" size={14} />
                </button>
              </div>

              {spec.ownDays.length > 0 ? (
                <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
                  {spec.ownDays.map((entry) => (
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full bg-control-fill py-0.5 pl-2 pr-1 text-[11px] text-primary"
                      key={entry.id}
                    >
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: spec.colors.accent }}
                      />
                      <span>
                        {formatMonthName(entry.month, spec.locale, 'short')} {entry.day} · {entry.label}
                      </span>
                      <button
                        aria-label={`${COPY.removeOwnDay}: ${entry.label}`}
                        className="focus-ring grid h-4 w-4 place-items-center rounded-full text-muted hover:bg-control-fill-hover hover:text-primary"
                        onClick={() => handleRemoveOwnDay(entry.id)}
                        type="button"
                      >
                        <X aria-hidden="true" size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] leading-4 text-muted">
                  Birthdays or dates to mark with a small dot and name.
                </p>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </form>
  );
}

export interface CalendarDialogProps {
  readonly open: boolean;
  readonly mode: 'create' | 'edit';
  readonly editCalendarId: string | null;
  readonly onOpenChange: (open: boolean) => void;
}

export function CalendarDialog({ open, mode, editCalendarId, onOpenChange }: CalendarDialogProps) {
  const formId = useId();
  const visit = useDialogVisit(open);
  const [subtitle, setSubtitle] = useState('');
  const [primaryLabel, setPrimaryLabel] = useState<string>(mode === 'edit' ? COPY.applyAll : COPY.create13);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<CalendarBuildProgress | null>(null);
  const runRef = useRef<AbortController | null>(null);

  useEffect(() => () => { runRef.current?.abort(); }, []);

  const handleOpenChange = (next: boolean) => {
    if (!next && runRef.current) {
      runRef.current.abort();
      runRef.current = null;
      setBusy(false);
      setProgress(null);
    }
    onOpenChange(next);
  };

  const beginRun = useCallback(() => {
    const controller = new AbortController();
    runRef.current = controller;
    setBusy(true);
    return {
      signal: controller.signal,
      end: () => {
        if (runRef.current === controller) runRef.current = null;
        setBusy(false);
      },
    };
  }, []);

  return (
    <Dialog
      footer={(
        <div className="flex w-full items-center justify-between gap-3">
          <div aria-live="polite" className="min-w-0 flex-1 text-[11px] text-secondary">
            {progress ? (
              <div className="flex items-center gap-2.5">
                <div className="h-1.5 w-32 overflow-hidden rounded-full bg-[var(--control-track)]">
                  <div
                    className="h-full rounded-full bg-[var(--door)] transition-[width] duration-[var(--motion-fast)]"
                    style={{ width: `${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%` }}
                  />
                </div>
                <span className="truncate">
                  {progress.label} ({progress.completed}/{progress.total})
                </span>
              </div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={() => handleOpenChange(false)}
              type="button"
            >
              {COPY.cancel}
            </button>
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              data-calendar-submit="true"
              form={formId}
              type="submit"
              {...busyRefusal(busy)}
            >
              <SteadyLabel busy={busy} rest={primaryLabel} working={COPY.building} />
            </button>
          </div>
        </div>
      )}
      icon={Calendar}
      onOpenChange={handleOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      title={mode === 'edit' ? COPY.editTitle : COPY.createTitle}
      tone="tool"
    >
      <CalendarBody
        beginRun={beginRun}
        busy={busy}
        editCalendarId={editCalendarId}
        formId={formId}
        key={`${mode}-${editCalendarId ?? 'new'}-${String(visit)}`}
        mode={mode}
        onDone={() => onOpenChange(false)}
        onPrimaryLabel={setPrimaryLabel}
        onProgress={setProgress}
        onSubtitle={setSubtitle}
        progress={progress}
      />
    </Dialog>
  );
}
