import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';

import { Check, Image as ImageIcon } from 'lucide-react';
import { PaintBucket } from '@/ui/icons/toolIcons';
import { MendAdd } from '@/ui/icons/glyphs/mend';

import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { CutoutDoubt } from '@/tools/paint/cutoutMend';
import type { PhotoBackdropControl } from '@/ui/canvas/backdrop-photo-lazy/PhotoBackdropSection';
import { currentBackdropReview } from '@/ui/canvas/hooks/useBackgroundReplacement';
import { cutoutDoubtLine } from './cutoutDoubtLine';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { ColorSwatch, Dialog } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

const PhotoBackdropSection = lazy(async () => ({
  default: (await import('@/ui/canvas/backdrop-photo-lazy/PhotoBackdropSection')).PhotoBackdropSection,
}));

type BackdropMode = 'white' | 'custom' | 'none' | 'photo';

interface BackdropChoice {
  value: BackdropMode;
  label: string;
  hint: string;
  /** Real backdrop hex, 'photo' for the photo icon swatch, or null for a transparency checkerboard swatch. */
  swatch: string | null;
}

interface Props {
  existingMask: boolean;
  /** No color at all can be kept. */
  canClear?: boolean;
  /** The photo is several layers, which go into a group together. */
  grouped: boolean;
  /** The backdrop to open on, for a return from mending. */
  startColor?: string | null;
  /** What may be wrong with the cut-out, until a person has had it open for mending. */
  doubt?: CutoutDoubt | null;
  /** Goes to the photo to mend the cut-out by hand. */
  mend?: () => void;
  /** Keeps the color shown last, once the cut-out's edge is ready; 'same' when that color already lies behind the photo. */
  keep: () => Promise<boolean | 'same'>;
  close: () => void;
  onPreviewChange?: (color: string | null) => void;
}

const DEFAULT_CUSTOM_BACKDROP = '#ededed';

// 7 px checks divide the 28×28 swatch into a clean 4×4 grid and stay legible in both light and dark themes.
const TRANSPARENT_SWATCH_STYLE: CSSProperties = {
  backgroundColor: '#ffffff',
  backgroundImage:
    'linear-gradient(45deg, #b4b4be 25%, transparent 25%), ' +
    'linear-gradient(-45deg, #b4b4be 25%, transparent 25%), ' +
    'linear-gradient(45deg, transparent 75%, #b4b4be 75%), ' +
    'linear-gradient(-45deg, transparent 75%, #b4b4be 75%)',
  backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0',
  backgroundSize: '14px 14px',
};

export function BackgroundReplacementDialog({ existingMask, canClear = true, grouped, startColor = '#ffffff', doubt = null, mend, keep, close, onPreviewChange }: Props) {
  const [initialPhotoStart] = useState(() => currentBackdropReview()?.photoStart ?? null);
  const [backdrop, setBackdrop] = useState<BackdropMode>(initialPhotoStart ? 'photo' : startColor === null ? 'none' : startColor === '#ffffff' ? 'white' : 'custom');
  const [color, setColor] = useState(startColor === null || startColor === '#ffffff' ? DEFAULT_CUSTOM_BACKDROP : startColor);
  const [answer, setAnswer] = useState<string | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [keepProgress, setKeepProgress] = useState<number | null>(null);
  const [photoControl, setPhotoControl] = useState<PhotoBackdropControl | null>(null);
  const labelId = useId(), seat = usePhotoSheetOverPanels(true);
  const choiceFocusRef = useRef<HTMLButtonElement | null>(null);
  const choiceCards = useRef<(HTMLButtonElement | null)[]>([]);
  const keepAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const tabs = useDocumentTabsStore(state => state.tabs);
  const singleOtherTab = useMemo(() => {
    const others = tabs.filter(({ id, session }) => id !== activeTabId && session?.document);
    return others.length === 1 ? others[0]! : null;
  }, [activeTabId, tabs]);

  useEffect(() => () => {
    mountedRef.current = false;
    keepAbortRef.current?.abort();
    keepAbortRef.current = null;
  }, []);

  const closeDialog = useCallback(() => {
    keepAbortRef.current?.abort();
    keepAbortRef.current = null;
    close();
  }, [close]);

  const attachChoiceFocus = useCallback((node: HTMLDivElement | null) => {
    // Capture the active radiogroup tab stop during ref attachment, before Radix's
    // passive onOpenAutoFocus effect runs, so initial focus never falls back to ×.
    choiceFocusRef.current = node?.querySelector<HTMLButtonElement>('[role="radio"][tabindex="0"]') ?? null;
  }, []);

  const choices = useMemo<readonly BackdropChoice[]>(() => [
    { value: 'white', label: COPY.white, hint: '#FFFFFF', swatch: '#ffffff' },
    { value: 'custom', label: COPY.color, hint: color.toUpperCase(), swatch: color },
    ...(canClear ? [{ value: 'none' as const, label: 'Transparent', hint: COPY.noFill, swatch: null }] : []),
    {
      value: 'photo',
      label: 'Photo…',
      hint: backdrop !== 'photo' && singleOtherTab ? (singleOtherTab.displayTitle ?? singleOtherTab.title) : 'Tab or file',
      swatch: 'photo',
    },
  ], [backdrop, canClear, color, singleOtherTab]);

  const selectedIndex = choices.findIndex(choice => choice.value === backdrop);
  const tabIndexOwner = selectedIndex >= 0 ? selectedIndex : 0;

  const moveChoice = (from: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const count = choices.length;
    if (count === 0) return;
    let target: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') target = (from + 1) % count;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') target = (from - 1 + count) % count;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = count - 1;
    if (target === null) return;
    event.preventDefault();
    const choice = choices[target];
    if (!choice) return;
    choiceCards.current[target]?.focus();
    if (choice.value !== backdrop) {
      setBackdrop(choice.value);
      setAnswer(null);
    }
  };

  const previewColor = backdrop === 'white' ? '#ffffff' : backdrop === 'custom' ? color : null;
  useEffect(() => {
    // Switching to Photo… clears any prior solid White/Custom preview so no stale color sits behind the picker.
    onPreviewChange?.(backdrop === 'photo' ? null : previewColor);
  }, [backdrop, onPreviewChange, previewColor]);
  const previewTitle = backdrop === 'white'
    ? 'White backdrop'
    : backdrop === 'custom'
      ? COPY.color
      : backdrop === 'photo'
        ? (photoControl?.photoName ?? 'Photo background')
        : 'Transparent background';
  const previewDetail = backdrop === 'none'
    ? COPY.noFill
    : backdrop === 'photo'
      ? (photoControl?.dimensions ?? 'Choose a photo')
      : existingMask ? COPY.underPhoto : 'Adds a layer below';

  async function keepBackdrop() {
    if (backdrop === 'photo') {
      if (!photoControl?.ready) return;
      const abort = new AbortController();
      keepAbortRef.current = abort;
      setKeeping(true);
      setKeepProgress(null);
      setAnswer(null);
      const startedAt = Date.now();
      const progressTimer = window.setTimeout(() => {
        if (!abort.signal.aborted && mountedRef.current) setKeepProgress((cur) => cur ?? 0.05);
      }, 950);
      try {
        const kept = await photoControl.keep((fraction) => {
          if (!abort.signal.aborted && mountedRef.current && Date.now() - startedAt >= 900) {
            setKeepProgress(fraction);
          }
        }, abort.signal);
        if (abort.signal.aborted || !mountedRef.current) return;
        if (kept === true) { closeDialog(); return; }
        setAnswer(typeof kept === 'string' ? kept : COPY.unavailable);
      } catch (error) {
        if (abort.signal.aborted || !mountedRef.current || (error instanceof DOMException && error.name === 'AbortError')) return;
        setAnswer(COPY.unavailable);
      } finally {
        window.clearTimeout(progressTimer);
        if (keepAbortRef.current === abort) keepAbortRef.current = null;
        if (mountedRef.current) {
          setKeeping(false);
          setKeepProgress(null);
        }
      }
      return;
    }
    setKeeping(true);
    const kept = await keep();
    if (!mountedRef.current) return;
    if (kept === true) { closeDialog(); return; }
    setKeeping(false);
    setAnswer(kept === 'same' ? COPY.sameColor : COPY.unavailable);
  }
  const keepDisabled = backdrop === 'photo' && !photoControl?.ready;

  return (
    <Dialog
      open
      icon={PaintBucket}
      tone="tool"
      title={COPY.title}
      subtitle={existingMask ? COPY.existingMaskInfo : grouped ? COPY.groupInfo : COPY.maskInfo}
      initialFocusRef={choiceFocusRef}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]"
      surfaceWidthClass="w-[min(400px,calc(100vw-24px))]"
      surfaceStyle={seat ?? { left: 'max(50%, calc(100% - 216px))' }}
      onOpenChange={open => { if (!open) closeDialog(); }}
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} type="button" onClick={closeDialog}>{COPY.cancel}</button>
          {/* A doubtful cut-out is looked at first, so then the loud button is the one that leads to the photo. */}
          <button className={doubt ? `${DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} bg-button-fill !text-primary` : `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`} disabled={keepDisabled} type="button"
            {...busyRefusal(keeping, () => { void keepBackdrop(); })}><SteadyLabel busy={keeping} rest={COPY.keep} working={COPY.keeping} /></button>
          {doubt && !existingMask && mend ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} type="button" onClick={mend}>{COPY.mend}</button> : null}
        </>
      }
    >
      <div className="space-y-3.5 text-[12px] text-primary">
        <div
          className="flex items-center gap-3 rounded-floating bg-control-fill p-2.5"
          data-backdrop-preview={backdrop}
        >
          <div
            aria-hidden="true"
            className={
              'flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded shadow-[inset_0_0_0_1px_var(--control-edge)]' +
              (backdrop === 'none' ? ' checkerboard' : backdrop === 'photo' ? ' bg-panel' : '')
            }
            data-backdrop-preview-swatch={backdrop === 'photo' ? 'photo' : (previewColor ?? 'transparent')}
            style={previewColor ? { backgroundColor: previewColor } : undefined}
          >
            {backdrop === 'photo' ? (
              photoControl?.thumbnailUrl ? (
                <img alt="" className="h-full w-full object-cover" draggable={false} src={photoControl.thumbnailUrl} />
              ) : (
                <ImageIcon className="h-4 w-4 text-secondary" />
              )
            ) : (
              <svg className="h-7 w-9" fill="none" viewBox="0 0 36 28">
                <ellipse
                  cx="18"
                  cy="14"
                  fill="rgba(116,120,130,0.78)"
                  rx="10.5"
                  ry="8"
                  stroke="rgba(255,255,255,0.72)"
                  strokeWidth="1.25"
                />
                <ellipse
                  cx="18"
                  cy="14"
                  fill="none"
                  rx="11.25"
                  ry="8.75"
                  stroke="rgba(0,0,0,0.22)"
                  strokeWidth="0.75"
                />
              </svg>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className="truncate text-[13px] font-medium text-primary"
              data-backdrop-photo-name={backdrop === 'photo' && photoControl?.photoName ? '' : undefined}
            >
              {previewTitle}
            </span>
            <span className="text-[11px] leading-4 tabular-nums text-secondary">{previewDetail}</span>
          </div>
          {existingMask || doubt || !mend ? null : (
            <button className="btn btn-quiet focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 rounded bg-button-fill px-2 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
              onClick={mend} type="button">
              <MendAdd size={16} />{COPY.mend}
            </button>
          )}
        </div>
        {doubt && !existingMask ? <p className="text-[12px] leading-4 text-primary" role="status">{cutoutDoubtLine(doubt)}</p> : null}

        <div className="flex flex-col gap-2" ref={attachChoiceFocus}>
          <div className={DIALOG_SECTION_LABEL_CLASS} id={labelId}>{COPY.mode}</div>
          <div
            aria-labelledby={labelId}
            className="grid gap-2"
            role="radiogroup"
            style={{ gridTemplateColumns: `repeat(${choices.length === 4 ? '2' : choices.length.toString()}, minmax(0, 1fr))` }}
          >
            {choices.map((choice, index) => {
              const selected = index === selectedIndex;
              const compactGrid = choices.length === 4;
              return (
                <button
                  aria-checked={selected}
                  className={
                    (compactGrid
                      ? 'relative flex min-w-0 flex-row items-center gap-2.5 rounded-floating px-2.5 py-2 pr-6 text-left '
                      : 'relative flex min-w-0 flex-col items-start gap-1 rounded-floating p-3 text-left ')
                    + choiceCard(selected)
                  }
                  data-backdrop-choice={choice.value}
                  key={choice.value}
                  onClick={() => {
                    if (choice.value !== backdrop) {
                      setBackdrop(choice.value);
                      setAnswer(null);
                    }
                  }}
                  onKeyDown={event => moveChoice(index, event)}
                  ref={node => {
                    choiceCards.current[index] = node;
                  }}
                  role="radio"
                  tabIndex={index === tabIndexOwner ? 0 : -1}
                  type="button"
                >
                  <span
                    aria-hidden="true"
                    className={
                      (compactGrid ? 'flex h-7 w-7 shrink-0 items-center justify-center rounded shadow-[inset_0_0_0_1px_var(--control-edge)]'
                        : 'mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded shadow-[inset_0_0_0_1px_var(--control-edge)]')
                      + (choice.swatch === 'photo' ? ' bg-control-fill text-secondary' : '')
                    }
                    data-backdrop-choice-swatch={choice.swatch ?? 'transparent'}
                    style={choice.swatch && choice.swatch !== 'photo' ? { backgroundColor: choice.swatch } : choice.swatch === null ? TRANSPARENT_SWATCH_STYLE : undefined}
                  >
                    {choice.swatch === 'photo' ? <ImageIcon className="h-3.5 w-3.5" /> : null}
                  </span>
                  <span className={compactGrid ? 'flex min-w-0 flex-1 flex-col' : 'contents'}>
                    <span className="max-w-full truncate text-[13px] font-medium text-primary">{choice.label}</span>
                    <span className={'max-w-full truncate text-[11px] leading-4 ' + (selected ? 'text-primary' : 'text-muted')}>{choice.hint}</span>
                  </span>
                  {selected ? (
                    <span
                      aria-hidden="true"
                      className="absolute right-2 top-2 flex h-4 w-4 animate-pop-in items-center justify-center rounded-full bg-action text-on-action"
                      data-backdrop-choice-check=""
                    >
                      <Check className="h-2.5 w-2.5" strokeWidth={3} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {backdrop === 'custom' && (
          <div className="flex items-center justify-between gap-3 rounded-floating bg-control-fill p-3">
            <ColorSwatch
              besidePanel
              label={COPY.customColor}
              onChange={next => {
                setColor(next);
                setAnswer(null);
              }}
              value={color}
            />
            <span className="text-[11px] font-medium uppercase tabular-nums text-secondary">{color}</span>
          </div>
        )}

        {backdrop === 'photo' && (
          <Suspense fallback={<div className="flex items-center gap-2 rounded-floating bg-control-fill px-3 py-3 text-[12px] text-secondary"><BusyMark size={14} />Loading…</div>}>
            <PhotoBackdropSection
              disabled={keeping}
              initialTabId={initialPhotoStart?.tabId ?? null}
              onControlChange={setPhotoControl}
              onProblem={setAnswer}
            />
          </Suspense>
        )}

        {keeping && keepProgress !== null && (
          <div className="flex items-center gap-2 text-[12px] leading-4 text-secondary" data-backdrop-keep-progress="" role="status" aria-live="polite">
            <BusyMark progress={keepProgress} size={14} />
            <span className="tabular-nums">{COPY.keeping} {Math.round(keepProgress * 100)}%</span>
          </div>
        )}

        {answer && (
          <p role="alert" className={`rounded-floating px-3 py-2 text-[12px] leading-4 text-primary ${answer === COPY.sameColor ? 'bg-control-fill' : 'bg-danger-surface'}`}>
            {answer}
          </p>
        )}
      </div>
    </Dialog>
  );
}
