import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { Crop, Link2, Scaling, Sparkles, TriangleAlert, Unlink2 } from 'lucide-react';

import { formatBytes, formatDpi } from '@/lib/document/documentStats';
import { arrowText, dimensionText, numberText } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, DraftNumberInput, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_RESET_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogDetails,
} from '@/ui/primitives/dialogParts';
import type { CanvasAnchor } from '@/model/EditorValueTypes';

import {
  ANCHOR_FACTORS,
  anchorAfterKey,
  canvasEdgeLines,
  displayInUnit,
  pixelsPerUnit,
  readSizeEntry,
  resampleSentence,
  SIZE_UNIT_NAMES,
  type SizeSource,
  type SizeUnit,
} from './sizeDialogModel';

const canvasAnchorOptions: Array<{ value: CanvasAnchor; label: string }> = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top', label: 'Top' },
  { value: 'top-right', label: 'Top right' },
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'bottom-right', label: 'Bottom right' },
];

const SIZE_UNIT_ITEMS = [
  { ariaLabel: 'Pixels', label: 'px', value: 'px' },
  { ariaLabel: 'Percent', label: '%', value: '%' },
  { ariaLabel: 'Inches', label: 'in', value: 'in' },
];

const DIALOG_SUBMIT_REASON_CLASS =
  'aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

const UNCHANGED_REASON = 'Change the width or height first.';

interface SizeSummaryFact {
  label: string;
  tone: 'muted' | 'warn';
  value?: string;
}

function formatSizeTransition(part: string): string {
  // canvasResizeSummary / imageScaleSummary repeat "px" on both sides;
  // keep a single trailing unit when both dimensions are in pixels.
  return part.replace(/\s+px(\s*→\s*.+\s+px)$/u, '$1');
}

function buildSizeSummaryFacts(sizeHint: string): SizeSummaryFact[] {
  const parts = sizeHint.split(' · ').map((part) => part.trim()).filter(Boolean);
  const shrinking = parts.some((part) => /-\d+\s*[WH]/u.test(part));

  return parts.map((part): SizeSummaryFact => {
    if (part.includes('→')) {
      return {
        label: 'Size',
        tone: shrinking ? 'warn' : 'muted',
        value: formatSizeTransition(part),
      };
    }

    if (/^[+-]?\d+\s*W,\s*[+-]?\d+\s*H$/u.test(part) || part === 'Delta unknown') {
      return {
        label: shrinking ? 'Crops canvas' : 'Change',
        tone: shrinking ? 'warn' : 'muted',
        value: part,
      };
    }

    if (part.startsWith('Anchor ')) {
      return {
        label: 'Anchor',
        tone: 'muted',
        value: part.slice('Anchor '.length),
      };
    }

    if (part.includes('%') || part === 'Scale unknown') {
      return {
        label: 'Scale',
        tone: 'muted',
        // One figure when both sides scale alike.
        value: part.replace(/^(\S+) × \1$/u, '$1'),
      };
    }

    if (part === 'Locked ratio' || part === 'Free ratio') {
      return {
        label: 'Proportions',
        tone: 'muted',
        value: part,
      };
    }

    return {
      label: part,
      tone: 'muted',
    };
  });
}

/** Bytes of the flat 8-bit picture: what the size costs before a file format compresses it. */
function uncompressedText(width: number, height: number): string {
  return formatBytes(width * height * 4);
}

function sizeResultFacts(source: SizeSource, width: number, height: number): SizeSummaryFact[] {
  const before = uncompressedText(source.width, source.height);
  const after = uncompressedText(width, height);
  const dpi = Math.max(1, source.dpi);
  return [
    { label: 'Uncompressed', tone: 'muted', value: before === after ? after : arrowText(before, after) },
    {
      label: 'Print size',
      tone: 'muted',
      value: `${dimensionText(numberText(width / dpi), numberText(height / dpi), '')} in at ${formatDpi(source.dpi)} px/in`,
    },
  ];
}

function CanvasAnchorPreview({
  anchor,
  sourceHeight,
  sourceWidth,
  targetHeight,
  targetWidth,
}: {
  anchor: CanvasAnchor;
  sourceHeight: number;
  sourceWidth: number;
  targetHeight: number;
  targetWidth: number;
}) {
  const safeSourceW = Math.max(1, sourceWidth);
  const safeSourceH = Math.max(1, sourceHeight);
  const safeTargetW = Math.max(1, targetWidth);
  const safeTargetH = Math.max(1, targetHeight);
  const factors = ANCHOR_FACTORS[anchor];
  const anchorLabel = canvasAnchorOptions.find((option) => option.value === anchor)?.label ?? 'Center';

  const viewW = 92;
  const viewH = 64;
  const pad = 7;
  const unionW = Math.max(safeSourceW, safeTargetW);
  const unionH = Math.max(safeSourceH, safeTargetH);
  const scale = Math.min((viewW - pad * 2) / unionW, (viewH - pad * 2) / unionH);

  const srcW = Math.max(8, safeSourceW * scale);
  const srcH = Math.max(8, safeSourceH * scale);
  const tgtW = Math.max(8, safeTargetW * scale);
  const tgtH = Math.max(8, safeTargetH * scale);

  const outerW = Math.max(srcW, tgtW);
  const outerH = Math.max(srcH, tgtH);
  const outerX = (viewW - outerW) / 2;
  const outerY = (viewH - outerH) / 2;

  const srcX = outerX + (outerW - srcW) * factors.x;
  const srcY = outerY + (outerH - srcH) * factors.y;
  const tgtX = outerX + (outerW - tgtW) * factors.x;
  const tgtY = outerY + (outerH - tgtH) * factors.y;

  const crops = safeTargetW < safeSourceW || safeTargetH < safeSourceH;
  const expands = safeTargetW > safeSourceW || safeTargetH > safeSourceH;
  const edgeLines = canvasEdgeLines(
    { height: safeSourceH, width: safeSourceW }, { height: safeTargetH, width: safeTargetW }, anchor,
  );

  const anchorDotX = srcX + srcW * factors.x;
  const anchorDotY = srcY + srcH * factors.y;

  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-3 rounded-floating bg-control-fill px-3 py-2"
      data-canvas-anchor-preview="true"
    >
      <svg
        aria-hidden="true"
        className="h-16 w-[92px] shrink-0"
        viewBox={`0 0 ${viewW.toString()} ${viewH.toString()}`}
      >
        <rect
          fill={crops ? 'var(--warn-surface)' : 'var(--accent-surface)'}
          height={tgtH}
          rx={3}
          stroke={crops ? 'var(--warn)' : 'var(--accent)'}
          strokeDasharray={expands || crops ? '3 2' : undefined}
          strokeLinejoin="round"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          width={tgtW}
          x={tgtX}
          y={tgtY}
        />
        <rect
          fill="var(--bg-elevated)"
          fillOpacity={0.9}
          height={srcH}
          rx={2}
          stroke="var(--text-muted)"
          strokeLinejoin="round"
          strokeOpacity={0.7}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          width={srcW}
          x={srcX}
          y={srcY}
        />
        <circle
          cx={anchorDotX}
          cy={anchorDotY}
          fill={crops ? 'var(--warn)' : 'var(--accent)'}
          r={2.5}
          stroke="var(--bg-elevated)"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="break-words text-[12px] font-medium leading-4 text-primary">{anchorLabel}</div>
        {(edgeLines.length > 0 ? edgeLines : ['Current canvas size']).map((line) => {
          const cuts = line.startsWith('Cuts');
          return (
            <div className={`flex items-start gap-1 text-[11px] leading-4 ${cuts ? 'text-primary' : 'text-muted'}`} key={line}>
              {cuts ? <TriangleAlert aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0 text-warn" /> : null}
              <span className="min-w-0">{line}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface SizeOnlyDialogProps {
  actionLabel: string;
  anchor?: CanvasAnchor;
  aspectLocked?: boolean;
  height: number;
  onAnchorChange?: (anchor: CanvasAnchor) => void;
  onAspectLockedChange?: (locked: boolean) => void;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
  /** Puts the fields back to the document's own size. Absent, no Reset is drawn. */
  onReset?: () => void;
  onSubmit: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  /**
   * The change the dialog would make. Null while nothing changes: no line shows
   * and the action is off. Absent (no document): no line, action unchanged.
   */
  sizeHint?: string | null;
  summaryLabel?: string;
  title: string;
  width: number;
}

export function SizeOnlyDialog({
  actionLabel,
  anchor,
  aspectLocked,
  height,
  onAnchorChange,
  onAspectLockedChange,
  onHeightChange,
  onOpenChange,
  onReset,
  onSubmit,
  onWidthChange,
  open,
  sizeHint,
  summaryLabel = 'Result',
  title,
  width,
}: SizeOnlyDialogProps) {
  const formId = useId();
  const reasonId = useId();
  const widthInputRef = useRef<HTMLInputElement>(null);
  const anchorPadRef = useRef<HTMLDivElement>(null);
  const liveDocument = useEditorStore((state) => state.document);
  const deviceMaxPx = useEditorStore((state) => state.resourceBridge?.maxTextureSize);
  // Every visit opens in pixels, so "1200 Enter" always means 1200 px.
  const [unit, setUnit] = useState<SizeUnit>('px');
  if (!open && unit !== 'px') setUnit('px');
  // MenuBar passes null exactly when the fields hold the document's own size;
  // applying then only added an empty history row. Undefined (no document)
  // leaves the action as it was.
  const unchanged = sizeHint === null;
  const disabledReason = unchanged ? UNCHANGED_REASON : null;
  const isCanvas = Boolean(anchor && onAnchorChange);
  const isContentAware = !isCanvas && title.toLowerCase().includes('content-aware');
  const headerIcon = isCanvas ? Crop : isContentAware ? Sparkles : Scaling;
  const subtitle = liveDocument
    ? `${liveDocument.name.trim() || 'Untitled'} · ${dimensionText(liveDocument.width, liveDocument.height)}`
    : isCanvas
      ? 'Resize canvas bounds around your layers'
      : isContentAware
        ? 'Resize while preserving key subjects'
        : 'Scale image dimensions';
  const summaryFacts = sizeHint ? buildSizeSummaryFacts(sizeHint).filter((fact) =>
    // The pad and its preview already say these for a canvas, edge by edge.
    !(isCanvas && ['Anchor', 'Change', 'Crops canvas'].includes(fact.label))) : [];
  if (sizeHint && liveDocument) summaryFacts.push(...sizeResultFacts(liveDocument, width, height));
  const note = !sizeHint || !liveDocument || isCanvas ? null
    : isContentAware
      ? (liveDocument.layers.length > 1 ? 'Combines all layers into one.' : null)
      : resampleSentence(liveDocument, { height, width });

  const atStart = unchanged && (anchor === undefined || anchor === 'center');
  // Remounts the size fields on Reset, so a clamp reason about the discarded size goes with it.
  const [resetCount, setResetCount] = useState(0);

  const footer = (
    <>
      {onReset ? (
        <button
          aria-disabled={atStart || undefined}
          className={DIALOG_RESET_BUTTON_CLASS}
          onClick={() => {
            if (atStart) return;
            setResetCount((count) => count + 1);
            onReset();
          }}
          type="button"
        >
          Reset
        </button>
      ) : null}
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={() => onOpenChange(false)}
        type="button"
      >
        Cancel
      </button>
      {/* One element in both states, so focus survives the action turning on. */}
      <button
        aria-describedby={disabledReason ? reasonId : undefined}
        aria-disabled={disabledReason ? 'true' : undefined}
        className={
          disabledReason
            ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`
            : DIALOG_SUBMIT_BUTTON_CLASS
        }
        form={formId}
        onClick={disabledReason ? (event) => event.preventDefault() : undefined}
        title={disabledReason ?? undefined}
        type="submit"
      >
        {actionLabel}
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
      icon={headerIcon}
      initialFocusRef={widthInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      title={title}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (unchanged) return;
          onSubmit();
        }}
      >
        {/* Keeps DraftNumberInput Enter-to-submit wired while the visible submit lives in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Dimensions</div>
            {liveDocument ? (
              <ToggleGroup items={SIZE_UNIT_ITEMS} label="Unit" onValueChange={(next) => setUnit(next as SizeUnit)} value={unit} />
            ) : null}
          </div>
          <SizeFields
            aspectLink={
              aspectLocked !== undefined && onAspectLockedChange
                ? { locked: aspectLocked, onLockedChange: onAspectLockedChange }
                : undefined
            }
            height={height}
            key={resetCount}
            math
            maxPx={Math.min(SIZE_MAX_PX, deviceMaxPx ?? SIZE_MAX_PX)}
            onHeightChange={onHeightChange}
            onWidthChange={onWidthChange}
            source={liveDocument}
            unit={unit}
            width={width}
            widthInputRef={widthInputRef}
          />
        </div>
        {anchor && onAnchorChange ? (
          <div className="space-y-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Anchor</div>
            <div className="flex items-center gap-3">
              {/*
                * The pad sizes to its own cells: 3 buttons + 2 gaps + 2 paddings.
                * At 82px it could not hold them — 24px buttons in 22px of cell —
                * so the declared 4px gutter was eaten by the overflow.
                *   fine:   3x24 + 2x4 + 2x4 =  88
                *   coarse: 3x36 + 2x4 + 2x4 = 124
                */}
              <div
                aria-label="Anchor"
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                  const next = anchorAfterKey(anchor, event.key);
                  if (!next) return;
                  event.preventDefault();
                  if (next === anchor) return;
                  onAnchorChange(next);
                  anchorPadRef.current?.querySelector<HTMLElement>(`[data-anchor="${next}"]`)?.focus();
                }}
                ref={anchorPadRef}
                role="group"
                className="grid h-[88px] w-[88px] shrink-0 grid-cols-3 grid-rows-3 gap-1 rounded-floating bg-control-fill p-1 [@media(pointer:coarse)]:h-[124px] [@media(pointer:coarse)]:w-[124px]">
                {canvasAnchorOptions.map((option) => {
                  const selected = option.value === anchor;
                  return (
                    <Tooltip content={option.label} key={option.value} side="bottom">
                      <button
                        aria-label={'Anchor ' + option.label}
                        aria-pressed={selected}
                        data-anchor={option.value}
                        // One tab stop for the pad; the arrow keys move the choice.
                        tabIndex={selected ? 0 : -1}
                        className={[
                          'focus-ring grid h-6 w-6 place-items-center rounded transition-[background-color,color,transform] duration-[var(--motion-fast)] ease-pro active:scale-[.95] [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9',
                          selected
                            ? 'bg-action text-on-action [&:not(:focus-visible)]:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_2px_rgba(0,0,0,0.25)]'
                            : 'bg-transparent text-muted hover:bg-control-fill-hover hover:text-primary',
                        ].join(' ')}
                        onClick={() => onAnchorChange(option.value)}
                        type="button"
                      >
                        <span
                          className={
                            selected
                              ? 'h-2 w-2 rounded-[2px] bg-current'
                              : 'h-1.5 w-1.5 rounded-full bg-current opacity-70'
                          }
                        />
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
              <CanvasAnchorPreview
                anchor={anchor}
                sourceHeight={liveDocument?.height ?? height}
                sourceWidth={liveDocument?.width ?? width}
                targetHeight={height}
                targetWidth={width}
              />
            </div>
          </div>
        ) : null}
        {sizeHint ? (
          <DialogDetails defaultOpen summary={summaryLabel}>
            {/* Plain label/value fact rows: no checklist icons that could read as choices. */}
            <ul
              aria-label={summaryLabel}
              className="flex flex-col divide-y divide-hairline rounded-floating bg-control-fill py-0.5"
            >
              {summaryFacts.map((fact, index) => (
                <li
                  className="flex min-h-8 items-center justify-between gap-3 px-3 py-1.5 text-[12px]"
                  data-fact-tone={fact.tone}
                  key={`${fact.label}-${index.toString()}`}
                >
                  <span
                    className={
                      fact.tone === 'warn'
                        ? 'min-w-0 text-warn'
                        : fact.value
                          ? 'min-w-0 text-secondary'
                          : 'min-w-0 text-primary'
                    }
                  >
                    {fact.label}
                  </span>
                  {fact.value ? (
                    <span
                      className={`numeric shrink-0 tabular-nums ${
                        fact.tone === 'warn' ? 'font-medium text-warn' : 'text-primary'
                      }`}
                    >
                      {fact.value}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </DialogDetails>
        ) : null}
        {note ? <p className="text-[12px] leading-4 text-secondary">{note}</p> : null}
      </form>
    </Dialog>
  );
}

// Re-exported so the dialogs that import the sentence from here keep working.
export { ClampNotice, clampNoticeText };

/** Pixel bounds of the W and H fields. */
const SIZE_MIN_PX = 1;
const SIZE_MAX_PX = 16384;

/** "Height set to 4,096 px, the most that keeps Width within the 16,384 px maximum." */
function linkedStopNotice(field: string, value: number, other: string, maxPx: number): string {
  return field + ' set to ' + value.toLocaleString('en-US') + ' px, the most that keeps ' + other
    + ' within the ' + maxPx.toLocaleString('en-US') + ' px maximum.';
}

export function SizeFields({
  aspectLink,
  height,
  math = false,
  maxPx = SIZE_MAX_PX,
  notice: controlledNotice,
  onHeightChange,
  onNoticeChange,
  onWidthChange,
  source = null,
  unit = 'px',
  width,
  widthInputRef,
}: {
  /**
   * A chain-link toggle between W and H that keeps the two in proportion. Absent
   * (New Document) the fields render exactly as a plain two-column pair.
   */
  aspectLink?: { locked: boolean; onLockedChange: (locked: boolean) => void };
  height: number;
  /** Take arithmetic and typed units ("*2", "50%", "8 in") as well as plain figures. */
  math?: boolean;
  /** The largest side allowed: the app's own limit, or this device's when that is lower. */
  maxPx?: number;
  /**
   * The clamp reason shown under the pair, when the parent owns it (New
   * Document clears it from its presets). Absent, the fields keep their own.
   */
  notice?: string | null;
  onHeightChange: (height: number) => void;
  onNoticeChange?: (notice: string | null) => void;
  onWidthChange: (width: number) => void;
  /** The size and resolution percent and inches are read against. Without it only pixels are understood. */
  source?: SizeSource | null;
  /** What the figures are shown in. Sizes passed in and out stay in pixels. */
  unit?: SizeUnit;
  width: number;
  /** Lands on the W input so a dialog can open ready to retype the width. */
  widthInputRef?: Ref<HTMLInputElement>;
}) {
  // Draft-then-commit, not per-keystroke: Backspace used to resolve to
  // Number('') === 0 and snap the field to 1, dragging the linked dimension with
  // it under the proportions link, and nothing clamped an over-large entry, so
  // the Result guide could describe a size the dialog would then refuse.
  // The clamp itself is said out loud: typing 20000 used to show 16384 with no
  // reason, and 99999 over 16384 looked like ignored keystrokes.
  const [ownNotice, setOwnNotice] = useState<string | null>(null);
  const notice = onNoticeChange ? (controlledNotice ?? null) : ownNotice;
  const setNotice = onNoticeChange ?? setOwnNotice;
  // Under the proportions link the caller sets the other side from its own
  // ratio, with no upper bound: Height 5000 on a 4000 × 1000 photo made Width
  // 20000, past the field's limit, and the action then did nothing but raise
  // the browser's own bubble. When the other side lands over the limit, set it
  // to the limit through the same linked setter, so the caller works the typed
  // side back out with its true ratio, and say which side stopped where.
  const [linkedStop, setLinkedStop] = useState<'width' | 'height' | null>(null);
  const linked = aspectLink?.locked === true;
  useEffect(() => {
    if (!linked) return;
    if (width > maxPx) {
      setLinkedStop('height');
      onWidthChange(maxPx);
    } else if (height > maxPx) {
      setLinkedStop('width');
      onHeightChange(maxPx);
    }
  }, [height, linked, maxPx, onHeightChange, onWidthChange, width]);
  const linkedStopText = linkedStop === 'height'
    ? linkedStopNotice('Height', height, 'Width', maxPx)
    : linkedStop === 'width'
      ? linkedStopNotice('Width', width, 'Height', maxPx)
      : null;
  const shownNotice = notice ?? linkedStopText;
  const sizeField = (label: 'Width' | 'Height', px: number, sourcePx: number, onChange: (px: number) => void, inputRef?: Ref<HTMLInputElement>) => {
    const perUnit = (of: SizeUnit) => pixelsPerUnit(of, sourcePx, source?.dpi ?? 1);
    const scale = perUnit(unit);
    return (
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <DraftNumberInput
            aria-label={`${label} in ${SIZE_UNIT_NAMES[unit]}`}
            inputRef={inputRef}
            label={label}
            math={math}
            max={maxPx / scale}
            min={SIZE_MIN_PX / scale}
            onClamp={(typed, committed) => setNotice(clampNoticeText(label, typed, committed, 'px',
              typed > committed ? maxPx : SIZE_MIN_PX))}
            onCommit={(next) => {
              setNotice(null);
              setLinkedStop(null);
              onChange(Math.min(maxPx, Math.max(SIZE_MIN_PX, Math.round(next * scale))));
            }}
            readEntry={source ? (text, current) => readSizeEntry(text, current, unit, perUnit) : undefined}
            value={displayInUnit(px, unit, scale)}
          />
        </div>
        <span className="text-[11px] text-secondary">{unit}</span>
      </div>
    );
  };
  const widthField = sizeField('Width', width, source?.width ?? width, onWidthChange, widthInputRef);
  const heightField = sizeField('Height', height, source?.height ?? height, onHeightChange);
  if (!aspectLink) {
    return (
      <>
        <div className="grid grid-cols-2 gap-3">
          {widthField}
          {heightField}
        </div>
        <ClampNotice text={shownNotice} />
      </>
    );
  }
  const { locked, onLockedChange } = aspectLink;
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        {widthField}
        {/* The name stays "Keep proportions" in both states; aria-pressed carries on/off. */}
        <TooltipIconButton
          active={locked}
          className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          label="Keep proportions"
          onClick={() => onLockedChange(!locked)}
          side="bottom"
          size="sm"
          tooltip={locked ? 'Keep proportions' : 'Proportions unlinked'}
        >
          {locked ? <Link2 aria-hidden size={14} /> : <Unlink2 aria-hidden size={14} />}
        </TooltipIconButton>
        {heightField}
      </div>
      <ClampNotice text={shownNotice} />
    </>
  );
}
