/** New Calendar / Calendar Design dialog: live page preview, draggable 13-page strip, and Design/Style/Dates controls. */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react';
import { Calendar, ChevronLeft, ChevronRight, ImagePlus, Plus, RectangleHorizontal, RectangleVertical, X } from 'lucide-react';

import { CALENDAR_HOLIDAY_COUNTRIES, CALENDAR_LOCALE_OPTIONS, calendarMonthsForRange, daysInMonth, formatMonthName, type CalendarHolidayCountry } from '@/lib/document/calendar/calendarDates';
import { assignPhotosToCalendarSlots, CENTER_FOCUS, prepareCalendarPhotoPreview } from '@/lib/document/calendar/calendarDocument';
import {
  CALENDAR_DESIGNS, CALENDAR_PALETTES, CALENDAR_PAPERS, CALENDAR_TYPOGRAPHY, calendarPageCount, calendarPageLabels,
  calendarPaletteColors, computeCalendarPageLayout, createDefaultCalendarSpec, deriveCalendarColors, formatPaperSizeCaption,
  type CalendarDesignId, type CalendarOrientation, type CalendarPaperId, type CalendarSpec, type CalendarTypographyId,
} from '@/lib/document/calendar/calendarLayout';
import { readCaptureMetadata } from '@/lib/library/captureMetadata';
import { findCalendarPageIdentity } from '@/lib/shell/calendarState';
import { countNoun } from '@/lib/shell/copyFormat';
import { createId } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readOpenPhotoTabs } from '@/ui/dialogs/multiPhotoDocument';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { LEAVE_QUESTION_COPY, useLeaveQuestion } from '@/ui/dialogs/useLeaveQuestion';
import { ColorSwatch, Dialog, Select, Switch, TextField, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_FILL } from '@/ui/primitives/buttonStyles';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { CalendarPagePreview } from './CalendarPagePreview';
import { applyCalendarDesignToAllPages, createCalendarProject, loadCalendarProjectPreviewSlots, loadCalendarRecord, type CalendarBuildProgress, type CalendarPhotoSlotInput } from './calendarProject';

interface PoolPhoto { readonly key: string; readonly name: string; readonly url: string | null; readonly file?: File; readonly tabId?: string; readonly existingPageIndex?: number; readonly capturedAt?: number; readonly size?: Size; readonly focus: Point; readonly manualFocus?: boolean }
const PREVIEW_W = 492, PREVIEW_H = 368, POSTER_H = PREVIEW_H + 108;

function readOpenTabPhotos(): PoolPhoto[] {
  return readOpenPhotoTabs(13).map(({ name, size, tabId, url }) => ({
    key: `tab-${tabId}`, name, url, tabId, size, focus: CENTER_FOCUS,
  }));
}

function DesignGlyph({ id, chosen }: { readonly id: CalendarDesignId; readonly chosen: boolean }) {
  const s = chosen ? 'var(--text-primary)' : 'var(--text-secondary)', m = chosen ? 'var(--text-secondary)' : 'var(--text-muted)', f = chosen ? 'var(--accent-surface-strong)' : 'var(--field-fill)';
  return (
    <svg aria-hidden="true" className="h-11 w-9 shrink-0" viewBox="0 0 36 44">
      <rect fill="none" height="42" rx="2.5" stroke={s} strokeWidth="1.2" width="34" x="1" y="1" />
      {id === 'strip' && <><rect fill={f} height="27" rx="1" width="28" x="4" y="4" /><line stroke={m} strokeWidth="0.9" x1="4" x2="32" y1="34" y2="34" /><line stroke={s} strokeDasharray="1.5 1.8" strokeWidth="1.4" x1="4" x2="32" y1="37" y2="37" /><line stroke={s} strokeDasharray="1.5 1.8" strokeWidth="1.4" x1="4" x2="32" y1="40.5" y2="40.5" /><circle cx="14" cy="40.5" fill="var(--door)" r="1.1" /></>}
      {id === 'grid' && <><rect fill={f} height="17" rx="1" width="28" x="4" y="4" />{[25, 29.5, 34, 38.5].map((y) => <line key={y} stroke={m} strokeWidth="0.7" x1="4" x2="32" y1={y} y2={y} />)}<circle cx="10" cy="31.5" fill="var(--door)" r="1.1" /></>}
      {id === 'poster' && <><rect fill={f} height="16" rx="1" width="14" x="11" y="14" />{[4, 11.5, 19, 26.5].map((x) => <g key={x}><rect fill={m} height="5" opacity="0.55" rx="0.6" width="5.5" x={x} y="6" /><rect fill={m} height="5" opacity="0.55" rx="0.6" width="5.5" x={x} y="33" /></g>)}{[14, 22.5].map((y) => <g key={y}><rect fill={m} height="7" opacity="0.55" rx="0.6" width="5.5" x="4" y={y} /><rect fill={m} height="7" opacity="0.55" rx="0.6" width="5.5" x="26.5" y={y} /></g>)}</>}
      {id === 'desk' && <><line stroke={m} strokeWidth="0.7" x1="10" x2="26" y1="12" y2="12" /><line stroke="var(--door)" strokeDasharray="2.2 1.8" strokeWidth="1" x1="3" x2="33" y1="22" y2="22" /><rect fill={f} height="14" rx="1" width="13" x="4" y="25.5" />{[29, 33, 37].map((y) => <line key={y} stroke={m} strokeWidth="0.7" x1="19.5" x2="32" y1={y} y2={y} />)}</>}
    </svg>
  );
}

function CalendarBody({ mode, editCalendarId, formId, choosePhotosRef, initialOpenPhotos, onDone, onLeaveBody, onSubtitle, onPrimaryLabel, busy, onProgress, beginRun }: {
  readonly mode: 'create' | 'edit'; readonly editCalendarId: string | null; readonly formId: string;
  readonly choosePhotosRef: RefObject<HTMLButtonElement>; readonly initialOpenPhotos: readonly PoolPhoto[];
  readonly onDone: () => void; readonly onLeaveBody: (body: string | null) => void; readonly onSubtitle: (t: string) => void; readonly onPrimaryLabel: (l: string) => void;
  readonly busy: boolean; readonly onProgress: (p: CalendarBuildProgress | null) => void;
  readonly beginRun: () => { readonly signal: AbortSignal; readonly isCurrent: () => boolean; readonly end: () => void };
}) {
  const actions = useCanvasActions();
  const existing = useMemo(() => (mode === 'edit' && editCalendarId ? loadCalendarRecord(editCalendarId) : null), [editCalendarId, mode]);
  const [spec, setSpec] = useState<CalendarSpec>(() => existing?.spec ?? createDefaultCalendarSpec());
  const [tab, setTab] = useState<'design' | 'style' | 'dates'>('design');
  const [pageIdx, setPageIdx] = useState(() => {
    if (existing?.spec.design === 'poster') return 0;
    const live = existing ? findCalendarPageIdentity(useEditorStore.getState().document) : null;
    return live && existing && live.calendarId === existing.calendarId ? live.pageIndex : 1;
  });
  const [orderMode, setOrderMode] = useState<'date-taken' | 'chosen' | 'manual'>(mode === 'edit' ? 'manual' : 'date-taken');
  const [pool, setPool] = useState<PoolPhoto[]>(() => (mode === 'create' ? [...initialOpenPhotos] : []));
  const [manualSlots, setManualSlots] = useState<readonly (string | null)[]>(() => new Array<string | null>(13).fill(null));
  const [initialEditSlots, setInitialEditSlots] = useState<readonly (string | null)[] | null>(null);
  const [reframedKeys, setReframedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [ownMonth, setOwnMonth] = useState(spec.startMonth);
  const [ownDay, setOwnDay] = useState(7);
  const [ownLabel, setOwnLabel] = useState('');
  const [yearDraft, setYearDraft] = useState(() => spec.year.toString());
  useEffect(() => { setYearDraft(spec.year.toString()); }, [spec.year]);
  const ownMonthMaxDay = useMemo(() => {
    const yearForMonth = calendarMonthsForRange(spec.year, spec.startMonth).find((m) => m.month === ownMonth)?.year ?? spec.year;
    return daysInMonth(yearForMonth, ownMonth);
  }, [ownMonth, spec.startMonth, spec.year]);
  const safeOwnDay = Math.max(1, Math.min(ownMonthMaxDay, ownDay));
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const ctrl = new AbortController(); abortRef.current = ctrl;
    const urls = urlsRef.current;
    return () => { ctrl.abort(); urls.forEach((u) => URL.revokeObjectURL(u)); urls.clear(); };
  }, []);

  useEffect(() => {
    if (mode !== 'edit' || !existing) return;
    const ctrl = new AbortController();
    const live = findCalendarPageIdentity(useEditorStore.getState().document);
    void loadCalendarProjectPreviewSlots(existing, {
      priorityPageIndex: live?.calendarId === existing.calendarId ? live.pageIndex : (existing.spec.design === 'poster' ? 0 : 1),
      signal: ctrl.signal,
      onThumbnail: (idx, url) => { if (!ctrl.signal.aborted) setPool((p) => p.map((x) => (x.key === `ex-${idx}` ? { ...x, url } : x))); },
    }).then((slots) => {
      if (ctrl.signal.aborted) return;
      setPool((prev) => {
        const urls = new Map(prev.map((x) => [x.key, x.url]));
        return slots.map((s) => ({ key: `ex-${s.pageIndex}`, name: s.name, url: urls.get(`ex-${s.pageIndex}`) ?? s.url, existingPageIndex: s.pageIndex, focus: s.focus, manualFocus: true }));
      });
      const next = new Array<string | null>(13).fill(null);
      slots.forEach((s) => { if (s.pageIndex >= 0 && s.pageIndex < 13) next[s.pageIndex] = `ex-${s.pageIndex}`; });
      setManualSlots(next);
      setInitialEditSlots(next);
    });
    return () => { ctrl.abort(); };
  }, [existing, mode]);

  const byKey = useMemo(() => new Map(pool.map((p) => [p.key, p])), [pool]);
  const slots = useMemo(() => (orderMode === 'manual' ? manualSlots.map((k) => (k ? byKey.get(k) ?? null : null)) : assignPhotosToCalendarSlots(pool, spec.year, spec.startMonth, orderMode)), [byKey, manualSlots, orderMode, pool, spec.startMonth, spec.year]);
  const labels = useMemo(() => calendarPageLabels(spec), [spec]);
  const totalPages = calendarPageCount(spec.design);
  const safeIdx = Math.max(0, Math.min(totalPages - 1, pageIdx));
  const layout = useMemo(() => computeCalendarPageLayout(spec, safeIdx), [safeIdx, spec]);
  const activePhoto = spec.design === 'poster' ? (orderMode === 'manual' ? slots[0] ?? null : slots[0] ?? slots.find((p): p is PoolPhoto => p !== null) ?? null) : (slots[safeIdx] ?? null);
  const datedCount = useMemo(() => pool.filter((p) => typeof p.capturedAt === 'number').length, [pool]);
  const placedSlots = useMemo(() => (spec.design === 'poster' ? [activePhoto] : slots.slice(0, totalPages)), [activePhoto, slots, spec.design, totalPages]);
  const uniquePlaced = useMemo(() => {
    const seen = new Set<string>();
    const out: PoolPhoto[] = [];
    for (const p of placedSlots) {
      if (p && !seen.has(p.key)) { seen.add(p.key); out.push(p); }
    }
    return out;
  }, [placedSlots]);
  const diskPhotos = useMemo(() => uniquePlaced.filter((p) => Boolean(p.file)).length, [uniquePlaced]);
  const initialSlotKeys = useMemo(() => {
    if (mode === 'edit') {
      if (!initialEditSlots) return null;
      return spec.design === 'poster' ? [initialEditSlots[0] ?? null] : initialEditSlots.slice(0, totalPages);
    }
    if (spec.design === 'poster') return [initialOpenPhotos[0]?.key ?? null];
    return assignPhotosToCalendarSlots(initialOpenPhotos, spec.year, spec.startMonth, 'date-taken')
      .slice(0, totalPages)
      .map((p) => p?.key ?? null);
  }, [initialEditSlots, initialOpenPhotos, mode, spec.design, spec.startMonth, spec.year, totalPages]);
  const slotsChanged = useMemo(
    () => Boolean(initialSlotKeys && placedSlots.some((p, i) => (p?.key ?? null) !== (initialSlotKeys[i] ?? null))),
    [initialSlotKeys, placedSlots],
  );
  const focusChanged = useMemo(() => uniquePlaced.some((p) => reframedKeys.has(p.key)), [reframedKeys, uniquePlaced]);
  const specChanged = useMemo(() => Boolean(mode === 'edit' && existing && JSON.stringify(spec) !== JSON.stringify(existing.spec)), [existing, mode, spec]);

  useEffect(() => {
    const hasWork = diskPhotos > 0 || slotsChanged || focusChanged || (mode === 'create' ? spec.ownDays.length > 0 : specChanged);
    if (!hasWork) { onLeaveBody(null); return; }
    const parts: string[] = [];
    if (diskPhotos > 0) parts.push(countNoun(diskPhotos, 'photo'));
    const ownDayCount = mode === 'edit' && existing ? Math.max(0, spec.ownDays.length - existing.spec.ownDays.length) : spec.ownDays.length;
    if (ownDayCount > 0) parts.push(countNoun(ownDayCount, 'own day'));
    onLeaveBody(LEAVE_QUESTION_COPY.body(parts, 'calendar changes'));
  }, [diskPhotos, existing, focusChanged, mode, onLeaveBody, slotsChanged, spec.ownDays.length, specChanged]);

  useEffect(() => {
    const pText = spec.design === 'poster' ? (activePhoto ? ' · 1 photo' : '') : pool.length > 0 ? ` · ${countNoun(pool.length, 'photo')}` : '';
    onSubtitle(`${formatPaperSizeCaption(spec.paper, spec.orientation)} · ${countNoun(totalPages, 'page')}${pText}`);
    onPrimaryLabel(mode === 'edit' ? 'Apply to all pages' : spec.design === 'poster' ? 'Create poster' : 'Create calendar');
  }, [activePhoto, mode, onPrimaryLabel, onSubtitle, pool.length, spec.design, spec.orientation, spec.paper, totalPages]);

  const addFiles = useCallback((files: readonly File[], targetSlot?: number) => {
    const valid = files.filter((f) => f.type.startsWith('image/') || /\.(?:avif|heic|heif|hif|tiff?|jpe?g|png|webp)$/iu.test(f.name));
    if (!valid.length) return;
    const added: PoolPhoto[] = valid.map((file) => ({ key: createId('cal-p'), name: file.name, url: null, file, focus: CENTER_FOCUS }));
    setPool((prev) => [...prev, ...added]);
    const signal = abortRef.current?.signal;
    void (async () => {
      for (const item of added) {
        if (signal?.aborted) break;
        const [prep, meta] = await Promise.all([prepareCalendarPhotoPreview(item.file!, signal), readCaptureMetadata(item.file!).catch(() => null)]);
        if (signal?.aborted) { if (prep.url) URL.revokeObjectURL(prep.url); break; }
        if (prep.url) urlsRef.current.add(prep.url);
        setPool((prev) => prev.map((x) => (x.key === item.key ? { ...x, url: prep.url, ...(prep.size ? { size: prep.size } : {}), ...(meta?.capturedAt ? { capturedAt: meta.capturedAt } : {}), focus: x.manualFocus ? x.focus : prep.focus } : x)));
      }
    })();
    if (spec.design === 'poster') { const k = slots.map((s) => s?.key ?? null); k[0] = added[0]!.key; setManualSlots(k); setOrderMode('manual'); return; }
    if (targetSlot !== undefined || orderMode === 'manual') {
      const k = orderMode === 'manual' ? [...manualSlots] : slots.map((s) => s?.key ?? null);
      const anchor = Math.max(0, Math.min(12, targetSlot ?? safeIdx));
      if (added.length === 1 || targetSlot !== undefined) { added.forEach((a, i) => { if (anchor + i < 13) k[anchor + i] = a.key; }); }
      else {
        let c = 0;
        if (k[anchor] === null && c < added.length) k[anchor] = added[c++]!.key;
        for (let i = 0; i < 13 && c < added.length; i += 1) if (k[i] === null) k[i] = added[c++]!.key;
        for (let o = 0; o < 13 && c < added.length; o += 1) k[(anchor + o) % 13] = added[c++]!.key;
      }
      setManualSlots(k); setOrderMode('manual');
    }
  }, [manualSlots, orderMode, safeIdx, slots, spec.design]);

  const swap = (from: number, to: number) => {
    if (from === to) return;
    const next = slots.map((s) => s?.key ?? null);
    [next[from], next[to]] = [next[to]!, next[from]!];
    setManualSlots(next); setOrderMode('manual');
  };
  const removeSlot = (idx: number) => { const next = slots.map((s) => s?.key ?? null); next[idx] = null; setManualSlots(next); setOrderMode('manual'); };
  const addOwnDay = () => {
    const label = ownLabel.trim();
    if (!label) return;
    setSpec((p) => ({ ...p, ownDays: [...p.ownDays, { id: createId('own'), month: ownMonth, day: Math.max(1, Math.min(ownMonthMaxDay, Math.floor(safeOwnDay) || 1)), label: label.slice(0, 40) }] }));
    setOwnLabel('');
  };

  const submit = async () => {
    if (busy) return;
    const run = beginRun();
    try {
      const inputs: (CalendarPhotoSlotInput | null)[] = slots.map((p) => (p ? { name: p.name, file: p.file, tabId: p.tabId, existingPageIndex: p.existingPageIndex, focus: p.focus } : null));
      if (mode === 'edit' && existing) {
        await applyCalendarDesignToAllPages({ record: existing, nextSpec: spec, slotOverrides: inputs, actions, onProgress: (p) => { if (run.isCurrent()) onProgress(p); }, signal: run.signal });
        if (!run.signal.aborted) actions?.showToast('Updated calendar design across all pages.', 'info');
      } else {
        await createCalendarProject({ spec, slots: inputs, openPageIndex: safeIdx, actions, onProgress: (p) => { if (run.isCurrent()) onProgress(p); }, signal: run.signal });
        if (!run.signal.aborted) actions?.showToast(spec.design === 'poster' ? 'Created year poster project.' : 'Created 13-page calendar project.', 'info');
      }
      if (!run.signal.aborted) onDone();
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) actions?.showToast(e instanceof Error ? e.message : 'Could not build the calendar.', 'error');
    } finally { if (run.isCurrent()) onProgress(null); run.end(); }
  };

  const canTurn = spec.paper !== 'square';
  const monthOpts = useMemo(() => Array.from({ length: 12 }, (_, i) => ({ value: (i + 1).toString(), label: formatMonthName(i + 1, spec.locale) })), [spec.locale]);

  return (
    <form className="grid grid-cols-[minmax(0,1fr)_316px] gap-5" id={formId} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="flex min-w-0 flex-col gap-2">
        <CalendarPagePreview
          layout={layout} maxHeight={totalPages === 1 ? POSTER_H : PREVIEW_H} maxWidth={PREVIEW_W}
          onChoosePhoto={() => fileRef.current?.click()}
          onDropFiles={(d) => addFiles(d, spec.design === 'poster' ? 0 : undefined)}
          onFocusChange={activePhoto ? (focus) => {
            setReframedKeys((prev) => (prev.has(activePhoto.key) ? prev : new Set(prev).add(activePhoto.key)));
            setPool((p) => p.map((x) => (x.key === activePhoto.key ? { ...x, focus, manualFocus: true } : x)));
          } : undefined}
          onRemovePhoto={spec.design === 'poster' && activePhoto ? () => removeSlot(0) : undefined}
          photo={activePhoto}
        />
        {totalPages > 1 ? (
          <>
            <div className="flex items-center justify-between px-0.5">
              <button aria-label="Previous page" className="focus-ring grid h-6 w-6 place-items-center rounded text-secondary hover:bg-button-fill hover:text-primary" onClick={() => setPageIdx((i) => (i <= 0 ? totalPages - 1 : i - 1))} type="button"><ChevronLeft aria-hidden="true" size={14} /></button>
              <span className="text-[11.5px] font-medium text-primary">{layout.title}</span>
              <button aria-label="Next page" className="focus-ring grid h-6 w-6 place-items-center rounded text-secondary hover:bg-button-fill hover:text-primary" onClick={() => setPageIdx((i) => (i + 1) % totalPages)} type="button"><ChevronRight aria-hidden="true" size={14} /></button>
            </div>
            <div aria-label="Calendar pages" className="grid gap-1" data-calendar-page-strip="true" role="list" style={{ gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' }}>
              {labels.map((e) => {
                const sp = slots[e.pageIndex] ?? null, sel = e.pageIndex === safeIdx, over = dragOver === e.pageIndex && dragFrom !== null && dragFrom !== e.pageIndex;
                return (
                  <div className="group relative flex flex-col items-center gap-0.5" draggable={sp !== null} key={e.pageIndex} onDragEnd={() => { setDragFrom(null); setDragOver(null); }} onDragLeave={() => setDragOver((c) => (c === e.pageIndex ? null : c))} onDragOver={(ev: DragEvent) => { ev.preventDefault(); if (dragFrom !== null) setDragOver(e.pageIndex); }} onDragStart={() => setDragFrom(e.pageIndex)} onDrop={(ev: DragEvent) => { ev.preventDefault(); if (dragFrom !== null) { swap(dragFrom, e.pageIndex); setDragFrom(null); setDragOver(null); } else if (ev.dataTransfer.files.length) addFiles(Array.from(ev.dataTransfer.files), e.pageIndex); }} role="listitem">
                    <button aria-current={sel ? 'page' : undefined} aria-label={`${e.title}${sp ? ` — ${sp.name}` : ' — empty'}`} className={'focus-ring relative aspect-[3/4] w-full overflow-hidden rounded-[4px] bg-control-fill ' + (over ? 'ring-2 ring-[var(--door)]' : sel ? 'ring-2 ring-[var(--accent)]' : 'ring-1 ring-[var(--hairline)] hover:ring-[var(--border-control)]')} data-calendar-slot={e.pageIndex} onClick={() => setPageIdx(e.pageIndex)} title={sp ? `${e.title}: ${sp.name}` : e.title} type="button">
                      {sp?.url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={sp.url} style={{ objectPosition: `${(sp.focus.x * 100).toFixed(0)}% ${(sp.focus.y * 100).toFixed(0)}%` }} /> : <span className="grid h-full w-full place-items-center text-muted"><ImagePlus aria-hidden="true" size={11} /></span>}
                    </button>
                    {sp ? <button aria-label={`Remove photo from ${e.title}`} className="focus-ring absolute -right-1 -top-1 hidden h-4 w-4 place-items-center rounded-full bg-elevated text-primary shadow-floating group-hover:grid focus-visible:grid" onClick={(ev) => { ev.stopPropagation(); removeSlot(e.pageIndex); }} type="button"><X aria-hidden="true" size={9} /></button> : null}
                    <span className={'max-w-full truncate text-[10px] leading-3 ' + (sel ? 'font-medium text-primary' : 'text-muted')}>{e.label}</span>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button className={`btn focus-ring mo-press inline-flex h-7 shrink-0 items-center rounded border px-2.5 text-[12px] font-medium ${BUTTON_FILL.secondary}`} data-calendar-choose-photos="true" onClick={() => fileRef.current?.click()} ref={choosePhotosRef} type="button">
              {spec.design === 'poster' ? (activePhoto ? 'Replace photo…' : 'Choose photo…') : mode === 'edit' && activePhoto ? 'Replace photo…' : pool.length > 0 ? 'Add photos…' : 'Choose photos…'}
            </button>
            <input accept="image/*,.avif,.heic,.heif,.hif,.tif,.tiff" aria-label="Choose photos" className="hidden" data-calendar-photo-input="true" multiple={spec.design !== 'poster'} onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} ref={fileRef} tabIndex={-1} type="file" />
            <span className="truncate text-[11px] text-secondary">
              {spec.design === 'poster' ? (activePhoto ? 'Drag photo to frame · drop another to replace' : 'Drop a photo here, or choose one') : pool.length === 0 ? 'Drop photos here, or choose from your computer' : datedCount > 0 && orderMode === 'date-taken' ? `${countNoun(datedCount, 'photo')} placed by date taken` : 'Drag photo to frame · drag thumbnails to swap'}
            </span>
          </div>
          {mode === 'create' && totalPages > 1 && pool.length > 1 ? (
            <div className="shrink-0 whitespace-nowrap">
              <ToggleGroup items={[{ label: 'By date', value: 'date-taken' }, { label: 'As chosen', value: 'chosen' }]} label="Photo order" onValueChange={(v) => setOrderMode(v as 'date-taken' | 'chosen')} value={orderMode === 'manual' ? '' : orderMode} />
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3.5">
        <ToggleGroup items={[{ label: 'Design', value: 'design' }, { label: 'Style', value: 'style' }, { label: 'Dates', value: 'dates' }]} label="Calendar settings" onValueChange={(v) => setTab(v as 'design' | 'style' | 'dates')} value={tab} />
        {tab === 'design' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>Design</div>
              <div aria-label="Design" className="grid grid-cols-2 gap-2" role="group">
                {CALENDAR_DESIGNS.map((o) => {
                  const chosen = o.id === spec.design;
                  return (
                    <button aria-pressed={chosen} className={'flex min-w-0 items-center gap-2.5 rounded-floating px-2.5 py-2 text-left ' + choiceCard(chosen)} data-calendar-design={o.id} data-dialog-choice="" key={o.id} onClick={() => { setSpec((p) => ({ ...p, design: o.id })); if (o.id === 'poster') setPageIdx(0); }} type="button">
                      <DesignGlyph chosen={chosen} id={o.id} />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-medium leading-4 text-primary">{o.name}</span><span className="mt-0.5 block line-clamp-2 text-[10.5px] leading-3.5 text-secondary">{o.description}</span></span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>Paper</div>
              <div className="grid grid-cols-4 gap-1.5" role="group">
                {CALENDAR_PAPERS.map((p) => (
                  <button aria-pressed={p.id === spec.paper} className={'flex h-9 items-center justify-center rounded-floating text-[12px] font-medium ' + choiceCard(p.id === spec.paper)} data-calendar-paper={p.id} data-dialog-choice="" key={p.id} onClick={() => setSpec((prev) => ({ ...prev, paper: p.id as CalendarPaperId }))} type="button">{p.label}</button>
                ))}
              </div>
              <div className="grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2 pt-1.5">
                <span className="text-[12px] text-secondary">Orientation</span>
                <ToggleGroup items={[{ icon: <RectangleVertical aria-hidden="true" size={14} />, label: 'Standing', value: 'portrait', disabled: !canTurn }, { icon: <RectangleHorizontal aria-hidden="true" size={14} />, label: 'Lying', value: 'landscape', disabled: !canTurn }]} label="Orientation" onValueChange={(v) => setSpec((p) => ({ ...p, orientation: v as CalendarOrientation }))} value={canTurn ? spec.orientation : ''} />
              </div>
            </div>
            <div className="space-y-2.5 pt-0.5">
              <div className="grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2">
                <span className="text-[12px] text-secondary">Year</span>
                <div className="flex items-center gap-1.5">
                  <button aria-label="Previous year" className="focus-ring grid h-7 w-7 place-items-center rounded bg-control-fill text-primary hover:bg-control-fill-hover" onClick={() => setSpec((p) => ({ ...p, year: Math.max(1900, p.year - 1) }))} type="button"><ChevronLeft aria-hidden="true" size={14} /></button>
                  <input aria-label="Year" className="numeric focus-ring h-7 w-20 rounded bg-control-fill px-2 text-center text-[13px] font-medium text-primary" data-calendar-year-input="true" inputMode="numeric" max={2199} min={1900} onBlur={() => setYearDraft(spec.year.toString())} onChange={(e) => { const raw = e.target.value; setYearDraft(raw); const v = Number.parseInt(raw, 10); if (Number.isFinite(v) && v >= 1900 && v <= 2199) setSpec((p) => ({ ...p, year: v })); }} type="number" value={yearDraft} />
                  <button aria-label="Next year" className="focus-ring grid h-7 w-7 place-items-center rounded bg-control-fill text-primary hover:bg-control-fill-hover" onClick={() => setSpec((p) => ({ ...p, year: Math.min(2199, p.year + 1) }))} type="button"><ChevronRight aria-hidden="true" size={14} /></button>
                </div>
              </div>
              <div className="grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2">
                <span className="text-[12px] text-secondary">Starts in</span>
                <Select label="Starts in" onChange={(v) => setSpec((p) => ({ ...p, startMonth: Number(v) }))} options={monthOpts} value={spec.startMonth.toString()} />
              </div>
            </div>
          </div>
        )}
        {tab === 'style' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>Paper & ink</div>
              <div className="grid grid-cols-2 gap-2" role="group">
                {CALENDAR_PALETTES.map((pr) => (
                  <button aria-pressed={spec.paletteId === pr.id} className={'flex items-center gap-2 rounded-floating px-2.5 py-2 text-left ' + choiceCard(spec.paletteId === pr.id)} data-calendar-palette={pr.id} data-dialog-choice="" key={pr.id} onClick={() => setSpec((p) => ({ ...p, paletteId: pr.id, colors: { ...calendarPaletteColors(pr.id) } }))} type="button">
                    <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-[4px] border border-[var(--control-edge)] text-[10px] font-medium" style={{ backgroundColor: pr.colors.paper, color: pr.colors.ink }}>Aa</span>
                    <span className="truncate text-[12px] text-primary">{pr.label}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1.5">
                {([['Paper', 'paper'], ['Ink', 'ink'], ['Accent', 'accent']] as const).map(([lbl, key]) => (
                  <div className="flex items-center gap-1.5" key={key}>
                    <ColorSwatch hideLabel label={lbl} onChange={(val) => setSpec((p) => ({ ...p, paletteId: 'custom', colors: deriveCalendarColors(key === 'paper' ? val : p.colors.paper, key === 'ink' ? val : p.colors.ink, key === 'accent' ? val : p.colors.accent) }))} value={spec.colors[key]} />
                    <span className="text-[11px] text-secondary">{lbl}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>Type</div>
              <div className="grid grid-cols-2 gap-2" role="group">
                {CALENDAR_TYPOGRAPHY.map((v) => (
                  <button aria-pressed={spec.typography === v.id} className={'flex flex-col items-center gap-0.5 rounded-floating px-2.5 py-2 ' + choiceCard(spec.typography === v.id)} data-calendar-type={v.id} data-dialog-choice="" key={v.id} onClick={() => setSpec((p) => ({ ...p, typography: v.id as CalendarTypographyId }))} type="button">
                    <span className="text-[16px] leading-5 text-primary" style={{ fontFamily: v.displayFont }}>2027</span>
                    <span className="max-w-full truncate text-[11px] text-secondary">{v.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <TextField id={`${formId}-cov`} label="Cover title" onChange={(e) => { setPageIdx(0); setSpec((p) => ({ ...p, coverTitle: e.target.value })); }} onFocus={() => setPageIdx(0)} placeholder="Uses the year when empty" value={spec.coverTitle ?? ''} />
          </div>
        )}
        {tab === 'dates' && (
          <div className="space-y-3.5">
            <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-y-2.5 gap-x-2">
              <span className="text-[12px] text-secondary">Week starts</span>
              <ToggleGroup items={[{ label: 'Sunday', value: 'sunday' }, { label: 'Monday', value: 'monday' }]} label="Week starts" onValueChange={(v) => setSpec((p) => ({ ...p, weekStart: v as 'sunday' | 'monday' }))} value={spec.weekStart} />
              <span className="text-[12px] text-secondary">Language</span>
              <Select label="Language" onChange={(v) => setSpec((p) => ({ ...p, locale: v === '__system__' ? '' : v }))} options={CALENDAR_LOCALE_OPTIONS.map((o) => ({ value: o.code || '__system__', label: o.label }))} value={spec.locale || '__system__'} />
              <span className="text-[12px] text-secondary">Week numbers</span>
              <div className="flex justify-end"><Switch checked={spec.showWeekNumbers} label={<span className="sr-only">Week numbers</span>} onChange={(e) => setSpec((p) => ({ ...p, showWeekNumbers: e.target.checked }))} /></div>
              <span className="text-[12px] text-secondary">Holidays</span>
              <Select label="Holidays" onChange={(v) => setSpec((p) => ({ ...p, holidayCountry: v === 'off' ? null : (v as CalendarHolidayCountry) }))} options={[{ value: 'off', label: 'Off' }, ...CALENDAR_HOLIDAY_COUNTRIES.map((c) => ({ value: c.code, label: c.name }))]} value={spec.holidayCountry ?? 'off'} />
            </div>
            <div className="space-y-2 border-t border-[var(--hairline)] pt-3">
              <div className={DIALOG_SECTION_LABEL_CLASS}>Own days</div>
              <div className="grid grid-cols-[92px_50px_minmax(0,1fr)_auto] items-center gap-1.5">
                <Select label="Own day month" onChange={(v) => setOwnMonth(Number(v))} options={monthOpts} value={ownMonth.toString()} />
                <input aria-label="Own day number" className="numeric focus-ring h-7 rounded bg-control-fill px-1.5 text-center text-[12px] text-primary" max={ownMonthMaxDay} min={1} onChange={(e) => setOwnDay(Math.max(1, Math.min(ownMonthMaxDay, Number.parseInt(e.target.value, 10) || 1)))} type="number" value={safeOwnDay} />
                <input aria-label="Own day name" className="focus-ring h-7 min-w-0 rounded bg-control-fill px-2 text-[12px] text-primary placeholder:text-muted" data-calendar-ownday-input="true" maxLength={40} onChange={(e) => setOwnLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOwnDay(); } }} placeholder="Anna 7" type="text" value={ownLabel} />
                <button aria-label="Add" className="focus-ring grid h-7 w-7 place-items-center rounded bg-button-fill text-primary hover:bg-button-fill-hover disabled:opacity-dim" data-calendar-ownday-add="true" disabled={!ownLabel.trim()} onClick={addOwnDay} type="button"><Plus aria-hidden="true" size={14} /></button>
              </div>
              {spec.ownDays.length > 0 ? (
                <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
                  {spec.ownDays.map((o) => (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-control-fill py-0.5 pl-2 pr-1 text-[11px] text-primary" key={o.id}>
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: spec.colors.accent }} />
                      <span>{formatMonthName(o.month, spec.locale, 'short')} {o.day} · {o.label}</span>
                      <button aria-label={`Remove day: ${o.label}`} className="focus-ring grid h-4 w-4 place-items-center rounded-full text-muted hover:text-primary" onClick={() => setSpec((p) => ({ ...p, ownDays: p.ownDays.filter((x) => x.id !== o.id) }))} type="button"><X aria-hidden="true" size={10} /></button>
                    </span>
                  ))}
                </div>
              ) : <p className="text-[11px] leading-4 text-muted">Birthdays or dates to mark with a small dot and name.</p>}
            </div>
          </div>
        )}
      </div>
    </form>
  );
}

export function CalendarDialog({ open, mode, editCalendarId, onOpenChange }: { readonly open: boolean; readonly mode: 'create' | 'edit'; readonly editCalendarId: string | null; readonly onOpenChange: (open: boolean) => void }) {
  const formId = useId(), visit = useDialogVisit(open);
  const choosePhotosRef = useRef<HTMLButtonElement>(null), submitRef = useRef<HTMLButtonElement>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per visit so initial focus matches the opening state.
  const initialOpenPhotos = useMemo(() => (mode === 'create' && open ? readOpenTabPhotos() : []), [mode, visit]);
  const [subtitle, setSubtitle] = useState('');
  const [primaryLabel, setPrimaryLabel] = useState(mode === 'edit' ? 'Apply to all pages' : 'Create calendar');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<CalendarBuildProgress | null>(null);
  const [leaveState, setLeaveState] = useState<{ visit: unknown; body: string | null }>({ visit: null, body: null });
  const leaveBody = leaveState.visit === visit ? leaveState.body : null;
  const setLeaveBody = useCallback((body: string | null) => setLeaveState({ visit, body }), [visit]);
  const runRef = useRef<AbortController | null>(null);
  useEffect(() => () => { runRef.current?.abort(); }, []);

  const close = useCallback((next: boolean) => { if (!next) { runRef.current?.abort(); runRef.current = null; setBusy(false); setProgress(null); } onOpenChange(next); }, [onOpenChange]);
  const leave = useLeaveQuestion({
    open,
    hasWork: !busy && leaveBody !== null,
    title: mode === 'edit' ? LEAVE_QUESTION_COPY.saveTitle : LEAVE_QUESTION_COPY.createTitle,
    body: leaveBody ?? '',
    onLeave: () => close(false),
  });
  const beginRun = useCallback(() => {
    const ctrl = new AbortController(); runRef.current = ctrl; setBusy(true);
    return { signal: ctrl.signal, isCurrent: () => runRef.current === ctrl, end: () => { if (runRef.current === ctrl) runRef.current = null; setBusy(false); } };
  }, []);

  return (
    <>
      <Dialog
        footer={(
          <div className="flex w-full items-center justify-between gap-3">
            <div aria-live="polite" className="min-w-0 flex-1 text-[11px] text-secondary">
              {progress ? (
                <div className="flex items-center gap-2.5">
                  <div className="h-1.5 w-32 overflow-hidden rounded-full bg-[var(--control-track)]"><div className="h-full rounded-full bg-[var(--door)] transition-[width] duration-[var(--motion-fast)]" style={{ width: `${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%` }} /></div>
                  <span className="truncate">{progress.label} ({progress.completed}/{progress.total})</span>
                </div>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => close(false)} type="button">Cancel</button>
              <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-calendar-submit="true" form={formId} ref={submitRef} type="submit" {...busyRefusal(busy)}><SteadyLabel busy={busy} rest={primaryLabel} working="Building…" /></button>
            </div>
          </div>
        )}
        icon={Calendar} initialFocusRef={(mode === 'edit' || initialOpenPhotos.length > 0 ? submitRef : choosePhotosRef) as RefObject<HTMLElement>}
        onOpenChange={(next) => { if (!next) { if (busy) close(false); else leave.ask(); } else close(true); }}
        open={open} subtitle={subtitle} surfaceWidthClass={DIALOG_WIDTH_XL}
        title={mode === 'edit' ? 'Calendar Design' : 'New Calendar'} tone="tool"
      >
        <CalendarBody beginRun={beginRun} busy={busy} choosePhotosRef={choosePhotosRef} editCalendarId={editCalendarId} formId={formId} initialOpenPhotos={initialOpenPhotos} key={`${mode}-${editCalendarId ?? 'new'}-${visit}`} mode={mode} onDone={() => onOpenChange(false)} onLeaveBody={setLeaveBody} onPrimaryLabel={setPrimaryLabel} onProgress={setProgress} onSubtitle={setSubtitle} />
      </Dialog>
      {leave.question}
    </>
  );
}
