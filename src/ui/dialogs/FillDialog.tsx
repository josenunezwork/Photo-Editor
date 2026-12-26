import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronRight, PaintBucket } from 'lucide-react';

import { dimensionText } from '@/lib/shell/copyFormat';
import { publishBridgedRecentColor } from '@/lib/recent/recentColors';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { addFillLayer, fillCoversPicture } from '@/ui/canvas/hooks/fillKeyColors';
import { FillFromAround } from '@/ui/icons/glyphs/selection';
import { Checkbox, ColorSwatch, Dialog, Slider, ToggleGroup, Tooltip } from '@/ui/primitives';
import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { FoldMotion } from '@/ui/primitives/layoutMotion';

import {
  commitFill, fillTarget, openFillLayerPreview, openFillPreview, previewContentAware, readFillAlpha, type FillBlend, type FillPaint, type FillPreview, type FillWith,
} from './fillPaint';
import { FrameDialogFooter } from './FrameDialogFooter';
import { FRAME_SHEET_WIDTH_CLASS } from './SizeMiniature';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetStyle } from './photoSheet';
import { useDialogVisit } from './useDialogVisit';
import { usePhotoSheetPreviewHold } from './usePhotoSheetPreviewHold';

interface FillSettings {
  readonly blend: FillBlend;
  readonly color: string;
  readonly opacity: number;
  readonly preserveTransparency: boolean;
  readonly with: FillWith;
}

const START: FillSettings = { blend: 'normal', color: '#808080', opacity: 100, preserveTransparency: false, with: 'foreground' };
/** With an area selected on a layer, taking what is in it away is what people come for. */
const START_SELECTED: FillSettings = { ...START, with: 'content-aware' };
/** The last fill of this session, so a run of the same fill is two keys. */
let lastUsed: FillSettings | null = null;

const COPY = {
  failed: 'Could not show this here. Fill still works.',
  mask: 'A mask holds no picture to fill from',
  misses: 'The selection does not overlap this layer.',
  newLayer: 'On a new layer',
  newLayerKeeps: 'A new layer has no transparency to keep',
  newLayerTitle: 'New layer · the whole photo',
  noSelection: 'Make a selection first',
  noSurround: 'Everything is selected: nothing is left to fill from',
  overAll: 'Nothing is selected, so the color covers the whole photo. To take something away with Content-Aware, select it first.',
  overLayer: 'Nothing is selected, so the color replaces everything on this layer.',
  reading: 'Reading the layer…',
  unreadable: 'Could not read this layer’s transparency.',
  working: 'Filling from around the selection…',
} as const;

const LABELS: Record<FillWith, { card: string; step: string }> = {
  'content-aware': { card: 'Content-Aware', step: '' },
  background: { card: 'Background', step: 'Fill with background color' },
  black: { card: 'Black', step: 'Fill with black' },
  color: { card: 'Color', step: 'Fill with a color' },
  foreground: { card: 'Foreground', step: 'Fill with foreground color' },
  gray: { card: '50% gray', step: 'Fill with 50% gray' },
  white: { card: 'White', step: 'Fill with white' },
};
const FIXED = { black: '#000000', gray: '#808080', white: '#ffffff' } as const;
const CARDS: readonly FillWith[] = ['content-aware', 'foreground', 'background', 'black', 'white', 'gray', 'color'];
const BLENDS: ReadonlyArray<{ label: string; value: FillBlend }> = [
  { label: 'Normal', value: 'normal' }, { label: 'Multiply', value: 'multiply' }, { label: 'Screen', value: 'screen' },
];
const TILE = 'relative block h-9 w-full overflow-hidden rounded shadow-[inset_0_0_0_1px_var(--control-edge)]';

export function FillDialog({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const documentId = useEditorStore((state) => state.document?.id);
  const visit = useDialogVisit(open);
  return documentId ? <FillBody key={`${String(visit)}:${documentId}`} onOpenChange={onOpenChange} open={open} /> : null;
}

/** The layer's longest side on screen, in device pixels. */
function screenEdge(): number {
  const { document, viewport } = useEditorStore.getState();
  const layer = activeLayerOf(document);
  const shown = layer ? Math.max(layer.size.w, layer.size.h) * viewport.zoom * (window.devicePixelRatio || 1) : 0;
  return Math.min(2048, Math.max(640, Math.ceil(shown)));
}

function FillBody({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const formId = useId();
  const moreId = useId();
  const actions = useCanvasActions();
  const sheetStyle = usePhotoSheetStyle(open);
  const foreground = useEditorStore((state) => state.foregroundColor);
  const background = useEditorStore((state) => state.backgroundColor);
  const firstCard = useRef<HTMLInputElement>(null);
  const moreRow = useRef<HTMLDivElement>(null);
  // What is being filled cannot change while the sheet is open.
  const [own] = useState(fillTarget);
  const [place] = useState(() => {
    const { document } = useEditorStore.getState();
    const bounds = document?.selection?.bounds;
    const name = activeLayerOf(document)?.name.trim() || 'Layer';
    return { selected: Boolean(bounds), title: `${own?.target.kind === 'mask' ? `${name} mask` : name} · ${bounds ? `selection ${dimensionText(bounds.w, bounds.h)}` : 'all of it'}` };
  });
  const isMask = own?.target.kind === 'mask';
  const [coversAll] = useState(() => {
    if (!own?.coverage) return false;
    const { bytes, rect } = own.coverage;
    return rect.w >= own.target.width && rect.h >= own.target.height && (!bytes || bytes.every((strength) => strength > 0));
  });
  const noContentAware = isMask ? COPY.mask : !place.selected ? COPY.noSelection : coversAll ? COPY.noSurround : null;
  const start = noContentAware ? START : START_SELECTED;
  // Over a picture the color goes on a layer of its own, unless the person wants it on the picture itself.
  const [coversPicture] = useState(fillCoversPicture);
  const [onNewLayer, setOnNewLayer] = useState(coversPicture);
  const [draft, setDraft] = useState<FillSettings>(() => (
    lastUsed?.with === 'content-aware' && noContentAware ? { ...lastUsed, with: 'foreground' } : lastUsed ?? start
  ));
  const [more, setMore] = useState(draft.blend !== 'normal' || draft.opacity !== 100);
  const [alpha, setAlpha] = useState<Float32Array | string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const shown = useRef<FillPreview | null>(null);
  const applying = useRef(false);
  const pickedColor = useRef<string | null>(null);
  const change = (next: Partial<FillSettings>) => setDraft((current) => ({ ...current, ...next }));
  usePhotoSheetPreviewHold();

  const smart = draft.with === 'content-aware';
  const keeps = draft.preserveTransparency && !isMask && !smart && !onNewLayer;
  const colors: Record<Exclude<FillWith, 'content-aware'>, string> = { ...FIXED, background, color: draft.color, foreground };
  const color = smart ? null : colors[draft.with];
  const { blend, opacity } = draft;
  const waiting = keeps && typeof alpha !== 'object' ? alpha : keeps && !alpha ? COPY.reading : null;
  const refusal = !own?.coverage ? COPY.misses : smart ? refused : waiting;

  useEffect(() => {
    if (!open || !keeps || alpha) return;
    const layer = activeLayerOf(useEditorStore.getState().document);
    if (!layer) return;
    const controller = new AbortController();
    void readFillAlpha(layer, controller.signal).catch(() => null)
      .then((read) => { if (!controller.signal.aborted) setAlpha(read ?? COPY.unreadable); });
    return () => controller.abort();
  }, [alpha, keeps, open]);

  // One stand-in for every color; Content-Aware brings its own.
  useEffect(() => {
    if (!open || smart) return;
    const preview = (onNewLayer ? openFillLayerPreview : openFillPreview)(actions?.previewTransientDocument);
    shown.current = preview;
    return () => {
      shown.current = null;
      if (!applying.current) preview?.dispose();
    };
  }, [actions?.previewTransientDocument, onNewLayer, open, smart]);

  useEffect(() => {
    if (!open || color === null || waiting || !own?.coverage) return;
    const frame = requestAnimationFrame(() => {
      const fill: FillPaint = { blend, color, opacity, preserveTransparency: keeps };
      setNote(shown.current?.show(fill, typeof alpha === 'string' ? null : alpha) ? null : COPY.failed);
    });
    return () => cancelAnimationFrame(frame);
  }, [alpha, blend, color, keeps, onNewLayer, opacity, open, own, waiting]);

  const contentAware = useRef<{ dispose: () => void } | null>(null);
  useEffect(() => {
    if (!open || !smart || !actions) return;
    const controller = new AbortController();
    setNote(COPY.working);
    setRefused(null);
    void previewContentAware(actions, screenEdge(), controller.signal).catch(() => null).then((result) => {
      if (controller.signal.aborted) { if (result && 'dispose' in result) result.dispose(); return; }
      setNote(result ? null : COPY.failed);
      if (result && 'refusal' in result) setRefused(result.refusal);
      else contentAware.current = result;
    });
    return () => {
      controller.abort();
      if (!applying.current) contentAware.current?.dispose();
      contentAware.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the canvas actions are a new object with each render of the canvas; the fill is worked out once
  }, [open, smart]);

  const submit = () => {
    if (refusal || applying.current) return;
    lastUsed = draft;
    applying.current = true;
    if (color === null) {
      // The picture stays until the full-size fill takes its place.
      const preview = contentAware.current;
      const done = () => preview?.dispose();
      void actions?.contentAwareFill().then(done, done);
    } else {
      const preview = shown.current, { step } = LABELS[draft.with];
      const done = () => preview?.dispose();
      try {
        if (onNewLayer) {
          addFillLayer(color as `#${string}`, step, { blendMode: blend, opacity: opacity / 100 });
          done();
        } else commitFill({ blend, color, opacity, preserveTransparency: keeps }, typeof alpha === 'string' ? null : alpha, step, done);
        if (draft.with === 'color' && pickedColor.current) publishBridgedRecentColor(pickedColor.current);
      } catch {
        done();
        actions?.showToast('Could not fill. Nothing was changed.', 'error');
      }
    }
    onOpenChange(false);
  };

  const card = (choice: FillWith): ReactNode => {
    const chosen = draft.with === choice;
    const off = choice === 'content-aware' ? noContentAware : null;
    const swatch = choice === 'content-aware' ? null : colors[choice];
    const radio = (
      <input
        aria-label={LABELS[choice].card}
        checked={chosen}
        className="sr-only"
        disabled={off !== null}
        name={`${formId}-with`}
        onChange={() => change({ with: choice })}
        ref={chosen ? firstCard : undefined}
        type="radio"
        value={choice}
      />
    );
    const caption = <span className="block truncate pt-1 text-center text-[11px] leading-4 text-primary">{LABELS[choice].card}</span>;
    const look = `block min-w-0 rounded-floating p-1.5 ${choice === 'content-aware' ? 'col-span-2 ' : ''}${choiceCardLabel(chosen)}`;
    if (choice === 'color') {
      // The tile is the app's own color picker; the rest of the card is the choice.
      return (
        <div className={look} key={choice}>
          <span className={TILE}>
            <ColorSwatch fill hideLabel label="Fill color" onChange={(value) => change({ color: value.slice(0, 7), with: 'color' })}
              onClose={(value) => { pickedColor.current = value.slice(0, 7); }}
              onOpenChange={(opened) => { if (opened) change({ with: 'color' }); }} value={draft.color} />
          </span>
          <label className="block cursor-pointer">{radio}{caption}</label>
        </div>
      );
    }
    const style: CSSProperties | undefined = swatch ? { background: swatch } : undefined;
    const label = (
      <label className={`${look} ${off ? 'cursor-not-allowed opacity-dim' : 'cursor-pointer'}`} key={choice}>
        {radio}
        <span aria-hidden="true" className={`${TILE} ${swatch ? '' : 'grid place-items-center text-secondary'}`} style={style}>
          {swatch ? null : <FillFromAround className="h-5 w-5" />}
        </span>
        {caption}
      </label>
    );
    const tip = off ?? (choice === 'foreground' || choice === 'background' ? swatch?.toUpperCase() : choice === 'content-aware' ? 'From what is around the selection' : null);
    return tip ? <Tooltip content={tip} key={choice} side="top">{label}</Tooltip> : label;
  };

  return (
    <Dialog
      dismissable={false}
      escapeDismissable
      footer={(
        <FrameDialogFooter
          actionLabel="Fill"
          atStart={draft.with === start.with && draft.blend === START.blend && draft.opacity === START.opacity && !draft.preserveTransparency && onNewLayer === coversPicture}
          disabledReason={refusal}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => { pickedColor.current = null; setDraft(start); setOnNewLayer(coversPicture); }}
        />
      )}
      icon={PaintBucket}
      initialFocusRef={firstCard}
      onOpenChange={onOpenChange}
      open={open}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      subtitle={onNewLayer ? COPY.newLayerTitle : place.title}
      surfaceStyle={sheetStyle}
      surfaceWidthClass={FRAME_SHEET_WIDTH_CLASS}
      title="Fill"
      tone="tool"
    >
      <form className="space-y-3" id={formId} onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <div aria-label="Fill with" className="grid grid-cols-4 gap-1.5" role="radiogroup">{CARDS.map(card)}</div>
        <div aria-live="polite" className={`text-[12px] leading-4 text-secondary empty:hidden ${coversPicture ? 'min-h-8' : ''}`}>
          {refusal ?? note ?? (coversPicture ? (onNewLayer ? COPY.overAll : COPY.overLayer) : null)}
        </div>
        {smart ? null : (
          <>
            {isMask ? null : (
              <div className="flex flex-wrap items-center gap-x-5">
                {coversPicture ? (
                  <Checkbox checked={onNewLayer} label={COPY.newLayer} onChange={(event) => setOnNewLayer(event.currentTarget.checked)} />
                ) : null}
                <Checkbox checked={draft.preserveTransparency && !onNewLayer} disabled={onNewLayer} disabledReason={COPY.newLayerKeeps} label="Preserve transparency"
                  onChange={(event) => change({ preserveTransparency: event.currentTarget.checked })} />
              </div>
            )}
            <div className="border-t border-hairline pt-1" ref={moreRow}>
              <FoldMotion of={moreRow} open={more} />
              <button aria-controls={moreId} aria-expanded={more}
                className="focus-ring flex min-h-8 w-full items-center gap-1.5 rounded px-1 text-left text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:text-primary"
                onClick={() => setMore((current) => !current)} type="button">
                <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-pro ${more ? 'rotate-90' : ''}`} />
                Blending
              </button>
              <div className={more ? 'grid grid-cols-[56px_minmax(0,1fr)] items-center gap-x-2 gap-y-3 px-1 pb-1 pt-2' : 'hidden'} id={moreId}>
                <span className="text-[12px] text-secondary">Mode</span>
                <div className="grid"><ToggleGroup items={[...BLENDS]} label="Blend mode" onValueChange={(value) => change({ blend: value as FillBlend })} value={blend} /></div>
                <span className="text-[12px] text-secondary">Opacity</span>
                <div className="flex min-w-0 items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <Slider defaultValue={START.opacity} kind="opacity" label="Opacity" max={100} min={1} onChange={(value) => change({ opacity: value })} value={opacity} valueText={`${String(opacity)}%`} />
                  </div>
                  <span aria-hidden="true" className="numeric w-9 text-right text-[12px] text-primary">{opacity}%</span>
                </div>
              </div>
            </div>
          </>
        )}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}
