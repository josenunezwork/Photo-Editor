import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { ArrowUp, Crop, Image, Link2, TriangleAlert, Unlink2 } from 'lucide-react';

import { hexToRgba } from '@/lib/color/color';
import { askedValuesFor, clearAskedValues, type AskedValues } from '@/lib/command/askedValues';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import {
  CANVAS_ANCHOR_FACTORS, edgeBand, edgeColor, extendToAspect, FRAME_SIDES, frameSideChanges, frameSideLines, layersReachInto, openSides, sizeWithMargins,
  type CanvasSideAsk, type CanvasSizeAsk, type FrameSide, type FrameSize, type Rgb,
} from '@/lib/document/canvasFrame';
import { fitPhotoInto } from '@/lib/shell/anotherSizeState';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, DraftNumberInput, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { ClampNotice, clampNoticeText, draftProblemText } from '@/ui/primitives/clampNotice';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { CanvasEdgesOnPhoto } from './CanvasEdgesOnPhoto';
import { FrameDialogFooter } from './FrameDialogFooter';
import { FrameMiniature } from './FrameMiniature';
import { FillSwatch, TRANSPARENT_SWATCH } from './LayerFillChoice';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from './photoSheet';
import { SizeFacts } from './SizeFacts';
import { FRAME_SHEET_WIDTH_CLASS, usePhotoThumbnail } from './SizeMiniature';
import {
  anchorAfterKey, displayInUnit, pixelsPerUnit, readSizeEntry, SIZE_UNIT_ITEMS, SIZE_UNIT_NAMES, type SizeSource, type SizeUnit,
} from './sizeDialogModel';
import { useDialogVisit } from './useDialogVisit';
import { useRoomAroundPhoto } from './useRoomAroundPhoto';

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
  fitIn: 'Fit the Photo In…',
  fillLayer: 'Goes on its own layer under the photo.',
  pull: 'Pull an edge on the photo, or type a size.',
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
  /** How each side of `typed` was asked for, and the margin: as a figure, as a share of the photo, or by the other side. Absent: not yet. */
  typedAs: { height?: AskedAs; margin?: AskedAs; width?: AskedAs };
  unit: SizeUnit;
}

/** A pulled edge is a share: it was set by eye on this photo. */
type AskedAs = 'figure' | 'follows' | 'share';

function startingDraft(photo: FrameSize): Draft {
  return {
    anchor: 'center', fill: 'transparent', linked: { margin: true, size: false }, margin: { across: 0, down: 0 }, mode: 'size',
    shape: 'free', typed: { height: photo.height, width: photo.width }, typedAs: {}, unit: 'px',
  };
}

/** The draft with what a person asked for in Ask, as if they had typed it here. */
function askedDraft(photo: FrameSize, asked: Extract<AskedValues, { window: 'canvas-size' }>): Draft {
  const start = startingDraft(photo), as = asked.unit === '%' ? 'share' : 'figure';
  const draft: Draft = { ...start, fill: asked.white ? 'white' : start.fill, unit: asked.unit };
  if (!asked.size) return { ...draft, margin: { across: asked.margin ?? 0, down: asked.margin ?? 0 }, mode: 'margin', typedAs: { margin: as } };
  return {
    ...draft, typed: asked.size,
    typedAs: { ...(asked.size.height === photo.height ? {} : { height: as }), ...(asked.size.width === photo.width ? {} : { width: as }) },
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

/** What the draft asks for in words that hold for a photo of any size. A side that was left alone is asked for as the other one was. */
function draftAsks(photo: FrameSize, { margin, mode, shape, typed, typedAs }: Draft): CanvasSizeAsk {
  // The percent as it was typed, wherever that is the same whole pixels here.
  const shareOf = (px: number, own: number): number => {
    const round = Math.round((px / own) * 1000) / 1000;
    return Math.round(own * round) === px ? round : px / own;
  };
  const side = (axis: keyof FrameSize, other: keyof FrameSize): CanvasSideAsk => {
    if (mode === 'margin') {
      const px = axis === 'width' ? margin.across : margin.down;
      return typedAs.margin === 'share' ? { addShare: shareOf(px, Math.max(photo.width, photo.height)) } : { add: px };
    }
    if (typedAs[axis] === 'follows') return { follows: true };
    const as = typedAs[axis] ?? (typedAs[other] === 'follows' ? 'share' : typedAs[other]);
    return as === 'figure' ? { px: typed[axis] } : { share: shareOf(typed[axis], photo[axis]) };
  };
  return { height: side('height', 'width'), width: side('width', 'height'), ...(shape === 'free' ? {} : { shape: SHAPES[shape] }) };
}

/** What each open side gains; the inverse of `sizeWithMargins`. */
function marginsOf(photo: FrameSize, size: FrameSize, anchor: CanvasAnchor): Draft['margin'] {
  const factor = CANVAS_ANCHOR_FACTORS[anchor];
  return {
    across: Math.round((size.width - photo.width) / openSides(factor.x)), down: Math.round((size.height - photo.height) / openSides(factor.y)),
  };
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
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const sheetStyle = usePhotoSheetOverPanels(open);
  // Centred over a narrow canvas the sheet hides the photo, so there a small copy shows the frame.
  const thumbnail = usePhotoThumbnail(open && !sheetStyle);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const deviceMax = useEditorStore((state) => state.resourceBridge?.maxTextureSize);
  const maxPx = Math.min(MAX_PROJECT_DIMENSION, deviceMax ?? MAX_PROJECT_DIMENSION);
  const [asked] = useState(() => (open ? askedValuesFor('canvas-size', document.id) : null));
  useEffect(() => { if (asked) clearAskedValues(); }, [asked]);
  const [committed, setDraft] = useState(() => (asked ? askedDraft(document, asked) : startingDraft(document)));
  /** What the figure being typed would change, so everything below shows it before it is committed. */
  const [typing, setTyping] = useState<Partial<Draft> | null>(null);
  const [draftProblem, setDraftProblem] = useState<string | null>(null);
  const draft = typing && !draftProblem ? { ...committed, ...typing } : committed;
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

  const tooLargeMessage = tooLarge ? `This device allows up to ${maxPx.toLocaleString('en-US')} px a side.` : null;
  const disabledReason = draftProblem ?? (lines.length === 0 ? CANVAS_SIZE_COPY.unchanged
    : tooLargeMessage
      ?? (fills && !color ? (bands ? CANVAS_SIZE_COPY.edgeSeeThrough : CANVAS_SIZE_COPY.edgeReading) : null));
  const notes = growing.length === 0 ? [] : [
    ...(fills ? [CANVAS_SIZE_COPY.fillLayer] : []),
    ...(fills && document.layers.some((layer) => layer.type === 'adjustment' && layer.visible) ? [CANVAS_SIZE_COPY.adjustments] : []),
    ...(layersReachInto(document, changes) ? [CANVAS_SIZE_COPY.hidden] : []),
  ];

  const frame = { height: target.height, width: target.width, x: -changes.left, y: -changes.top };
  const fillCss = fills && color ? rgbCss(color) : undefined;
  const beforeGrab = useRef<Draft | null>(null);
  const [grabbed, setGrabbed] = useState(false);
  const markApplied = useRoomAroundPhoto({ frame, holdStill: grabbed, open, photo: document, sheetRef });
  const margins = marginsOf(document, target, draft.anchor);

  const dragTo = ({ anchor, size }: { anchor: CanvasAnchor; size: FrameSize }) => {
    if (draft.mode === 'size') { change({ anchor, shape: 'free', typed: size, typedAs: { ...draft.typedAs, height: 'share', width: 'share' } }); return; }
    const margin = marginsOf(document, size, anchor);
    change({
      anchor, linked: { ...draft.linked, margin: draft.linked.margin && margin.across === margin.down }, margin, shape: 'free',
      typedAs: { ...draft.typedAs, margin: 'share' },
    });
  };
  const drop = (kept: boolean) => {
    setGrabbed(false);
    if (!kept && beforeGrab.current) setDraft(beforeGrab.current);
    // Enter then resizes, as it does after a typed figure.
    sheetRef.current?.querySelector<HTMLElement>('button[type="submit"][form]')?.focus({ preventScroll: true });
  };

  const submit = () => {
    if (disabledReason) return;
    markApplied(frame);
    const asked = { ...draftAsks(document, draft), ...(fills && color ? { fill: draft.fill === 'edge' ? 'edge' as const : color } : {}) };
    const request = { anchor: draft.anchor, asked, height: target.height, width: target.width };
    if (fills && color) actions?.resizeCanvasWithFill?.({ ...request, color });
    else void actions?.resizeCanvas(request);
    onOpenChange(false);
  };

  return (
    <>
    {open ? (
      <CanvasEdgesOnPhoto
        anchor={draft.anchor}
        changes={changes}
        cuts={cuts}
        fill={fillCss}
        frame={frame}
        onDrag={dragTo}
        onDrop={drop}
        onGrab={() => { beforeGrab.current = draft; setGrabbed(true); }}
        photo={document}
        rules={{
          equalMargins: draft.mode === 'margin' && draft.linked.margin && margins.across === margins.down,
          growOnly: draft.mode === 'margin', keepShape: draft.mode === 'size' && draft.linked.size, maxPx,
        }}
      />
    ) : null}
    <Dialog
      bindContent={(surface) => { sheetRef.current = surface; }}
      dismissable={false}
      escapeDismissable
      footer={(
        <FrameDialogFooter
          actionLabel={disabledReason ? 'Resize Canvas' : `Resize to ${dimensionText(target.width, target.height, '')}`}
          atStart={!draftProblem && JSON.stringify({ ...draft, typedAs: {} }) === JSON.stringify(startingDraft(document))}
          disabledReason={disabledReason}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => { setTyping(null); setDraftProblem(null); setDraft(startingDraft(document)); setResets((count) => count + 1); }}
        />
      )}
      icon={Crop}
      initialFocusRef={firstField}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`${document.name.trim() || 'Untitled'} · ${dimensionText(document.width, document.height)}`}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceStyle={sheetStyle}
      surfaceWidthClass={FRAME_SHEET_WIDTH_CLASS}
      title="Canvas Size"
      tone="tool"
    >
      <form className="space-y-3.5" id={formId} onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <ToggleGroup
              items={MODE_ITEMS}
              label="Set by"
              onValueChange={(mode) => {
                if (mode === 'margin') { change({ mode }); return; }
                // From a margin the canvas is so many pixels, or percent, as the fields now show it.
                const typed = draftBase(document, draft), as = draft.unit === '%' ? 'share' : 'figure';
                change({ mode: 'size', typed, ...(draft.mode === 'margin' && (typed.width !== document.width || typed.height !== document.height)
                  ? { typedAs: { ...draft.typedAs, height: as, width: as } } : {}) });
              }}
              value={draft.mode}
            />
            <ToggleGroup items={[...SIZE_UNIT_ITEMS]} label="Unit" onValueChange={(unit) => change({ unit: unit as SizeUnit })} value={draft.unit} />
          </div>
          <CanvasFields
            change={change} draft={committed} draftProblem={draftProblem} firstField={firstField} key={`${draft.mode}:${resets}`} maxPx={maxPx} onDraftProblem={setDraftProblem} onTyping={setTyping} photo={document}
            shown={{ margin: draft.margin, size: target }} target={draftTarget(document, committed)}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[12px] text-secondary">Shape</span>
          <ToggleGroup items={SHAPE_ITEMS} label="Shape" onValueChange={(shape) => change({ shape: shape as Shape })} value={draft.shape} />
        </div>
        <div className="space-y-2">
          <div className="flex items-center gap-4 rounded-floating bg-control-fill p-3">
            <AnchorPad anchor={draft.anchor} changes={changes} onChange={(anchor) => change({ anchor })} />
            {/* Room for every side at once, so the dialog holds still while an edge is dragged. */}
            <div aria-live="polite" className="min-h-[72px] min-w-0 flex-1 self-center text-[12px] leading-4 text-secondary">
              <div className="numeric text-[15px] font-semibold leading-5 text-primary">{dimensionText(target.width, target.height)}</div>
              {lines.length === 0 ? <div className="mt-1">{CANVAS_SIZE_COPY.pull}</div> : null}
              {lines.map((line) => (
                <div className="mt-1 flex items-start gap-1" key={line.text}>
                  {line.cuts ? <TriangleAlert aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0 text-ai-error-raised" /> : null}
                  <span className="min-w-0">{line.text}</span>
                </div>
              ))}
              {cuts && !tooLarge ? (
                <button className="focus-ring mt-1 rounded font-medium text-accent hover:underline" onClick={() => { onOpenChange(false); fitPhotoInto(target); }} type="button">{CANVAS_SIZE_COPY.fitIn}</button>
              ) : null}
              {tooLargeMessage ? <div className="mt-1 text-ai-error-raised">{tooLargeMessage}</div> : null}
            </div>
            {sheetStyle ? null : (
              <FrameMiniature cuts={cuts} fill={fillCss} frame={frame} height={88} photo={document} thumbnail={thumbnail} width={96} />
            )}
          </div>
          <SizeFacts size={target} source={document} unit={draft.unit} />
        </div>
        {/* Always drawn, so the dialog holds still while a figure is typed. */}
        <div className="space-y-2">
          <div className={'space-y-2' + (growing.length > 0 ? '' : ' opacity-dim')} {...(growing.length > 0 ? null : INERT)}>
            <div className={DIALOG_SECTION_LABEL_CLASS}>New space</div>
            <ToggleGroup
              items={[
                { icon: <FillSwatch style={TRANSPARENT_SWATCH} />, label: 'Transparent', value: 'transparent' },
                { icon: <FillSwatch style={{ background: '#ffffff' }} />, label: 'White', value: 'white' },
                { icon: <FillSwatch style={{ background: backgroundColor }} />, label: 'Background', tooltip: 'Background color ' + backgroundColor.toUpperCase(), value: 'background' },
                {
                  ariaLabel: 'Edge color',
                  disabled: bands !== null && edge === null,
                  disabledReason: CANVAS_SIZE_COPY.edgeSeeThrough,
                  icon: <FillSwatch style={edge ? { background: rgbCss(edge) } : TRANSPARENT_SWATCH} />,
                  label: 'Edge',
                  tooltip: 'The main color along the photo’s edges',
                  value: 'edge',
                },
              ]}
              label="New space"
              onValueChange={(fill) => change({ fill: fill as Fill })}
              value={draft.fill}
            />
          </div>
          <p className="min-h-4 text-[11px] leading-4 text-muted">{growing.length > 0 ? notes.join(' ') : CANVAS_SIZE_COPY.fillFirst}</p>
        </div>
        {/* Lets Enter in a number field submit while the visible action sits in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
    </>
  );
}

/** The way the edge beside an anchor's neighbour moves: out as canvas is added, in as it is cut. Null where it holds still. */
function anchorArrow(index: number, anchor: CanvasAnchor, changes: Record<FrameSide, number>): number | null {
  const at = ANCHORS.findIndex(({ value }) => value === anchor);
  const across = (index % 3) - (at % 3);
  const down = Math.floor(index / 3) - Math.floor(at / 3);
  if (Math.abs(across) > 1 || Math.abs(down) > 1) return null;
  const acrossChange = across === 0 ? 0 : changes[across > 0 ? 'right' : 'left'];
  const downChange = down === 0 ? 0 : changes[down > 0 ? 'bottom' : 'top'];
  if (acrossChange === 0 && downChange === 0) return null;
  return (Math.atan2(across * Math.sign(acrossChange), -down * Math.sign(downChange)) * 180) / Math.PI;
}

function AnchorPad({ anchor, changes, onChange }: {
  anchor: CanvasAnchor; changes: Record<FrameSide, number>; onChange: (anchor: CanvasAnchor) => void;
}) {
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (from: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = anchorAfterKey(ANCHORS[from]!.value, event.key);
    if (!next) return;
    event.preventDefault();
    cells.current[ANCHORS.findIndex(({ value }) => value === next)]?.focus();
    onChange(next);
  };
  const at = ANCHORS.findIndex(({ value }) => value === anchor);
  return (
    <div
      aria-label="Anchor"
      className="relative grid h-[88px] w-[88px] shrink-0 grid-cols-3 grid-rows-3 overflow-hidden rounded bg-button-fill [@media(pointer:coarse)]:h-[124px] [@media(pointer:coarse)]:w-[124px]"
      role="group"
    >
      {/* The photo's place on the canvas. It travels, so the eye sees where it went. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 grid h-1/3 w-1/3 place-items-center p-0.5 text-on-action"
        style={{ transform: `translate(${String((at % 3) * 100)}%, ${String(Math.floor(at / 3) * 100)}%)`, transition: 'transform var(--mo-move) var(--ease-out)' }}
      >
        <span className="grid h-full w-full place-items-center rounded-[4px] bg-action"><Image size={14} strokeWidth={1.75} /></span>
      </span>
      {ANCHORS.map(({ label, value }, index) => {
        const selected = index === at;
        const arrow = anchorArrow(index, anchor, changes);
        return (
          <Tooltip content={label} key={value} side="bottom">
            <button
              aria-label={'Anchor ' + label}
              aria-pressed={selected}
              className={`focus-ring grid min-h-0 min-w-0 place-items-center text-muted transition-colors duration-150 ease-pro ${
                index % 3 < 2 ? 'border-r ' : ''}${index < 6 ? 'border-b ' : ''}border-hairline ${selected ? '' : 'hover:bg-control-fill-hover hover:text-primary'}`}
              onClick={() => onChange(value)}
              onKeyDown={(event) => move(index, event)}
              ref={(node) => { cells.current[index] = node; }}
              tabIndex={selected ? 0 : -1}
              type="button"
            >
              {selected ? null : arrow !== null
                ? <ArrowUp aria-hidden="true" size={13} strokeWidth={2} style={{ transform: `rotate(${String(arrow)}deg)` }} />
                : <span className="h-1 w-1 rounded-full bg-current" />}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Width and height of the canvas, or the margin on each open side, in pixels, percent or inches. */
function CanvasFields({ change, draft, draftProblem, firstField, maxPx, onDraftProblem, onTyping, photo, shown, target }: {
  change: (next: Partial<Draft>) => void;
  draft: Draft;
  draftProblem: string | null;
  firstField: Ref<HTMLInputElement>;
  maxPx: number;
  onDraftProblem: (problem: string | null) => void;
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

  /** Whether the entry last read names a share of the photo: "120%" in any field, or a bare figure in a percent one. */
  const readsShare = useRef(false);
  const changeFor = (axis: keyof FrameSize, value: number): Partial<Draft> => {
    const px = Math.min(limit(axis), Math.max(least, Math.round(value * perUnit(axis))));
    const as = readsShare.current ? 'share' : 'figure';
    if (margin) {
      return { margin: linked ? { across: px, down: px } : { ...draft.margin, [axis === 'width' ? 'across' : 'down']: px }, typedAs: { ...draft.typedAs, margin: as } };
    }
    const other = axis === 'width' ? 'height' : 'width';
    const otherPx = linked ? Math.min(maxPx, Math.max(1, Math.round(px * photo[other] / photo[axis]))) : target[other];
    // Unlinked again, a side that followed keeps the figure it has.
    const otherAs = linked ? 'follows' as const : draft.typedAs[other] === 'follows' ? as : draft.typedAs[other];
    return {
      shape: 'free', typed: axis === 'width' ? { height: otherPx, width: px } : { height: px, width: otherPx },
      typedAs: { ...draft.typedAs, [axis]: as, [other]: otherAs },
    };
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
      onDraftProblem={(problem) => {
        setNotice(null);
        onDraftProblem(problem ? draftProblemText(label, problem, 'px', problem.kind === 'below-min' ? least : limit(axis)) : null);
      }}
      onDraftValue={(next) => type(axis, next)}
      readEntry={(text, current) => {
        readsShare.current = /%\s*$/u.test(text) || (unit === '%' && !/(?:px|in|cm)\s*$/iu.test(text));
        return readSizeEntry(text, current, unit, (of) => perUnit(axis, of));
      }}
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
      <ClampNotice text={draftProblem ?? notice} tone={draftProblem ? 'error' : 'info'} />
    </>
  );
}
