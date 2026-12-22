import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react';

import { Eye, EyeOff, Pipette, SquareDashed, SquareMinus, SquarePlus, TriangleAlert, type LucideIcon } from 'lucide-react';

import {
  COLOR_RANGE_CRITERION_OPTIONS,
  COLOR_RANGE_MODE_OPTIONS,
  type ColorRangeSettings,
} from '@/lib/color/colorRange';
import { dimensionText, percentText } from '@/lib/shell/copyFormat';
import type { Selection, SelectionBounds, SelectionCombineMode } from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import { ColorSwatch, Dialog, DraftNumberInput, Select, Slider, ToggleGroup, Tooltip } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, type DialogFact } from '@/ui/primitives/dialogParts';

import { COLOR_RANGE_COPY as COPY } from './colorRangeDialogCopy';
import { selectionPreviewInk } from './selectionPreviewInk';

const ROW_CLASS = 'grid grid-cols-[84px_minmax(0,1fr)] items-center gap-x-3';
const ROW_LABEL_CLASS = 'text-[12px] text-secondary';

const PREVIEW_W = 144;
const PREVIEW_H = 108;

const CHECKER_STYLE: CSSProperties = {
  backgroundColor: 'var(--bg-inset)',
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '10px 10px',
};

// What each combine mode does, shown under the segments (a Tooltip on a ToggleGroup item overwrites its data-state, which loses the selected look). The dialog has no pointer sampling, so no Shift/Alt hints.
const COMBINE_MODE_HINT: Record<string, { Icon: LucideIcon | null; hint: string }> = {
  replace: { Icon: SquareDashed, hint: 'New: replace the current selection with the match' },
  add: { Icon: SquarePlus, hint: 'Add: join the match to the current selection' },
  subtract: { Icon: SquareMinus, hint: 'Subtract: remove the match from the current selection' },
  intersect: { Icon: null, hint: 'Intersect: keep only where the match overlaps the current selection' },
};

const WELL_CLASS = 'flex h-[54px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded bg-inset';
const OVERLAY_TOGGLE_CLASS =
  'focus-ring inline-flex h-6 w-6 items-center justify-center rounded bg-control-fill text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-pressed:text-primary motion-reduce:transition-none [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';

const SUBMIT_REASON_CLASS =
  'aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

/** Two overlapping squares, on the lucide grid (24 viewBox, 1.75 stroke, round caps). */
function IntersectIcon() {
  return (
    <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} viewBox="0 0 24 24">
      <rect height="12" rx="2" width="12" x="3" y="3" />
      <rect height="12" rx="2" width="12" x="9" y="9" />
    </svg>
  );
}

function fitRect(sourceW: number, sourceH: number, boxW: number, boxH: number) {
  const safeW = Math.max(1, sourceW);
  const safeH = Math.max(1, sourceH);
  const scale = Math.min(boxW / safeW, boxH / safeH);
  const w = Math.max(1, Math.round(safeW * scale));
  const h = Math.max(1, Math.round(safeH * scale));
  const x = Math.floor((boxW - w) / 2);
  const y = Math.floor((boxH - h) / 2);
  return { x, y, w, h };
}

/**
 * Downsamples the in-memory Selection coverage mask into a 144×108 data URL
 * without allocating a full-size canvas or starting any worker call.
 */
function renderMatchPreviewDataUrl(selection: Selection | null): string | null {
  if (!selection?.bounds || selection.width <= 0 || selection.height <= 0) return null;
  if (typeof globalThis.document === 'undefined' || typeof ImageData === 'undefined') return null;

  let canvas: HTMLCanvasElement;
  let context: CanvasRenderingContext2D | null;
  try {
    canvas = globalThis.document.createElement('canvas');
    canvas.width = PREVIEW_W;
    canvas.height = PREVIEW_H;
    context = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!context) return null;

  const { width: sourceW, height: sourceH, data: mask, bounds } = selection;
  const rect = fitRect(sourceW, sourceH, PREVIEW_W, PREVIEW_H);
  const image = context.createImageData(PREVIEW_W, PREVIEW_H);
  const out = image.data;
  const alphaGrid = new Uint8Array(rect.w * rect.h);
  const [red, green, blue] = selectionPreviewInk();
  let litCount = 0;

  for (let py = 0; py < rect.h; py += 1) {
    const sy = Math.min(sourceH - 1, Math.floor(((py + 0.5) * sourceH) / rect.h));
    const row = sy * sourceW;
    for (let px = 0; px < rect.w; px += 1) {
      const sx = Math.min(sourceW - 1, Math.floor(((px + 0.5) * sourceW) / rect.w));
      const cov = mask[row + sx] ?? 0;
      if (cov >= 0.5) alphaGrid[py * rect.w + px] = 1;
      if (cov <= 0.01) continue;
      litCount += 1;
      const offset = ((rect.y + py) * PREVIEW_W + (rect.x + px)) * 4;
      out[offset] = red;
      out[offset + 1] = green;
      out[offset + 2] = blue;
      out[offset + 3] = Math.round(cov * 155);
    }
  }

  for (let py = 0; py < rect.h; py += 1) {
    for (let px = 0; px < rect.w; px += 1) {
      const idx = py * rect.w + px;
      if (alphaGrid[idx] !== 1) continue;
      const onEdge =
        px === 0
        || py === 0
        || px === rect.w - 1
        || py === rect.h - 1
        || alphaGrid[idx - 1] === 0
        || alphaGrid[idx + 1] === 0
        || alphaGrid[idx - rect.w] === 0
        || alphaGrid[idx + rect.w] === 0;
      if (!onEdge) continue;
      const offset = ((rect.y + py) * PREVIEW_W + (rect.x + px)) * 4;
      out[offset] = red;
      out[offset + 1] = green;
      out[offset + 2] = blue;
      out[offset + 3] = 235;
    }
  }

  // Tiny matches (a few pixels on a large photo) can fall between point samples:
  // mark the matched bounds center so the preview never appears falsely blank.
  if (litCount === 0) {
    const cx = rect.x + Math.min(rect.w - 1, Math.max(0, Math.round(((bounds.x + bounds.w * 0.5) / sourceW) * rect.w)));
    const cy = rect.y + Math.min(rect.h - 1, Math.max(0, Math.round(((bounds.y + bounds.h * 0.5) / sourceH) * rect.h)));
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= PREVIEW_W || y >= PREVIEW_H) continue;
        const offset = (y * PREVIEW_W + x) * 4;
        out[offset] = red;
        out[offset + 1] = green;
        out[offset + 2] = blue;
        out[offset + 3] = 235;
      }
    }
  }

  context.putImageData(image, 0, 0);
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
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

function MatchPreviewThumb({
  bounds,
  canvasHeight,
  canvasWidth,
  dataUrl,
  overlay = true,
}: {
  bounds: SelectionBounds | null;
  canvasHeight: number | null;
  canvasWidth: number | null;
  dataUrl: string | null;
  /** False hides the selection tint and shows the bare checkerboard well. */
  overlay?: boolean;
}) {
  if (dataUrl) {
    return (
      <div
        className={WELL_CLASS}
        data-color-range-preview-thumb="canvas"
        style={CHECKER_STYLE}
      >
        <img alt="Preview of matched pixels" className={`block h-full w-full object-contain transition-opacity duration-150 ease-pro motion-reduce:transition-none ${overlay ? 'opacity-100' : 'opacity-0'}`} data-color-range-overlay={overlay ? 'on' : 'off'} draggable={false} src={dataUrl} />
      </div>
    );
  }

  if (bounds && canvasWidth && canvasHeight && canvasWidth > 0 && canvasHeight > 0) {
    const rect = fitRect(canvasWidth, canvasHeight, 72, 54);
    const sx = rect.x + (bounds.x / canvasWidth) * rect.w;
    const sy = rect.y + (bounds.y / canvasHeight) * rect.h;
    const sw = Math.max(2, (bounds.w / canvasWidth) * rect.w);
    const sh = Math.max(2, (bounds.h / canvasHeight) * rect.h);

    return (
      <div
        className={WELL_CLASS}
        data-color-range-preview-thumb="svg"
        style={CHECKER_STYLE}
      >
        <svg aria-label="Preview of matched region" className="block h-full w-full" role="img" viewBox="0 0 72 54">
          <rect
            fill="none"
            height={Math.max(1, rect.h - 1)}
            stroke="var(--hairline)"
            strokeWidth={1}
            width={Math.max(1, rect.w - 1)}
            x={rect.x + 0.5}
            y={rect.y + 0.5}
          />
          <rect
            data-color-range-overlay={overlay ? 'on' : 'off'}
            fill="var(--accent)"
            fillOpacity={overlay ? 0.45 : 0}
            height={sh}
            stroke="var(--accent)"
            strokeOpacity={overlay ? 1 : 0}
            strokeWidth={1}
            width={sw}
            x={sx}
            y={sy}
          />
        </svg>
      </div>
    );
  }

  return (
    <div
      className={`${WELL_CLASS} text-muted`}
      data-color-range-preview-thumb="empty"
      style={CHECKER_STYLE}
    >
      <Pipette aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
    </div>
  );
}

/**
 * Single-value adjustment row (docs/design/dialog-language.md "Adjustment sliders"):
 * label on the left, click-to-type inline DraftNumberInput on the right, and a
 * full-width kit Slider underneath. Preserves exact keyboard clamping and Enter commit.
 */
function SliderFieldRow({
  inputRef,
  label,
  max,
  onChange,
  unit,
  value,
}: {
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
          className={`pointer-events-none absolute bottom-full z-10 -translate-x-1/2 rounded bg-elevated px-1.5 py-0.5 text-[11px] leading-4 tabular-nums text-primary shadow-[0_1px_4px_rgba(0,0,0,0.25)] transition-opacity duration-150 ease-pro motion-reduce:transition-none group-hover/bubble:opacity-100 ${dragging || focused ? 'opacity-100' : 'opacity-0'}`}
          data-color-range-bubble={label.toLowerCase()}
          style={{ left: `calc(${(fraction * 100).toFixed(2)}% + ${((0.5 - fraction) * 14).toFixed(2)}px)` }}
        >
          {value}{unit ? ` ${unit}` : ''}
        </span>
        <Slider
          label={label}
          max={max}
          min={0}
          onChange={(next) => { setNotice(null); onChange(next); }}
          step={1}
          value={value}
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
  onSettingsChange,
  onShowOverlayChange,
  onSubmit,
  open,
  previewBounds,
  previewReady = false,
  previewSelection = null,
  settings,
  showOverlay,
  submitError = null,
  submitting = false,
}: {
  documentHeight: number | null;
  documentName?: string | null;
  documentWidth: number | null;
  onOpenChange: (open: boolean) => void;
  onSettingsChange: (patch: Partial<ColorRangeSettings>) => void;
  onShowOverlayChange?: (show: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  previewBounds: SelectionBounds | null;
  previewReady?: boolean;
  previewSelection?: Selection | null;
  settings: ColorRangeSettings;
  showOverlay?: boolean;
  submitError?: string | null;
  /** A submit is computing; the action refuses presses until it settles. */
  submitting?: boolean;
}) {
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

  const previewDataUrl = useMemo(
    () => renderMatchPreviewDataUrl(previewSelection),
    [previewSelection],
  );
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
  let previewDetail: string;
  let previewOrigin: string | null = null;

  if (noDocument) {
    previewHeadline = 'No photo open';
    previewDetail = 'Open a photo to preview matched pixels.';
  } else if (effectiveBounds) {
    if (isFullCanvas) {
      previewHeadline = 'Full canvas matched';
    } else if (estimatedCoverage !== null) {
      previewHeadline = estimatedCoverage < 0.005 ? '< 1% of canvas' : `${percentText(estimatedCoverage)} of canvas`;
    } else if (canvasW && canvasH && canvasW > 0 && canvasH > 0) {
      const ratio = (effectiveBounds.w * effectiveBounds.h) / (canvasW * canvasH);
      previewHeadline = ratio < 0.005 ? '< 1% bounds area' : `${percentText(ratio)} bounds area`;
    } else {
      previewHeadline = 'Matched region';
    }
    previewDetail = dimensionText(effectiveBounds.w, effectiveBounds.h);
    previewOrigin = `At (${effectiveBounds.x.toString()}, ${effectiveBounds.y.toString()})`;
  } else if (previewReady) {
    previewHeadline = 'No matching pixels';
    previewDetail = 'Raise Threshold or choose another color.';
  } else {
    previewHeadline = 'Match preview';
    previewDetail = 'Updates as you adjust color or range.';
  }

  const criterionLabel = COLOR_RANGE_CRITERION_OPTIONS.find((o) => o.value === settings.criterion)?.label ?? settings.criterion;
  const detailFacts: DialogFact[] = [
    { label: 'Sampled layers', tone: 'muted', value: 'All visible' },
    { label: 'Criterion', tone: 'muted', value: criterionLabel },
    {
      label: 'Matched bounds',
      tone: effectiveBounds ? 'success' : 'muted',
      value: effectiveBounds
        ? `${dimensionText(effectiveBounds.w, effectiveBounds.h)} at (${effectiveBounds.x.toString()}, ${effectiveBounds.y.toString()})`
        : previewReady ? 'None' : 'Pending',
    },
  ];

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
      subtitle={subtitle}
      title={COPY.title}
      tone="tool"
    >
      <form
        className="space-y-3.5"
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

        <section
          aria-label="Matched pixels preview"
          className="flex items-center gap-3 rounded-floating bg-control-fill p-3"
          data-color-range-preview=""
        >
          <MatchPreviewThumb
            bounds={effectiveBounds}
            canvasHeight={canvasH}
            canvasWidth={canvasW}
            dataUrl={previewDataUrl}
            overlay={effectiveShowOverlay}
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="break-words text-[13px] font-medium leading-4 tabular-nums text-primary">{previewHeadline}</p>
            <p className="break-words text-[12px] leading-4 tabular-nums text-secondary">{previewDetail}</p>
            {previewOrigin ? (
              <p className="break-words text-[11px] leading-4 tabular-nums text-muted">{previewOrigin}</p>
            ) : null}
          </div>
          <Tooltip content={effectiveShowOverlay ? 'Hide the selection overlay' : 'Show the selection overlay'} side="top">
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
        </section>

        <div className="space-y-2.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Match</div>
          <div className="space-y-2">
            <div className={ROW_CLASS}>
              <span className={ROW_LABEL_CLASS}>{COPY.reference}</span>
              <div className="flex items-center gap-2">
                <ColorSwatch
                  hideLabel
                  label={COPY.referenceAria}
                  onChange={(color) => onSettingsChange({ color })}
                  value={settings.color}
                />
                <span className="numeric text-[12px] uppercase tabular-nums text-secondary">{settings.color}</span>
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
          </div>

          <div className="space-y-2 pt-0.5">
            <SliderFieldRow
              inputRef={thresholdInputRef}
              label={COPY.threshold}
              max={255}
              onChange={(threshold) => onSettingsChange({ threshold })}
              value={settings.threshold}
            />
            <SliderFieldRow
              label={COPY.feather}
              max={256}
              onChange={(feather) => onSettingsChange({ feather })}
              unit={COPY.pixelsUnit}
              value={settings.feather}
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Selection</div>
          <div className="space-y-2">
            <div className={ROW_CLASS}>
              <span className={ROW_LABEL_CLASS}>{COPY.combine}</span>
              <div className="justify-self-start">
                <ToggleGroup
                  coarse="floor"
                  items={COLOR_RANGE_MODE_OPTIONS.map((option) => {
                    const meta = COMBINE_MODE_HINT[option.value];
                    return {
                      ariaLabel: COPY.combineItemAria(option.label),
                      icon: meta?.Icon ? <meta.Icon aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} /> : <IntersectIcon />,
                      label: option.label,
                      value: option.value,
                    };
                  })}
                  label={COPY.combineAria}
                  onValueChange={(value) => onSettingsChange({ mode: value as SelectionCombineMode })}
                  value={settings.mode}
                />
                <p className="mt-1 text-[11px] leading-4 text-muted" data-color-range-combine-hint="">
                  {COMBINE_MODE_HINT[settings.mode]?.hint}
                </p>
              </div>
            </div>
            <div className={ROW_CLASS}>
              <span className={ROW_LABEL_CLASS}>{COPY.edge}</span>
              <div className="justify-self-start">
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
        </div>

        <DialogDetails summary="Details">
          <div className="space-y-2">
            <DialogChecklist facts={detailFacts} label="Color range match details" />
            <p className="px-1 text-[11px] leading-4 text-muted">{COPY.description}</p>
          </div>
        </DialogDetails>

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
