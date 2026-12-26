import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';

import { Check } from 'lucide-react';
import { PaintBucket } from '@/ui/icons/toolIcons';
import { MendAdd } from '@/ui/icons/glyphs/mend';

import { publishBridgedRecentColor } from '@/lib/recent/recentColors';
import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import type { CutoutDoubt } from '@/tools/paint/cutoutMend';
import { cutoutDoubtLine } from './cutoutDoubtLine';
import { PHOTO_SHEET_OVERLAY_CLASS } from '@/ui/dialogs/photoSheet';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { ColorSwatch, Dialog } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

type BackdropMode = 'white' | 'custom' | 'none';

interface BackdropChoice {
  value: BackdropMode;
  label: string;
  hint: string;
  /** Real backdrop hex, or null for a transparency checkerboard swatch. */
  swatch: string | null;
}

interface Props {
  existingMask: boolean;
  /** The photo is several layers, which go into a group together. */
  grouped: boolean;
  /** The backdrop to open on, for a return from mending. */
  startColor?: string | null;
  /** What may be wrong with the cut-out, until a person has looked at it. */
  doubt?: CutoutDoubt | null;
  /** Goes to the photo to mend the cut-out by hand. */
  mend?: () => void;
  /** Keeps the color shown last, once the cut-out's edge is ready; 'same' when that color already lies behind the photo. */
  keep: () => Promise<boolean | 'same'>;
  close: () => void;
  onPreviewChange?: (color: string | null) => void;
}

const DEFAULT_CUSTOM_BACKDROP = '#e8ecf2';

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

export function BackgroundReplacementDialog({ existingMask, grouped, startColor = '#ffffff', doubt = null, mend, keep, close, onPreviewChange }: Props) {
  const [backdrop, setBackdrop] = useState<BackdropMode>(startColor === null ? 'none' : startColor === '#ffffff' ? 'white' : 'custom');
  const [color, setColor] = useState(startColor === null || startColor === '#ffffff' ? DEFAULT_CUSTOM_BACKDROP : startColor);
  const [answer, setAnswer] = useState<string | null>(null);
  const [keeping, setKeeping] = useState(false);
  const pickedColor = useRef<string | null>(null);
  const labelId = useId();
  const choiceFocusRef = useRef<HTMLButtonElement | null>(null);
  const choiceCards = useRef<(HTMLButtonElement | null)[]>([]);

  const attachChoiceFocus = useCallback((node: HTMLDivElement | null) => {
    // Capture the active radiogroup tab stop during ref attachment, before Radix's
    // passive onOpenAutoFocus effect runs, so initial focus never falls back to ×.
    choiceFocusRef.current = node?.querySelector<HTMLButtonElement>('[role="radio"][tabindex="0"]') ?? null;
  }, []);

  const choices = useMemo<readonly BackdropChoice[]>(() => [
    { value: 'white', label: COPY.white, hint: '#FFFFFF', swatch: '#ffffff' },
    { value: 'custom', label: COPY.color, hint: color.toUpperCase(), swatch: color },
    ...(!existingMask ? [{ value: 'none' as const, label: 'Transparent', hint: COPY.noFill, swatch: null }] : []),
  ], [color, existingMask]);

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
      if (choice.value !== 'custom') pickedColor.current = null;
      setBackdrop(choice.value);
      setAnswer(null);
    }
  };

  const previewColor = backdrop === 'white' ? '#ffffff' : backdrop === 'custom' ? color : null;
  useEffect(() => {
    onPreviewChange?.(previewColor);
  }, [onPreviewChange, previewColor]);
  const previewTitle = backdrop === 'white'
    ? 'White backdrop'
    : backdrop === 'custom'
      ? COPY.color
      : 'Transparent background';
  const previewDetail = backdrop === 'none'
    ? `${COPY.noFill} · Mask only`
    : `${(previewColor ?? '#ffffff').toUpperCase()} · ${existingMask ? COPY.underPhoto : 'New layer below mask'}`;

  async function keepBackdrop() {
    setKeeping(true);
    const kept = await keep();
    if (kept === true) {
      if (backdrop === 'custom' && pickedColor.current) publishBridgedRecentColor(pickedColor.current);
      close();
      return;
    }
    setKeeping(false);
    setAnswer(kept === 'same' ? COPY.sameColor : COPY.unavailable);
  }

  return (
    <Dialog
      open
      icon={PaintBucket}
      tone="tool"
      title={COPY.title}
      subtitle={existingMask ? COPY.existingMaskInfo : grouped ? COPY.groupInfo : COPY.maskInfo}
      initialFocusRef={choiceFocusRef}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceWidthClass="w-[min(400px,calc(100vw-24px))]"
      surfaceStyle={{ left: 'max(50%, calc(100% - 216px))' }}
      onOpenChange={open => { if (!open) close(); }}
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} type="button" onClick={close}>{COPY.cancel}</button>
          {/* A doubtful cut-out is looked at first, so then the loud button is the one that leads to the photo. */}
          <button className={doubt ? `${DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} bg-button-fill !text-primary` : `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`} type="button"
            {...busyRefusal(keeping, () => { void keepBackdrop(); })}><SteadyLabel busy={keeping} rest={COPY.keep} working={COPY.keeping} /></button>
          {doubt && !existingMask && mend ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} type="button" onClick={mend}>{COPY.mend}</button> : null}
        </>
      }
    >
      <div className="space-y-4 text-[12px] text-primary">
        <div
          className="flex items-center gap-3 rounded-floating bg-control-fill p-3"
          data-backdrop-preview={backdrop}
        >
          <div
            aria-hidden="true"
            className={
              'flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded shadow-[inset_0_0_0_1px_var(--control-edge)]' +
              (backdrop === 'none' ? ' checkerboard' : '')
            }
            data-backdrop-preview-swatch={previewColor ?? 'transparent'}
            style={previewColor ? { backgroundColor: previewColor } : undefined}
          >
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
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[13px] font-medium text-primary">{previewTitle}</span>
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
            style={{ gridTemplateColumns: `repeat(${choices.length.toString()}, minmax(0, 1fr))` }}
          >
            {choices.map((choice, index) => {
              const selected = index === selectedIndex;
              return (
                <button
                  aria-checked={selected}
                  className={
                    'relative flex min-w-0 flex-col items-start gap-1 rounded-floating p-3 text-left ' + choiceCard(selected)
                  }
                  key={choice.value}
                  onClick={() => {
                    if (choice.value !== backdrop) {
                      if (choice.value !== 'custom') pickedColor.current = null;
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
                    className="mb-1 block h-7 w-7 shrink-0 rounded shadow-[inset_0_0_0_1px_var(--control-edge)]"
                    data-backdrop-choice-swatch={choice.swatch ?? 'transparent'}
                    style={choice.swatch ? { backgroundColor: choice.swatch } : TRANSPARENT_SWATCH_STYLE}
                  />
                  <span className="max-w-full text-[13px] font-medium text-primary">{choice.label}</span>
                  <span className={'max-w-full text-[11px] leading-4 ' + (selected ? 'text-primary' : 'text-muted')}>{choice.hint}</span>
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
              onClose={next => { pickedColor.current = next; }}
              value={color}
            />
            <span className="text-[11px] font-medium uppercase tabular-nums text-secondary">{color}</span>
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
