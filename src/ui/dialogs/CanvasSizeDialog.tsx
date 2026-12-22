import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { Crop, Link2, TriangleAlert, Unlink2 } from 'lucide-react';

import { hexToRgba } from '@/lib/color/color';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import {
  CANVAS_ANCHOR_FACTORS, edgeBand, edgeColor, extendToAspect, FRAME_SIDES, frameSideChanges, frameSideLines, layersReachInto, openSides, sizeWithMargins,
  type FrameSide, type FrameSize, type Rgb,
} from '@/lib/document/canvasFrame';
import { arrowText, dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { FrameDialogFooter } from './FrameDialogFooter';
import { FrameMiniature, usePhotoThumbnail } from './FrameMiniature';
import { FillSwatch, TRANSPARENT_SWATCH } from './LayerFillChoice';
import { SizeFacts } from './SizeFacts';
import {
  anchorAfterKey, displayInUnit, pixelsPerUnit, readSizeEntry, SIZE_UNIT_ITEMS, SIZE_UNIT_NAMES, type SizeSource, type SizeUnit,
} from './sizeDialogModel';
import { useDialogVisit } from './useDialogVisit';

const ANCHORS: ReadonlyArray<{ label: string; value: CanvasAnchor }> = [
  { label: 'Top left', value: 'top-left' }, { label: 'Top', value: 'top' }, { label: 'Top right', value: 'top-right' },
  { label: 'Left', value: 'left' }, { label: 'Center', value: 'center' }, { label: 'Right', value: 'right' },
  { label: 'Bottom left', value: 'bottom-left' }, { label: 'Bottom', value: 'bottom' }, { label: 'Bottom right', value: 'bottom-right' },
];

/** React 18 has no typed `inert` prop; the attribute form works in every supported browser. */
const INERT = { inert: '' } as Record<string, string>;

type Mode = 'margin' | 'size';
type Shape = '16:9' | '1:1' | '4:5' | 'free';
type Fill = 'background' | 'edge' | 'transparent' | 'white';

const SHAPES: Record<Exclude<Shape, 'free'>, readonly [number, number]> = { '16:9': [16, 9], '1:1': [1, 1], '4:5': [4, 5] };
const MODE_ITEMS = [{ label: 'Canvas size', value: 'size' }, { label: 'Add margin', value: 'margin' }];
const SHAPE_ITEMS = [
  { label: 'Free', value: 'free' },
  { ariaLabel: 'Make square', label: 'Square', tooltip: 'Extends the shorter side; never crops', value: '1:1' },
  { ariaLabel: 'Make 4:5', label: '4:5', tooltip: 'Extends the shorter side; never crops', value: '4:5' },
  { ariaLabel: 'Make 16:9', label: '16:9', tooltip: 'Extends the shorter side; never crops', value: '16:9' },
];

export const CANVAS_SIZE_COPY = {
  adjustments: 'Adjustment layers change it too.',
  edgeReading: 'Reading the edge color…',
  edgeSeeThrough: 'The photo’s edges are see-through, so they have no color.',
  fillFirst: 'Make the canvas larger to choose what fills the new space.',
  fillLayer: 'Goes on its own layer under the photo, so see-through areas show it too.',
  hidden: 'Layers that reach past the canvas show in the new space.',
  unchanged: 'Change the size first.',
} as const;

interface Draft {
  anchor: CanvasAnchor;
  fill: Fill;
  /** Margins stay equal, or the canvas keeps the photo's proportions. */
  linked: Record<Mode, boolean>;
  margin: { across: number; down: number };
  mode: Mode;
  shape: Shape;
  typed: FrameSize;
  unit: SizeUnit;
}

function startingDraft(photo: FrameSize): Draft {
  return {
    anchor: 'center', fill: 'transparent', linked: { margin: true, size: false }, margin: { across: 0, down: 0 }, mode: 'size',
    shape: 'free', typed: { height: photo.height, width: photo.width }, unit: 'px',
  };
}

/** The size before a shape extends it, so trying one shape after another never piles up canvas. */
function draftBase(photo: FrameSize, draft: Draft): FrameSize {
  return draft.mode === 'margin' ? sizeWithMargins(photo, draft.margin, draft.anchor) : draft.typed;
}

function draftTarget(photo: FrameSize, draft: Draft): FrameSize {
  const size = draftBase(photo, draft);
  if (draft.shape === 'free') return size;
  // From the larger of the two, so a shape never cuts the photo even after a smaller size was typed.
  return extendToAspect({ height: Math.max(size.height, photo.height), width: Math.max(size.width, photo.width) }, ...SHAPES[draft.shape]);
}

function rgbCss(color: Rgb): string {
  return `rgb(${color.join(' ')})`;
}

/** The four edge strips, read once the canvas first grows. Null while reading; an empty list where they cannot be read. */
function useEdgeBands(document: Document | null, wanted: boolean): Partial<Record<FrameSide, Uint8Array>> | null {
  const read = useCanvasActions()?.readExportPreviewPixels;
  const [bands, setBands] = useState<Partial<Record<FrameSide, Uint8Array>> | null>(null);
  const layers = document?.layers;
  useEffect(() => {
    const live = useEditorStore.getState().document;
    if (!wanted || !live || !layers) return;
    if (!read) { setBands({}); return; }
    const controller = new AbortController();
    setBands(null);
    void Promise.all(FRAME_SIDES.map(async (side) => [side, (await read({
      document: live, hideAdjustmentLayers: true, rect: edgeBand(live, side), revision: live.revision, scope: 'document', signal: controller.signal,
    }))?.data ?? new Uint8Array()] as const))
      .then((entries) => { if (!controller.signal.aborted) setBands(Object.fromEntries(entries)); })
      .catch(() => { if (!controller.signal.aborted) setBands({}); });
    return () => controller.abort();
  }, [layers, read, wanted]);
  return bands;
}

export function CanvasSizeDialog({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const document = useEditorStore((state) => state.document);
  const visit = useDialogVisit(open);
  if (!document) return null;
  return (
    <CanvasSizeBody document={document} key={[visit, document.id, document.width, document.height].join(':')} onOpenChange={onOpenChange} open={open} />
  );
}

function CanvasSizeBody({ document, onOpenChange, open }: { document: Document; onOpenChange: (open: boolean) => void; open: boolean }) {
  const formId = useId();
  const firstField = useRef<HTMLInputElement>(null);
  const actions = useCanvasActions();
  const thumbnail = usePhotoThumbnail(open);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const deviceMax = useEditorStore((state) => state.resourceBridge?.maxTextureSize);
  const maxPx = Math.min(MAX_PROJECT_DIMENSION, deviceMax ?? MAX_PROJECT_DIMENSION);
  const [committed, setDraft] = useState(() => startingDraft(document));
  /** What the figure being typed would change, so everything below shows it before it is committed. */
  const [typing, setTyping] = useState<Partial<Draft> | null>(null);
  const draft = typing ? { ...committed, ...typing } : committed;
  const [resets, setResets] = useState(0);
  const change = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }));

  const target = draftTarget(document, draft);
  const changes = frameSideChanges(document, target, draft.anchor);
  const lines = frameSideLines(changes);
  const cuts = lines.some((line) => line.cuts);
  const growing = FRAME_SIDES.filter((side) => changes[side] > 0);
  const tooLarge = target.width > maxPx || target.height > maxPx;

  const bands = useEdgeBands(document, open && growing.length > 0);
  const edge = bands ? edgeColor(growing.flatMap((side) => bands[side] ?? [])) : null;
  const background = hexToRgba(backgroundColor);
  const color: Rgb | null = draft.fill === 'white' ? [255, 255, 255]
    : draft.fill === 'background' ? [Math.round(background.r * 255), Math.round(background.g * 255), Math.round(background.b * 255)]
      : draft.fill === 'edge' ? edge : null;
  const fills = growing.length > 0 && draft.fill !== 'transparent';

  const disabledReason = lines.length === 0 ? CANVAS_SIZE_COPY.unchanged
    : tooLarge ? `This device allows up to ${maxPx.toLocaleString('en-US')} px a side.`
      : fills && !color ? (bands ? CANVAS_SIZE_COPY.edgeSeeThrough : CANVAS_SIZE_COPY.edgeReading) : null;
  const notes = growing.length === 0 ? [] : [
    ...(fills ? [CANVAS_SIZE_COPY.fillLayer] : []),
    ...(fills && document.layers.some((layer) => layer.type === 'adjustment' && layer.visible) ? [CANVAS_SIZE_COPY.adjustments] : []),
    ...(layersReachInto(document, changes) ? [CANVAS_SIZE_COPY.hidden] : []),
  ];

  const submit = () => {
    if (disabledReason) return;
    const request = { anchor: draft.anchor, height: target.height, width: target.width };
    if (fills && color) actions?.resizeCanvasWithFill?.({ ...request, color });
    else void actions?.resizeCanvas(request);
    onOpenChange(false);
  };

  return (
    <Dialog
      footer={(
        <FrameDialogFooter
          actionLabel="Resize Canvas"
          atStart={JSON.stringify(draft) === JSON.stringify(startingDraft(document))}
          disabledReason={disabledReason}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => { setTyping(null); setDraft(startingDraft(document)); setResets((count) => count + 1); }}
        />
      )}
      icon={Crop}
      initialFocusRef={firstField}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`${document.name.trim() || 'Untitled'} · ${dimensionText(document.width, document.height)}`}
      surfaceWidthClass="w-[min(520px,calc(100vw-24px))]"
      title="Canvas Size"
      tone="tool"
    >
      <form className="space-y-4" id={formId} onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <ToggleGroup
              items={MODE_ITEMS}
              label="Set by"
              onValueChange={(mode) => change(mode === 'margin' ? { mode } : { mode: 'size', typed: draftBase(document, draft) })}
              value={draft.mode}
            />
            <ToggleGroup items={[...SIZE_UNIT_ITEMS]} label="Unit" onValueChange={(unit) => change({ unit: unit as SizeUnit })} value={draft.unit} />
          </div>
          <CanvasFields
            change={change} draft={committed} firstField={firstField} key={`${draft.mode}:${resets}`} maxPx={maxPx} onTyping={setTyping} photo={document}
            shown={{ margin: draft.margin, size: target }} target={draftTarget(document, committed)}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[12px] text-secondary">Shape</span>
          <ToggleGroup items={SHAPE_ITEMS} label="Shape" onValueChange={(shape) => change({ shape: shape as Shape })} value={draft.shape} />
        </div>
        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Anchor</div>
          <div className="flex items-center gap-4">
            <AnchorPad anchor={draft.anchor} onChange={(anchor) => change({ anchor })} />
            <FrameMiniature
              cuts={cuts}
              fill={fills && color ? rgbCss(color) : undefined}
              frame={{ height: target.height, width: target.width, x: -changes.left, y: -changes.top }}
              height={112}
              photo={document}
              thumbnail={thumbnail}
              width={150}
            />
            <div aria-live="polite" className="min-w-0 flex-1 space-y-1 text-[12px] leading-4 text-secondary">
              <div className="numeric font-medium text-primary">
                {lines.length === 0 ? dimensionText(document.width, document.height)
                  : arrowText(dimensionText(document.width, document.height, ''), dimensionText(target.width, target.height))}
              </div>
              {lines.map((line) => (
                <div className="flex items-start gap-1" key={line.text}>
                  {line.cuts ? <TriangleAlert aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0 text-warn" /> : null}
                  <span className="min-w-0">{line.text}</span>
                </div>
              ))}
              {tooLarge ? <div className="text-warn">{disabledReason}</div> : null}
            </div>
          </div>
          <SizeFacts size={target} source={document} unit={draft.unit} />
        </div>
        {/* Always drawn, so the dialog holds still while a figure is typed. */}
        <div className="space-y-2">
          <div className={'space-y-2' + (growing.length > 0 ? '' : ' opacity-50')} {...(growing.length > 0 ? null : INERT)}>
            <div className={DIALOG_SECTION_LABEL_CLASS}>New space</div>
            <ToggleGroup
              items={[
                { icon: <FillSwatch style={TRANSPARENT_SWATCH} />, label: 'Transparent', value: 'transparent' },
                { icon: <FillSwatch style={{ background: '#ffffff' }} />, label: 'White', value: 'white' },
                { icon: <FillSwatch style={{ background: backgroundColor }} />, label: 'Background', tooltip: 'Background color ' + backgroundColor.toUpperCase(), value: 'background' },
                {
                  disabled: bands !== null && edge === null,
                  disabledReason: CANVAS_SIZE_COPY.edgeSeeThrough,
                  icon: <FillSwatch style={edge ? { background: rgbCss(edge) } : TRANSPARENT_SWATCH} />,
                  label: 'Edge color',
                  value: 'edge',
                },
              ]}
              label="New space"
              onValueChange={(fill) => change({ fill: fill as Fill })}
              value={draft.fill}
            />
          </div>
          <p className="min-h-8 text-[11px] leading-4 text-muted">{growing.length > 0 ? notes.join(' ') : CANVAS_SIZE_COPY.fillFirst}</p>
        </div>
        {/* Lets Enter in a number field submit while the visible action sits in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}

function AnchorPad({ anchor, onChange }: { anchor: CanvasAnchor; onChange: (anchor: CanvasAnchor) => void }) {
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (from: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = anchorAfterKey(ANCHORS[from]!.value, event.key);
    if (!next) return;
    event.preventDefault();
    cells.current[ANCHORS.findIndex(({ value }) => value === next)]?.focus();
    onChange(next);
  };
  return (
    <div aria-label="Anchor" className="grid h-[88px] w-[88px] shrink-0 grid-cols-3 grid-rows-3 gap-1 rounded-floating bg-control-fill p-1 [@media(pointer:coarse)]:h-[124px] [@media(pointer:coarse)]:w-[124px]" role="group">
      {ANCHORS.map(({ label, value }, index) => {
        const selected = value === anchor;
        return (
          <Tooltip content={label} key={value} side="bottom">
            <button
              aria-label={'Anchor ' + label}
              aria-pressed={selected}
              className={`btn focus-ring mo-press grid h-6 w-6 place-items-center rounded transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9 ${
                selected ? 'btn-solid bg-action text-on-action' : 'btn-ghost bg-transparent text-muted hover:bg-button-fill hover:text-primary'}`}
              onClick={() => onChange(value)}
              onKeyDown={(event) => move(index, event)}
              ref={(node) => { cells.current[index] = node; }}
              tabIndex={selected ? 0 : -1}
              type="button"
            >
              <span className={selected ? 'h-2 w-2 rounded-[2px] bg-current' : 'h-1.5 w-1.5 rounded-full bg-current opacity-70'} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Width and height of the canvas, or the margin on each open side, in pixels, percent or inches. */
function CanvasFields({ change, draft, firstField, maxPx, onTyping, photo, shown, target }: {
  change: (next: Partial<Draft>) => void;
  draft: Draft;
  firstField: Ref<HTMLInputElement>;
  maxPx: number;
  /** What the figure in a field would change so far; null once it is committed or dropped. */
  onTyping: (next: Partial<Draft> | null) => void;
  photo: SizeSource;
  /** The figures with the typed one counted in, for the field beside it. */
  shown: { margin: Draft['margin']; size: FrameSize };
  target: FrameSize;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const [typedAxis, setTypedAxis] = useState<keyof FrameSize | null>(null);
  const { mode, unit } = draft;
  const margin = mode === 'margin';
  const linked = draft.linked[mode];
  const factor = CANVAS_ANCHOR_FACTORS[draft.anchor];
  // A percent margin is of the longer side for both, so equal percents are equal pixels.
  const longSide = Math.max(photo.width, photo.height);
  const whole = { height: margin ? longSide : photo.height, width: margin ? longSide : photo.width };
  const perUnit = (axis: keyof FrameSize, of = unit) => pixelsPerUnit(of, whole[axis], photo.dpi);

  const room = {
    height: Math.max(0, Math.floor((maxPx - photo.height) / openSides(factor.y))),
    width: Math.max(0, Math.floor((maxPx - photo.width) / openSides(factor.x))),
  };
  const linkedScale = Math.min(maxPx / photo.width, maxPx / photo.height);
  const limit = (axis: keyof FrameSize): number => margin
    ? (linked ? Math.min(room.width, room.height) : room[axis])
    : (linked ? Math.max(1, Math.floor(photo[axis] * linkedScale)) : maxPx);
  const least = margin ? 0 : 1;

  const changeFor = (axis: keyof FrameSize, value: number): Partial<Draft> => {
    const px = Math.min(limit(axis), Math.max(least, Math.round(value * perUnit(axis))));
    if (margin) return { margin: linked ? { across: px, down: px } : { ...draft.margin, [axis === 'width' ? 'across' : 'down']: px } };
    const other = axis === 'width' ? 'height' : 'width';
    const otherPx = linked ? Math.min(maxPx, Math.max(1, Math.round(px * photo[other] / photo[axis]))) : target[other];
    return { shape: 'free', typed: axis === 'width' ? { height: otherPx, width: px } : { height: px, width: otherPx } };
  };
  const type = (axis: keyof FrameSize, value: number | null) => {
    setNotice(null);
    setTypedAxis(value === null ? null : axis);
    onTyping(value === null ? null : changeFor(axis, value));
  };
  const commit = (axis: keyof FrameSize, value: number) => {
    type(axis, null);
    change(changeFor(axis, value));
  };
  const toggleLink = () => {
    const next = !linked;
    change({
      linked: { ...draft.linked, [mode]: next },
      ...(margin && next ? { margin: { across: Math.min(draft.margin.across, room.height), down: Math.min(draft.margin.across, room.height) } } : {}),
    });
  };
  const linkLabel = margin ? 'Same margin on every side' : 'Keep proportions';
  // The field being typed in keeps its committed figure, which "*2" is worked from; the other follows along.
  const figure = (axis: keyof FrameSize): number => {
    const from = axis === typedAxis ? { margin: draft.margin, size: target } : shown;
    return margin ? from.margin[axis === 'width' ? 'across' : 'down'] : from.size[axis];
  };
  const field = (axis: keyof FrameSize, label: string) => (
    <DraftNumberInput
      aria-label={`${label} in ${SIZE_UNIT_NAMES[unit]}`}
      inputRef={axis === 'width' ? firstField : undefined}
      label={label}
      math
      max={limit(axis) / perUnit(axis)}
      min={least / perUnit(axis)}
      onClamp={(typed, kept) => setNotice(clampNoticeText(label, typed, kept, 'px', typed > kept ? limit(axis) : least))}
      onCommit={(next) => commit(axis, next)}
      onDraftValue={(next) => type(axis, next)}
      readEntry={(text, current) => readSizeEntry(text, current, unit, (of) => perUnit(axis, of))}
      unit={unit}
      value={displayInUnit(figure(axis), unit, perUnit(axis))}
    />
  );
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        {margin ? field('width', 'Left and right') : field('width', 'Width')}
        <TooltipIconButton active={linked} label={linkLabel} onClick={toggleLink} side="bottom" size="sm" tooltip={linkLabel}>
          {linked ? <Link2 aria-hidden size={14} /> : <Unlink2 aria-hidden size={14} />}
        </TooltipIconButton>
        {margin ? field('height', 'Top and bottom') : field('height', 'Height')}
      </div>
      <ClampNotice text={notice} />
    </>
  );
}
