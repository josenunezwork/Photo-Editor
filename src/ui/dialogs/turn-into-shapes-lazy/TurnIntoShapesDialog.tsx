import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Shapes } from 'lucide-react';

import { relativeLuminance } from '@/lib/platform/appearance';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { closeTurnIntoShapes, useTurnIntoShapesDialog } from '@/lib/shell/turnIntoShapesState';
import { createShapesTracer, type ShapesTracer } from '@/lib/vector/shapesTracer';
import { svgPathData } from '@/lib/vector/svgPathData';
import {
  defaultOptionsForPreset, TRACE_MAX_COLORS, TRACE_MIN_COLORS, TRACE_PRINT_MIN_COLORS, TRACE_QUICK_PIXELS, TraceCancelledError,
  type TraceOptions, type TracePictureAnalysis, type TracePreset, type TraceResult,
} from '@/lib/vector/traceTypes';
import type { Size } from '@/model/types';
import { hasPendingRasterCommit } from '@/state/editorStore';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { Dialog, DraftNumberInput, Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { CompareStageDivider } from '@/ui/primitives/compareSplitControls';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { WaitBlock } from '@/ui/primitives/Waiting';

import { keepShapes } from './keepShapes';
import { readPictureToTrace, type PictureToTrace } from './pictureToTrace';
import { TURN_INTO_SHAPES_COPY as COPY } from './turnIntoShapesCopy';

/** The most room the picture takes in the window. */
const STAGE = { width: 636, height: 476 } as const;
const GONE_MS = 600;
const KINDS = ['logo', 'line-art', 'print'] as const satisfies readonly TracePreset[];
/** Of the time it takes to keep the shapes, the part in which they are drawn once more in full. */
const DRAWING = 0.6;

/** The dark squares under see-through places would swallow dark ink. */
const LIGHT_SQUARES = { '--bg-canvas': 'white', '--checker-tint': 'rgb(0 0 0 / 0.08)' } as CSSProperties;

interface SeenPicture extends PictureToTrace {
  readonly seen: TracePictureAnalysis;
}

function isDarkInk({ layers }: TraceResult): boolean {
  const area = layers.reduce((sum, { pixelArea }) => sum + pixelArea, 0);
  return layers.reduce((sum, { color, pixelArea }) => sum + relativeLuminance(color) * pixelArea, 0) < area * 0.2;
}

function paintPicture(canvas: HTMLCanvasElement | null, { data, height, width }: PictureToTrace['pixels']): void {
  if (!canvas) return;
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
}

function paintShapes(canvas: HTMLCanvasElement | null, { height, layers, width }: TraceResult, { h, w }: Size): void {
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return;
  canvas.width = Math.round(w * window.devicePixelRatio);
  canvas.height = Math.round(h * window.devicePixelRatio);
  context.scale(canvas.width / width, canvas.height / height);
  for (const { color, content } of layers) {
    context.fillStyle = color;
    for (const { path } of content.shapes) context.fill(new Path2D(svgPathData(path)));
  }
}

/** One value: its name, the number and the slider. */
function ValueRow({ label, max, min, start, unit = '', value, disabled, onChange, onNotice }: Readonly<{
  label: string; max: number; min: number; unit?: string; value: number; disabled: boolean;
  /** Where the slider starts, and where a double-click puts it back. */
  start: number;
  onChange: (value: number) => void; onNotice: (notice: HeldClampNotice | null) => void;
}>) {
  const change = (next: number) => { onNotice(null); onChange(Math.round(next)); };
  return <div className="flex flex-col gap-1.5">
    <div className="flex items-center justify-between gap-2">
      <span className="text-[12px] leading-4 text-secondary">{label}</span>
      <DraftNumberInput aria-label={`${label} value`} disabled={disabled} flush label="" math max={max} min={min} onCommit={change} step={1} unit={unit || undefined} value={value} variant="inline"
        onClamp={(typed, kept) => onNotice(heldClampNotice(label, typed, kept, unit))} />
    </div>
    <Slider defaultValue={start} disabled={disabled} label={label} max={max} min={min} onChange={change} value={value} valueText={`${String(value)}${unit}`} />
  </div>;
}

function TurnIntoShapesWindow({ open }: Readonly<{ open: boolean }>) {
  const pictureRef = useRef<HTMLCanvasElement>(null), shapesRef = useRef<HTMLCanvasElement>(null), mainRef = useRef<HTMLButtonElement>(null);
  const tracer = useRef<ShapesTracer | null>(null), quick = useRef<Promise<TraceResult> | null>(null), whole = useRef<Promise<TraceResult> | null>(null);
  const onShare = useRef<((share: number) => void) | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [picture, setPicture] = useState<SeenPicture | null>(null);
  const [isUnread, setUnread] = useState(false);
  const [options, setOptions] = useState<TraceOptions | null>(null);
  const [shown, setShown] = useState<TraceResult | null>(null);
  const [percent, setPercent] = useState(50);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<HeldClampNotice | null>(null);
  const [keeping, setKeeping] = useState<{ readonly stop: AbortController; readonly share: number } | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const stop = new AbortController(), { signal } = stop, mine = createShapesTracer();
    tracer.current = mine;
    const look = async () => {
      const read = await readPictureToTrace(signal);
      if (signal.aborted) return;
      if (!read) { setUnread(true); return; }
      const { height, width } = read.pixels, scale = Math.min(STAGE.width / width, STAGE.height / height);
      paintPicture(pictureRef.current, read.pixels);
      setSize({ h: Math.max(1, Math.round(height * scale)), w: Math.max(1, Math.round(width * scale)) });
      const seen = await mine.look(read.pixels, signal);
      setPicture({ ...read, seen });
      setOptions(seen.recommended);
    };
    look().catch(() => { if (!signal.aborted) setUnread(true); });
    return () => { stop.abort(); mine.close(); };
  }, [open]);

  useEffect(() => {
    const mine = tracer.current;
    if (!open || !picture || !options || !mine) return undefined;
    const stop = new AbortController(), { signal } = stop;
    const draw = async () => {
      // A quick drawing that has begun is finished and shown, so that a dragged slider shows what it does; those in between are left out.
      await quick.current?.catch(() => null);
      if (signal.aborted) throw new TraceCancelledError();
      quick.current = mine.trace(options, new AbortController().signal, { quick: true });
      const first = await quick.current;
      setShown(first);
      if (picture.pixels.width * picture.pixels.height <= TRACE_QUICK_PIXELS) return first;
      const all = await mine.trace(options, signal, { onProgress: (share) => onShare.current?.(share) });
      setShown(all);
      return all;
    };
    const drawing = draw();
    whole.current = drawing;
    drawing.catch(() => { if (!signal.aborted) setProblem(COPY.failed); });
    return () => stop.abort();
  }, [open, options, picture]);

  useEffect(() => { if (shown && size) paintShapes(shapesRef.current, shown, size); }, [shown, size]);

  const leave = () => { keeping?.stop.abort(); closeTurnIntoShapes(); };
  const keep = async () => {
    const drawing = whole.current;
    if (!picture || !drawing) return;
    if (shopReadyPort()?.editIsActive() || hasPendingRasterCommit()) { setProblem(COPY.busy); return; }
    const stop = new AbortController(), tell = (share: number) => setKeeping({ stop, share });
    setProblem(null);
    tell(0);
    onShare.current = (share) => tell(share * DRAWING);
    const reason = await drawing.then((result) => keepShapes(picture, result, stop.signal, (share) => tell(DRAWING + share * (1 - DRAWING)))).catch(() => COPY.failed);
    onShare.current = null;
    if (stop.signal.aborted) return;
    setKeeping(null);
    if (reason) setProblem(reason); else closeTurnIntoShapes();
  };

  const change = (patch: Partial<TraceOptions>) => { setProblem(null); setOptions((now) => now && { ...now, ...patch }); };
  const start = options && picture ? defaultOptionsForPreset(options.preset, picture.seen) : null, isBusy = keeping !== null;
  const isNothing = shown?.layers.length === 0;
  const row = { disabled: isBusy, onNotice: setNotice };
  return <Dialog
    footer={<>
      <span aria-live="polite" className="mr-auto self-center text-[12px] leading-4 text-secondary">{problem ? <span className="text-danger" role="alert">{problem}</span> : keeping ? COPY.keeping : isNothing ? COPY.nothing : null}</span>
      {isUnread ? null : <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={leave} type="button">{COPY.cancel}</button>}
      <button className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${BUSY_REFUSED_CLASS}`} key="main" ref={mainRef} type="button"
        {...busyRefusal(!isUnread && (!shown || isNothing || isBusy), () => { if (isUnread) leave(); else void keep(); })}>{isUnread ? COPY.close : COPY.keep}</button>
    </>}
    icon={Shapes} initialFocusRef={mainRef as RefObject<HTMLElement>} onOpenChange={(next) => { if (!next) leave(); }} open={open} surfaceWidthClass={DIALOG_WIDTH_XL} title={COPY.title} tone="tool">
    <div className="flex flex-col gap-5 md:flex-row">
      <div className="grid shrink-0 place-items-center" style={{ width: STAGE.width, maxWidth: '100%', minHeight: STAGE.height }}>
        <div className="checkerboard relative overflow-hidden rounded-[4px]" data-turn-into-shapes-stage="" style={{ width: size?.w ?? 0, height: size?.h ?? 0, ...(shown && isDarkInk(shown) ? LIGHT_SQUARES : {}) }}>
          <canvas className="absolute inset-0 h-full w-full" ref={pictureRef} style={shown ? { clipPath: `inset(0 ${(100 - percent).toFixed(2)}% 0 0)` } : undefined} />
          <canvas className="absolute inset-0 h-full w-full" ref={shapesRef} style={{ clipPath: `inset(0 0 0 ${percent.toFixed(2)}%)`, visibility: shown ? 'visible' : 'hidden' }} />
          {shown ? <CompareStageDivider after={COPY.after} before={COPY.before} label={COPY.divider} onChange={setPercent} percent={percent} /> : null}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {isUnread ? <p className="text-[13px] leading-5 text-primary" role="alert">{COPY.unread}</p> : null}
        {options && picture && start ? <>
          <div className="grid">
            <ToggleGroup items={KINDS.map((kind) => ({ disabled: isBusy, label: COPY.kinds[kind], value: kind }))} label={COPY.kind} value={options.preset}
              onValueChange={(kind) => { setNotice(null); change(defaultOptionsForPreset(kind as TracePreset, picture.seen)); }} />
          </div>
          {options.preset === 'line-art' ? null : <ValueRow {...row} label={COPY.colors} max={TRACE_MAX_COLORS} min={options.preset === 'print' ? TRACE_PRINT_MIN_COLORS : TRACE_MIN_COLORS}
            onChange={(colors) => change({ colors })} start={start.colors} value={options.colors} />}
          <ValueRow {...row} label={COPY.detail} max={100} min={0} onChange={(detail) => change({ detail })} start={start.detail} unit="%" value={options.detail} />
          <ValueRow {...row} label={COPY.smoothness} max={100} min={0} onChange={(smoothness) => change({ smoothness })} start={start.smoothness} unit="%" value={options.smoothness} />
          <ClampNotice text={heldClampText(notice, { [COPY.colors]: options.colors, [COPY.detail]: options.detail, [COPY.smoothness]: options.smoothness })} />
          {picture.seen.uniformBackground || options.preset === 'line-art'
            ? <Switch checked={options.leaveBackgroundOut} disabled={isBusy} label={COPY.background} onChange={(event) => change({ leaveBackgroundOut: event.target.checked })} /> : null}
        </> : isUnread ? null : <div className="wait-quiet space-y-3" role="status">
          <p className="text-[13px] leading-5 text-secondary">{COPY.looking}</p>
          {[0, 1, 2].map((index) => <WaitBlock className="h-10" index={index} key={index} />)}
        </div>}
        {keeping ? <span className="wait-quiet block h-1 overflow-hidden rounded-full bg-control-track"><ProgressFill percent={keeping.share * 100} /></span> : null}
      </div>
    </div>
  </Dialog>;
}

export function TurnIntoShapesDialog() {
  const open = useTurnIntoShapesDialog((state) => state.open);
  const visit = useDialogVisit(open);
  const [gone, setGone] = useState(0);
  // A closed window lets go of the picture, once it has faded out.
  useEffect(() => {
    if (open) return undefined;
    const timer = window.setTimeout(() => setGone(visit), GONE_MS);
    return () => window.clearTimeout(timer);
  }, [open, visit]);
  return open || visit > gone ? <TurnIntoShapesWindow key={visit} open={open} /> : null;
}
