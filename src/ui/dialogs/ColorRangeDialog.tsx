import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type Ref } from 'react';

import { Eye, EyeOff, Minus, Plus, TriangleAlert } from 'lucide-react';
import { Pipette } from '@/ui/icons/toolIcons';

import {
  COLOR_RANGE_CRITERION_OPTIONS,
  COLOR_RANGE_MODE_OPTIONS,
  type ColorRangeSettings,
} from '@/lib/color/colorRange';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { dimensionText, percentText } from '@/lib/shell/copyFormat';
import { altKeyLabel } from '@/lib/shell/cloneSourceRoutes';
import type { Selection, SelectionBounds, SelectionCombineMode } from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import { ColorSwatch, Dialog, DraftNumberInput, Select, Slider, ToggleGroup, Tooltip } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { COLOR_RANGE_COPY as COPY } from './colorRangeDialogCopy';
import { DEFAULT_COLOR_RANGE_SETTINGS } from './colorRangeDialogStore';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetStyle } from './photoSheet';
import { selectionPreviewInk } from './selectionPreviewInk';

/** What a click on the photo does with its color: starts again from it, adds it, or takes it away. */
export type ColorPickKind = 'new' | 'add' | 'take';
export type PickModifiers = Readonly<{ altKey: boolean; shiftKey: boolean }>;

const ROW_CLASS = 'grid grid-cols-[84px_minmax(0,1fr)] items-center gap-x-3';
const ROW_LABEL_CLASS = 'text-[12px] text-secondary';

/** A color picked after the first; the minus on it says it is taken away. */
const SAMPLE_CLASS = 'focus-ring mo-press grid h-5 w-5 shrink-0 place-items-center rounded border border-hairline';

/** Tall enough for a 3:2 photo over 240 px wide, and shorter where the canvas is, so the whole sheet shows at 720 px. */
const WELL_HEIGHT = 'clamp(118px, calc(100vh - 602px), 184px)';
/** How much of an unmatched pixel is left in the preview. */
const UNMATCHED_LIGHT = 0.26;

const CHECKER_STYLE: CSSProperties = {
  backgroundColor: 'var(--bg-inset)',
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '10px 10px',
};

// What each combine mode does, shown under the segments (a Tooltip on a ToggleGroup item overwrites its data-state, which loses the selected look).
const COMBINE_MODE_HINT: Record<Exclude<SelectionCombineMode, 'replace'>, string> = {
  add: 'Adds the match to the current selection',
  subtract: 'Takes the match away from the current selection',
  intersect: 'Keeps only where the match and the current selection overlap',
};

const OVERLAY_TOGGLE_CLASS =
  'btn btn-ghost focus-ring mo-press absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded bg-elevated text-secondary shadow-raised aria-pressed:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 transition-colors duration-150 ease-pro hover:bg-elevated hover:text-primary';

const SUBMIT_REASON_CLASS =
  'aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

/**
 * Paints the photo with what does not match held back, and the match outlined. With no match, or the overlay off, it
 * is the plain photo, so there is always a color to click. Without a photo sample the match is a tint.
 */
function paintMatchPreview(canvas: HTMLCanvasElement, photo: PixelBuffer | null, match: Selection | null) {
  const context = canvas.getContext('2d');
  if (!context || typeof ImageData === 'undefined') return;
  const mask = match?.bounds && match.width > 0 && match.height > 0 ? match : null;
  const w = canvas.width;
  const h = canvas.height;
  const image = context.createImageData(w, h);
  const out = image.data;
  if (photo) out.set(photo.data.subarray(0, out.length));
  if (mask) {
    // On the photo the line lies against the held-back part, which is dark in both themes; the theme's ink is not.
    const [red, green, blue] = photo ? [255, 255, 255] : selectionPreviewInk();
    const columns = Uint32Array.from({ length: w }, (_, x) => Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / w)));
    const lit = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      const row = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / h)) * mask.width;
      for (let x = 0; x < w; x += 1) {
        const coverage = mask.data[row + columns[x]!] ?? 0;
        const at = y * w + x;
        if (coverage >= 0.5) lit[at] = 1;
        const offset = at * 4;
        if (photo) {
          const light = UNMATCHED_LIGHT + (1 - UNMATCHED_LIGHT) * coverage;
          for (let channel = 0; channel < 3; channel += 1) out[offset + channel] = out[offset + channel]! * light;
        } else if (coverage > 0.01) {
          out.set([red, green, blue, Math.round(coverage * 155)], offset);
        }
      }
    }
    // A match of a few pixels on a large photo can fall between the samples: mark its middle, so it is never missed.
    if (!lit.includes(1)) {
      const { bounds } = mask;
      const cx = Math.floor(((bounds!.x + bounds!.w / 2) / mask.width) * w);
      const cy = Math.floor(((bounds!.y + bounds!.h / 2) / mask.height) * h);
      for (let y = Math.max(0, cy - 2); y <= Math.min(h - 1, cy + 2); y += 1) {
        for (let x = Math.max(0, cx - 2); x <= Math.min(w - 1, cx + 2); x += 1) lit[y * w + x] = 1;
      }
    }
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const at = y * w + x;
        if (lit[at] !== 1) continue;
        const inside = x > 0 && x < w - 1 && y > 0 && y < h - 1
          && lit[at - 1] === 1 && lit[at + 1] === 1 && lit[at - w] === 1 && lit[at + w] === 1;
        if (!inside) out.set([red, green, blue, 255], at * 4);
      }
    }
  }
  context.putImageData(image, 0, 0);
}

function estimateSelectionCoverage(selection: Selection): number {
  if (!selection.bounds || selection.width <= 0 || selection.height <= 0) return 0;
  const sampleW = Math.min(selection.width, 96);
  const sampleH = Math.min(selection.height, 72);
  let sum = 0;
  for (let py = 0; py < sampleH; py += 1) {
    const sy = Math.min(selection.height - 1, Math.floor(((py + 0.5) * selection.height) / sampleH));
    const row = sy * selection.width;
    for (let px = 0; px < sampleW; px += 1) {
      const sx = Math.min(selection.width - 1, Math.floor(((px + 0.5) * selection.width) / sampleW));
      sum += selection.data[row + sx] ?? 0;
    }
  }
  return sum / (sampleW * sampleH);
}

function MatchPreview({ height, match, onPick, photo, width }: {
  height: number;
  match: Selection | null;
  /** A press or drag here, in document pixels; `press` is null while it drags. */
  onPick?: (x: number, y: number, press: PickModifiers | null) => void;
  photo: PixelBuffer | null;
  width: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fallbackScale = Math.min(1, 640 / Math.max(width, height));
  const canvasW = photo?.width ?? Math.max(1, Math.round(width * fallbackScale));
  const canvasH = photo?.height ?? Math.max(1, Math.round(height * fallbackScale));
  useLayoutEffect(() => {
    if (canvasRef.current) paintMatchPreview(canvasRef.current, photo, match);
  }, [canvasH, canvasW, match, photo]);
  const pick = (event: PointerEvent<HTMLCanvasElement>, press: PickModifiers | null) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * width;
    const y = ((event.clientY - box.top) / box.height) * height;
    if (x >= 0 && y >= 0 && x < width && y < height) onPick?.(x, y, press);
  };
  return (
    <canvas
      aria-label={COPY.previewAria}
      className="block"
      data-color-range-preview-photo=""
      height={canvasH}
      // Keeps focus, and any number being typed, where it is.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pick(event, event);
      }}
      onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event, null); }}
      ref={canvasRef}
      role="img"
      style={{
        ...CHECKER_STYLE,
        aspectRatio: `${width} / ${height}`,
        cursor: canvasCursor('cursor-picker-tool', { tool: 'picker' }) ?? 'crosshair',
        width: `min(100%, calc(${WELL_HEIGHT} * ${width / height}))`,
      }}
      width={canvasW}
    />
  );
}

/**
 * Single-value adjustment row (docs/design/dialog-language.md "Adjustment sliders"):
 * label on the left, click-to-type inline DraftNumberInput on the right, and a
 * full-width kit Slider underneath. Preserves exact keyboard clamping and Enter commit.
 */
function SliderFieldRow({
  defaultValue,
  inputRef,
  label,
  max,
  onChange,
  unit,
  value,
}: {
  defaultValue: number;
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  max: number;
  onChange: (value: number) => void;
  unit?: string;
  value: number;
}) {
  // Why a typed number was moved into range; cleared by the next commit.
  const [notice, setNotice] = useState<string | null>(null);
  // The bubble shows while the slider is dragged or holds keyboard focus (and on hover, through CSS).
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!dragging) return undefined;
    const stop = () => setDragging(false);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [dragging]);
  const fraction = Math.min(1, Math.max(0, value / max));
  return (
    <div className="space-y-1" data-color-range-slider-row={label.toLowerCase()}>
      <div className="flex items-center justify-between gap-2">
        <span className={ROW_LABEL_CLASS}>{label}</span>
        <div className="flex items-center gap-1">
          <DraftNumberInput
            aria-label={label}
            className="selection:bg-action selection:text-on-action"
            inputRef={inputRef}
            label=""
            max={max}
            min={0}
            onClamp={(typed, committed) => setNotice(clampNoticeText(label, typed, committed, unit))}
            onCommit={(next) => { setNotice(null); onChange(next); }}
            value={value}
            flush={!unit}
            variant="inline"
          />
          {unit ? <span className="text-[11px] text-muted">{unit}</span> : null}
        </div>
      </div>
      <div
        className="group/bubble relative"
        onBlurCapture={() => setFocused(false)}
        onFocusCapture={() => setFocused(true)}
        onPointerDownCapture={() => setDragging(true)}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-full z-10 -translate-x-1/2 rounded bg-elevated px-1.5 py-0.5 text-[11px] leading-4 tabular-nums text-primary shadow-raised transition-opacity duration-150 ease-pro motion-reduce:transition-none group-hover/bubble:opacity-100 ${dragging || focused ? 'opacity-100' : 'opacity-0'}`}
          data-color-range-bubble={label.toLowerCase()}
          style={{ left: `calc(${(fraction * 100).toFixed(2)}% + ${((0.5 - fraction) * 14).toFixed(2)}px)` }}
        >
          {value}{unit ? ` ${unit}` : ''}
        </span>
        <Slider
          defaultValue={defaultValue}
          label={label}
          max={max}
          min={0}
          onChange={(next) => { setNotice(null); onChange(next); }}
          step={1}
          value={value}
          valueText={unit ? `${String(value)} ${unit}` : `${String(value)} of ${String(max)}`}
        />
      </div>
      <ClampNotice text={notice} />
    </div>
  );
}

/**
 * Select ▸ Color Range. Presentational only: ColorRangeDialogHost owns the
 * store-backed open state, live preview, and committed submit lifecycle.
 */
export function ColorRangeDialog({
  documentHeight,
  documentName = null,
  documentWidth,
  onOpenChange,
  onPickAsChange,
  onPickColor,
  onSettingsChange,
  onShowOverlayChange,
  onSubmit,
  open,
  photo = null,
  pickAs = 'new',
  previewBounds,
  previewReady = false,
  previewSelection = null,
  settings,
  showOverlay,
  submitError = null,
  submitting = false,
  untouched = false,
}: {
  documentHeight: number | null;
  documentName?: string | null;
  documentWidth: number | null;
  onOpenChange: (open: boolean) => void;
  onPickAsChange?: (as: ColorPickKind) => void;
  /** Take a color from this point of the photo, in document pixels. */
  onPickColor?: (x: number, y: number, press: PickModifiers | null) => void;
  onSettingsChange: (patch: Partial<ColorRangeSettings>) => void;
  onShowOverlayChange?: (show: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  /** A small copy of the photo as shown, for the preview. */
  photo?: PixelBuffer | null;
  pickAs?: ColorPickKind;
  previewBounds: SelectionBounds | null;
  previewReady?: boolean;
  previewSelection?: Selection | null;
  settings: ColorRangeSettings;
  showOverlay?: boolean;
  submitError?: string | null;
  /** A submit is computing; the action refuses presses until it settles. */
  submitting?: boolean;
  /** No result has come back for anything the person set, so an empty match is a start, not a failure. */
  untouched?: boolean;
}) {
  const sheetStyle = usePhotoSheetStyle(open);
  const formId = useId();
  const reasonId = useId();
  const thresholdInputRef = useRef<HTMLInputElement>(null);
  const [uncontrolledShowOverlay, setUncontrolledShowOverlay] = useState(true);
  const effectiveShowOverlay = showOverlay ?? uncontrolledShowOverlay;
  const toggleShowOverlay = () => {
    const next = !effectiveShowOverlay;
    if (showOverlay === undefined) {
      setUncontrolledShowOverlay(next);
    }
    onShowOverlayChange?.(next);
  };
  const noDocument = documentWidth === null;
  const effectiveBounds = previewSelection?.bounds ?? previewBounds;

  const estimatedCoverage = useMemo(
    () => (previewSelection?.bounds ? estimateSelectionCoverage(previewSelection) : null),
    [previewSelection],
  );

  const canvasW = previewSelection?.width ?? documentWidth;
  const canvasH = previewSelection?.height ?? documentHeight;
  const sizeLabel = documentWidth !== null && documentHeight !== null
    ? dimensionText(documentWidth, documentHeight, '')
    : null;
  const subtitle = noDocument
    ? 'Across all visible layers'
    : [documentName?.trim() || null, sizeLabel, 'all visible layers'].filter(Boolean).join(' · ');

  const isFullCanvas = Boolean(
    effectiveBounds
    && canvasW
    && canvasH
    && effectiveBounds.x === 0
    && effectiveBounds.y === 0
    && effectiveBounds.w === canvasW
    && effectiveBounds.h === canvasH
    && (estimatedCoverage === null || estimatedCoverage >= 0.995),
  );

  let previewHeadline: string;
  let previewDetail: string | null = null;

  if (noDocument) {
    previewHeadline = 'No photo open';
  } else if (effectiveBounds) {
    if (isFullCanvas) {
      previewHeadline = 'Full canvas matched';
    } else if (estimatedCoverage !== null) {
      previewHeadline = estimatedCoverage < 0.005 ? '< 1% of canvas' : `${percentText(estimatedCoverage)} of canvas`;
    } else {
      previewHeadline = 'Matched area';
    }
    previewDetail = dimensionText(effectiveBounds.w, effectiveBounds.h);
  } else if (previewReady && !untouched) {
    previewHeadline = COPY.noMatch;
    previewDetail = COPY.noMatchDetail;
  } else {
    previewHeadline = COPY.pick;
  }
  const asksForColor = previewHeadline === COPY.pick;

  const actionDisabled = noDocument || submitting;
  const disabledReason = actionDisabled ? (submitting ? COPY.selecting : COPY.noDocumentReason) : null;

  const footer = (
    <>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={() => onOpenChange(false)}
        type="button"
      >
        Cancel
      </button>
      <button
        aria-describedby={disabledReason ? reasonId : undefined}
        aria-disabled={disabledReason ? 'true' : undefined}
        className={disabledReason ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
        data-dialog-form-submit=""
        form={formId}
        onClick={disabledReason ? (event) => event.preventDefault() : undefined}
        title={disabledReason ?? undefined}
        type="submit"
      >
        {COPY.action}
      </button>
      {disabledReason ? (
        <span className="sr-only" id={reasonId}>
          {disabledReason}
        </span>
      ) : null}
    </>
  );

  return (
    <Dialog
      footer={footer}
      icon={Pipette}
      initialFocusRef={thresholdInputRef}
      onOpenChange={onOpenChange}
      open={open}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      subtitle={subtitle}
      surfaceStyle={sheetStyle}
      surfaceWidthClass="w-[min(340px,calc(100vw-24px))]"
      title={COPY.title}
      tone="tool"
    >
      <form
        className="-mb-1 -mt-2 space-y-2.5"
        id={formId}
        // The fields clamp on commit themselves; the browser's step check would refuse a fractional Threshold or
        // Feather (typed or Alt fine-stepped) and silently block Select Colors.
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          // The action stays focusable while unavailable, so refuse here too.
          if (!noDocument && !submitting) onSubmit();
        }}
      >
        {/* Keeps DraftNumberInput's Enter-to-submit and out-of-range clamp interception active with a pinned footer. */}
        <button aria-hidden="true" className="hidden" data-dialog-form-submit="" tabIndex={-1} type="submit" />

        <section aria-label="Matched pixels preview" className="space-y-2" data-color-range-preview="">
          <div className="relative flex items-center justify-center overflow-hidden rounded bg-inset" style={{ height: WELL_HEIGHT }}>
            {canvasW && canvasH ? (
              <MatchPreview
                height={canvasH}
                match={effectiveShowOverlay ? previewSelection : null}
                onPick={onPickColor}
                photo={photo}
                width={canvasW}
              />
            ) : null}
            <Tooltip content={effectiveShowOverlay ? 'Hide the match' : 'Show the match'} side="top">
              <button
                aria-label="Selection overlay"
                aria-pressed={effectiveShowOverlay}
                className={OVERLAY_TOGGLE_CLASS}
                data-color-range-overlay-toggle=""
                onClick={toggleShowOverlay}
                type="button"
              >
                {effectiveShowOverlay ? <Eye aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} /> : <EyeOff aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />}
              </button>
            </Tooltip>
          </div>
          <p className="flex min-h-4 flex-wrap items-baseline justify-between gap-x-2 text-[12px] leading-4 tabular-nums text-secondary" role="status">
            <span className={asksForColor ? undefined : 'font-medium text-primary'}>{previewHeadline}</span>
            {previewDetail ? <span className={effectiveBounds ? undefined : 'basis-full'}>{previewDetail}</span> : null}
          </p>
        </section>

        <div className="space-y-1.5">
          <div className={ROW_CLASS}>
            <span className={ROW_LABEL_CLASS}>{COPY.reference}</span>
            <div className="flex items-center gap-1.5">
              <ColorSwatch
                hideLabel
                label={COPY.referenceAria}
                onChange={(color) => onSettingsChange({ color })}
                value={settings.color}
              />
              {settings.samples?.length ? (
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                  {settings.samples.map(({ color, take }, index) => (
                    <Tooltip content={color.toUpperCase()} detail="Click to remove" key={index} side="top">
                      <button
                        aria-label={take ? COPY.sampleTaken(color) : COPY.sampleAdded(color)}
                        className={SAMPLE_CLASS}
                        onClick={() => onSettingsChange({ samples: settings.samples!.filter((_, at) => at !== index) })}
                        style={{ backgroundColor: color }}
                        type="button"
                      >
                        {take ? <span className="grid h-3 w-3 place-items-center rounded-full bg-elevated text-primary"><Minus aria-hidden="true" className="h-2.5 w-2.5" strokeWidth={2.5} /></span> : null}
                      </button>
                    </Tooltip>
                  ))}
                </span>
              ) : <span className="numeric min-w-0 flex-1 text-[12px] uppercase tabular-nums text-secondary">{settings.color}</span>}
              <ToggleGroup
                coarse="floor"
                items={[
                  { detail: COPY.pickNewDetail, icon: <Pipette aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true, label: COPY.pickNew, value: 'new' },
                  { detail: COPY.pickAddDetail, icon: <Plus aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true, label: COPY.pickAdd, value: 'add' },
                  { detail: COPY.pickTakeDetail(altKeyLabel()), icon: <Minus aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true, label: COPY.pickTake, value: 'take' },
                ]}
                label={COPY.pickAs}
                onValueChange={(value) => onPickAsChange?.(value as ColorPickKind)}
                value={pickAs}
              />
            </div>
          </div>
          <div className={ROW_CLASS}>
            <span className={ROW_LABEL_CLASS}>{COPY.selectBy}</span>
            <Select
              className="w-full"
              label={COPY.selectByAria}
              onChange={(value) => onSettingsChange({ criterion: value as SelectCriterion })}
              options={COLOR_RANGE_CRITERION_OPTIONS.map((option) => ({ ...option }))}
              value={settings.criterion}
            />
          </div>
          <SliderFieldRow
            defaultValue={DEFAULT_COLOR_RANGE_SETTINGS.threshold}
            inputRef={thresholdInputRef}
            label={COPY.threshold}
            max={255}
            onChange={(threshold) => onSettingsChange({ threshold })}
            value={settings.threshold}
          />
          <SliderFieldRow
            defaultValue={DEFAULT_COLOR_RANGE_SETTINGS.feather}
            label={COPY.feather}
            max={256}
            onChange={(feather) => onSettingsChange({ feather })}
            unit={COPY.pixelsUnit}
            value={settings.feather}
          />
          <div className={ROW_CLASS}>
            <span className={ROW_LABEL_CLASS}>{COPY.edge}</span>
            <div className="justify-self-end">
              <ToggleGroup
                coarse="floor"
                items={[
                  { ariaLabel: COPY.edgeSmoothAria, label: COPY.edgeSmooth, value: 'on' },
                  { ariaLabel: COPY.edgeHardAria, label: COPY.edgeHard, value: 'off' },
                ]}
                label={COPY.edgeAria}
                onValueChange={(value) => onSettingsChange({ antialias: value === 'on' })}
                value={settings.antialias ? 'on' : 'off'}
              />
            </div>
          </div>
        </div>

        {/* No visible label: the same four words head the options row of every selection tool. */}
        <div className="flex flex-col">
          <ToggleGroup
            coarse="floor"
            items={COLOR_RANGE_MODE_OPTIONS.map((option) => ({
              ariaLabel: COPY.combineItemAria(option.label), label: option.label, value: option.value,
            }))}
            label={COPY.combineAria}
            onValueChange={(value) => onSettingsChange({ mode: value as SelectionCombineMode })}
            value={settings.mode}
          />
          {settings.mode === 'replace' ? null : (
            <p className="mt-1 text-[11px] leading-4 text-secondary" data-color-range-combine-hint="">
              {COMBINE_MODE_HINT[settings.mode]}
            </p>
          )}
        </div>

        {submitError ? (
          <div
            className="flex items-start gap-2 rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary"
            role="alert"
          >
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
            <p className="min-w-0 flex-1">{submitError}</p>
          </div>
        ) : null}

        {submitting ? (
          <p className="text-right text-[11px] text-muted" role="status">
            {COPY.selecting}
          </p>
        ) : noDocument ? (
          <p className="text-right text-[11px] text-muted" data-color-range-disabled-reason="">
            {COPY.noDocumentReason}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
