import { useId, useRef, useState, type Ref } from 'react';
import { Link2, Scaling, Unlink2 } from 'lucide-react';
import { Sparkles } from '@/ui/icons/startupIcons';

import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import type { FrameSize } from '@/lib/document/canvasFrame';
import { arrowText, dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, DraftNumberInput, ToggleGroup, TooltipIconButton } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { FrameDialogFooter } from './FrameDialogFooter';
import { SizeFacts } from './SizeFacts';
import {
  displayInUnit, pixelsPerUnit, readSizeEntry, resampleSentence, scaleText, SIZE_UNIT_ITEMS, SIZE_UNIT_NAMES, sizeWithSide, type SizeUnit,
} from './sizeDialogModel';
import { useDialogVisit } from './useDialogVisit';

const SIZE_ONLY_COPY = {
  image: { action: 'Resize', title: 'Image Size' },
  'content-aware': { action: 'Scale', title: 'Content-Aware Scale' },
  combines: 'Combines all layers into one.',
  link: 'Keep proportions',
  unlinked: 'Proportions unlinked',
  unchanged: 'Change the width or height first.',
} as const;

interface SizeOnlyDialogProps {
  kind: 'content-aware' | 'image';
  onOpenChange: (open: boolean) => void;
  onSubmit: (size: FrameSize) => void;
  open: boolean;
}

/** Image Size and Content-Aware Scale: a new width and height for the whole photo. */
export function SizeOnlyDialog(props: SizeOnlyDialogProps) {
  const document = useEditorStore((state) => state.document);
  const visit = useDialogVisit(props.open);
  if (!document) return null;
  return <SizeOnlyBody {...props} document={document} key={[visit, document.id, document.width, document.height].join(':')} />;
}

type Axis = keyof FrameSize;

function SizeOnlyBody({ document, kind, onOpenChange, onSubmit, open }: SizeOnlyDialogProps & { document: Document }) {
  const formId = useId();
  const widthInputRef = useRef<HTMLInputElement>(null);
  const deviceMax = useEditorStore((state) => state.resourceBridge?.maxTextureSize);
  const maxPx = Math.min(MAX_PROJECT_DIMENSION, deviceMax ?? MAX_PROJECT_DIMENSION);
  const photoRatio = document.width / document.height;
  // Every visit opens in pixels, so "1200 Enter" always means 1200 px.
  const [unit, setUnit] = useState<SizeUnit>('px');
  const [size, setSize] = useState<FrameSize>({ height: document.height, width: document.width });
  /** Width over height while the sides are linked. A content-aware scale is for changing the shape, so it starts free. */
  const [ratio, setRatio] = useState<number | null>(kind === 'image' ? photoRatio : null);
  /** The side being typed, before it is committed: everything but its own field already shows the size it makes. */
  const [typing, setTyping] = useState<{ axis: Axis; px: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resets, setResets] = useState(0);

  const withSide = (axis: Axis, px: number) => sizeWithSide(size, axis, px, ratio, maxPx);
  const shown = typing ? withSide(typing.axis, typing.px).size : size;
  const unchanged = shown.width === document.width && shown.height === document.height;
  const disabledReason = unchanged ? SIZE_ONLY_COPY.unchanged : null;
  const note = kind === 'content-aware'
    ? (document.layers.length > 1 ? SIZE_ONLY_COPY.combines : null)
    : resampleSentence(document, shown);

  const commit = (axis: Axis, px: number) => {
    const next = withSide(axis, px);
    setTyping(null);
    setSize(next.size);
    setNotice(next.held ? linkedStopNotice(axis, next.size[axis], maxPx) : null);
  };
  const field = (axis: Axis, inputRef?: Ref<HTMLInputElement>) => {
    const label = axis === 'width' ? 'Width' : 'Height';
    const perUnit = (of: SizeUnit) => pixelsPerUnit(of, document[axis], document.dpi);
    const scale = perUnit(unit);
    return (
      <DraftNumberInput
        aria-label={`${label} in ${SIZE_UNIT_NAMES[unit]}`}
        inputRef={inputRef}
        label={label}
        math
        max={maxPx / scale}
        min={1 / scale}
        onClamp={(typed, kept) => setNotice(clampNoticeText(label, typed, kept, 'px', typed > kept ? maxPx : 1))}
        onCommit={(value) => commit(axis, value * scale)}
        onDraftValue={(value) => { setNotice(null); setTyping(value === null ? null : { axis, px: value * scale }); }}
        readEntry={(text, current) => readSizeEntry(text, current, unit, perUnit)}
        unit={unit}
        value={displayInUnit((typing?.axis === axis ? size : shown)[axis], unit, scale)}
      />
    );
  };

  const copy = SIZE_ONLY_COPY[kind];
  return (
    <Dialog
      footer={(
        <FrameDialogFooter
          actionLabel={copy.action}
          atStart={unchanged && ratio === (kind === 'image' ? photoRatio : null)}
          disabledReason={disabledReason}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => {
            setSize({ height: document.height, width: document.width });
            setRatio(kind === 'image' ? photoRatio : null);
            setTyping(null);
            setNotice(null);
            setResets((count) => count + 1);
          }}
        />
      )}
      icon={kind === 'image' ? Scaling : Sparkles}
      initialFocusRef={widthInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`${document.name.trim() || 'Untitled'} · ${dimensionText(document.width, document.height)}`}
      title={copy.title}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (unchanged) return;
          onSubmit(shown);
          onOpenChange(false);
        }}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Dimensions</div>
            <ToggleGroup items={SIZE_UNIT_ITEMS} label="Unit" onValueChange={(next) => setUnit(next as SizeUnit)} value={unit} />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2" key={resets}>
            {field('width', widthInputRef)}
            {/* The name stays "Keep proportions" in both states; aria-pressed carries on/off. */}
            <TooltipIconButton
              active={ratio !== null}
              className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              label={SIZE_ONLY_COPY.link}
              onClick={() => setRatio(ratio === null ? shown.width / shown.height : null)}
              side="bottom"
              size="sm"
              tooltip={ratio === null ? SIZE_ONLY_COPY.unlinked : SIZE_ONLY_COPY.link}
            >
              {ratio === null ? <Unlink2 aria-hidden size={14} /> : <Link2 aria-hidden size={14} />}
            </TooltipIconButton>
            {field('height')}
          </div>
          <ClampNotice text={notice} />
        </div>
        {/* Always drawn, at the photo's own size too, so the dialog holds still while a figure is typed. */}
        <div aria-label="New size" className="space-y-1.5 rounded-floating bg-control-fill px-3 py-2.5" role="group">
          <div aria-live="polite" className="numeric flex items-baseline justify-between gap-3 text-[12px] leading-4 text-primary">
            <span className="font-medium">
              {unchanged ? dimensionText(document.width, document.height)
                : arrowText(dimensionText(document.width, document.height, ''), dimensionText(shown.width, shown.height))}
            </span>
            <span>{scaleText(document, shown)}</span>
          </div>
          <SizeFacts size={shown} source={document} />
        </div>
        <p className="min-h-4 text-[12px] leading-4 text-secondary">{note}</p>
        {/* Keeps DraftNumberInput Enter-to-submit wired while the visible submit lives in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}

/** "Height set to 4,096 px, the most that keeps Width within the 16,384 px maximum." */
function linkedStopNotice(axis: Axis, value: number, maxPx: number): string {
  const [field, other] = axis === 'width' ? ['Width', 'Height'] : ['Height', 'Width'];
  return field + ' set to ' + value.toLocaleString('en-US') + ' px, the most that keeps ' + other
    + ' within the ' + maxPx.toLocaleString('en-US') + ' px maximum.';
}

// Re-exported so the dialogs that import the sentence from here keep working.
export { ClampNotice, clampNoticeText };

const SIZE_MIN_PX = 1;
const SIZE_MAX_PX = MAX_PROJECT_DIMENSION;

/** New Canvas's plain Width and Height pair, in pixels. */
export function SizeFields({ height, notice, onHeightChange, onNoticeChange, onWidthChange, width, widthInputRef }: {
  height: number;
  /** The clamp reason shown under the pair. The parent owns it, because its presets clear it. */
  notice: string | null;
  onHeightChange: (height: number) => void;
  onNoticeChange: (notice: string | null) => void;
  onWidthChange: (width: number) => void;
  width: number;
  /** Lands on the W input so a dialog can open ready to retype the width. */
  widthInputRef?: Ref<HTMLInputElement>;
}) {
  const sizeField = (label: 'Width' | 'Height', px: number, onChange: (px: number) => void, inputRef?: Ref<HTMLInputElement>) => (
    <DraftNumberInput
      aria-label={`${label} in pixels`}
      inputRef={inputRef}
      label={label}
      max={SIZE_MAX_PX}
      min={SIZE_MIN_PX}
      onClamp={(typed, committed) => onNoticeChange(clampNoticeText(label, typed, committed, 'px', typed > committed ? SIZE_MAX_PX : SIZE_MIN_PX))}
      onCommit={(next) => {
        onNoticeChange(null);
        onChange(Math.min(SIZE_MAX_PX, Math.max(SIZE_MIN_PX, Math.round(next))));
      }}
      unit="px"
      value={px}
    />
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {sizeField('Width', width, onWidthChange, widthInputRef)}
        {sizeField('Height', height, onHeightChange)}
      </div>
      <ClampNotice text={notice} />
    </>
  );
}
