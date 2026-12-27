import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { Link2, Scaling, Unlink2 } from 'lucide-react';
import { Sparkles } from '@/ui/icons/startupIcons';

import { askedValuesFor, clearAskedValues } from '@/lib/command/askedValues';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { MIN_IMAGE_DPI } from '@/lib/export/resolution';
import type { FrameSize } from '@/lib/document/canvasFrame';
import { DEFAULT_DETAIL_CRISPNESS, RESAMPLE_ITEMS, type ResampleMethod } from '@/lib/document/canvasWindowChoices';
import { arrowText, dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { Checkbox, Dialog, DraftNumberInput, Slider, ToggleGroup, TooltipIconButton } from '@/ui/primitives';
import { ClampNotice, clampNoticeText, draftProblemText, type DraftNumberProblem } from '@/ui/primitives/clampNotice';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { FrameDialogFooter } from './FrameDialogFooter';
import { FRAME_SHEET_WIDTH_CLASS, SizeMiniature, usePhotoThumbnail } from './SizeMiniature';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from './photoSheet';
import { SizeFacts } from './SizeFacts';
import { useCarvedSample } from './useCarvedSample';
import {
  displayInUnit, isEnlarging, isPrintUnit, MAX_SIZE_DPI, pixelsPerUnit, readSizeEntry, resampleSentence, resolutionForPrint, scaleText,
  SIZE_UNIT_ITEMS, SIZE_UNIT_NAMES, sizeWithSide, withResolution, type PrintedSize, type SizeUnit,
} from './sizeDialogModel';
import { useDialogVisit } from './useDialogVisit';

const SIZE_ONLY_COPY = {
  image: { action: 'Resize', title: 'Image Size' },
  resolution: 'Set Resolution',
  'content-aware': { action: 'Scale', title: 'Content-Aware Scale' },
  combines: 'Combines all layers into one.',
  link: 'Keep proportions',
  unlinked: 'Proportions unlinked',
  resample: 'Resample',
  detail: 'Detail',
  natural: 'Natural',
  crisp: 'Crisp',
  crispness: 'Detail, from natural to crisp',
  sameSize: 'Change the width, height or resolution first.',
  unchanged: 'Change the width or height first.',
  paperOnly: 'The pixels stay as they are. Only the print size changes.',
  pixelsHeld: 'Turn on Resample to use this',
} as const;

/** What the dialog asks for. `dpi`, `sampling` and `detail` (0 natural to 1 crisp) are named only when they apply. */
export interface ImageSizeChange extends FrameSize { dpi?: number; sampling?: 'nearest'; detail?: number }

export interface SizeOnlyDialogProps {
  kind: 'content-aware' | 'image';
  onOpenChange: (open: boolean) => void;
  onSubmit: (change: ImageSizeChange) => void;
  open: boolean;
}

/** Image Size and Content-Aware Scale: a new width and height for the whole photo, and Image Size's print resolution. */
export function SizeOnlyDialog(props: SizeOnlyDialogProps) {
  const document = useEditorStore((state) => state.document);
  const visit = useDialogVisit(props.open);
  if (!document) return null;
  return <SizeOnlyBody {...props} document={document} key={[visit, document.id, document.width, document.height].join(':')} />;
}

const SCALE_PERCENTS = [25, 50, 75, 100, 150, 200];
const WEB_WIDTHS_PX = [1080, 1920, 2048] as const;

function scaledSize(size: FrameSize, percent: string): FrameSize {
  const side = (px: number) => Math.max(1, Math.round((px * Number.parseFloat(percent)) / 100));
  return { height: side(size.height), width: side(size.width) };
}

type Axis = keyof FrameSize;
type Field = Axis | 'resolution';

function SizeOnlyBody({ document, kind, onOpenChange, onSubmit, open }: SizeOnlyDialogProps & { document: Document }) {
  const formId = useId();
  const widthInputRef = useRef<HTMLInputElement>(null);
  const sheetStyle = usePhotoSheetOverPanels(open);
  const photoSample = usePhotoThumbnail(open);
  const deviceMax = useEditorStore((state) => state.resourceBridge?.maxTextureSize);
  const maxPx = Math.min(MAX_PROJECT_DIMENSION, deviceMax ?? MAX_PROJECT_DIMENSION);
  const photoRatio = document.width / document.height;
  const own: PrintedSize = { dpi: document.dpi, size: { height: document.height, width: document.width } };
  /** The size a person asked for in Ask, as if they had typed it here. */
  const [asked] = useState(() => (open && kind === 'image' ? askedValuesFor('image-size', document.id) : null));
  useEffect(() => { if (asked) clearAskedValues(); }, [asked]);
  // Every other visit opens in pixels, so "1200 Enter" always means 1200 px.
  const [unit, setUnit] = useState<SizeUnit>(asked?.unit ?? 'px');
  const [printed, setPrinted] = useState<PrintedSize>(asked
    ? { dpi: own.dpi, size: { height: Math.min(maxPx, asked.height), width: Math.min(maxPx, asked.width) } } : own);
  /** Width over height while the sides are linked. A content-aware scale is for changing the shape, so it starts free. */
  const [ratio, setRatio] = useState<number | null>(kind === 'image' ? photoRatio : null);
  /** Off: the pixels are left alone, and width, height and resolution are three ways to say one print size. */
  const [resamples, setResamples] = useState(true);
  const [method, setMethod] = useState<ResampleMethod>('smooth');
  const [detail, setDetail] = useState(true);
  const [crispness, setCrispness] = useState(DEFAULT_DETAIL_CRISPNESS);
  /** The figure being typed, before it is committed: everything but its own field already shows the size it makes. */
  const [typing, setTyping] = useState<{ field: Field; value: number } | null>(null);
  const [draftProblem, setDraftProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resets, setResets] = useState(0);

  /** The size once `field` reads `value`: pixels for a side, ppi for the resolution. */
  const withField = (field: Field, value: number): PrintedSize & { held: boolean } => {
    if (field === 'resolution') return withResolution(printed, value, resamples && isPrintUnit(unit), maxPx);
    if (resamples) return { dpi: printed.dpi, ...sizeWithSide(printed.size, field, value, ratio, maxPx) };
    return { ...printed, dpi: resolutionForPrint(printed.size[field], value / printed.dpi), held: false };
  };
  const shown = typing && !draftProblem ? withField(typing.field, typing.value) : printed;
  const sameSize = shown.size.width === document.width && shown.size.height === document.height;
  const unchanged = sameSize && shown.dpi === document.dpi;
  const showsDetail = kind === 'image' && resamples && method === 'smooth' && isEnlarging(document, shown.size);
  const usesDetail = showsDetail && detail;
  // A content-aware scale keeps the subject's shape, which a stretched copy would not show: the small copy is carved too.
  const thumbnail = useCarvedSample(photoSample, document, kind === 'content-aware' ? shown.size : null);
  const disabledReason = draftProblem ?? (!unchanged ? null : kind === 'image' ? SIZE_ONLY_COPY.sameSize : SIZE_ONLY_COPY.unchanged);
  const note = kind === 'content-aware'
    ? (document.layers.length > 1 ? SIZE_ONLY_COPY.combines : null)
    : !resamples ? SIZE_ONLY_COPY.paperOnly : resampleSentence(document, shown.size, method, usesDetail);

  const commit = (field: Field, value: number) => {
    const { held, ...next } = withField(field, value);
    setTyping(null);
    setDraftProblem(null);
    setPrinted(next);
    setNotice(!held ? null : field === 'resolution' ? resolutionStopNotice(next.dpi, maxPx) : linkedStopNotice(field, next.size[field], maxPx));
  };
  const type = (field: Field, value: number | null) => {
    setNotice(null);
    setTyping(value === null ? null : { field, value });
  };
  const reportSideProblem = (label: string, problem: DraftNumberProblem | null) => {
    if (!problem) { setDraftProblem(null); return; }
    setNotice(null);
    if (resamples || problem.kind === 'invalid') {
      setDraftProblem(draftProblemText(label, problem, 'px', problem.kind === 'below-min' ? 1 : maxPx));
    } else {
      const bound = problem.kind === 'below-min' ? MAX_SIZE_DPI : MIN_IMAGE_DPI;
      setDraftProblem(draftProblemText('Resolution', { kind: problem.kind === 'below-min' ? 'above-max' : 'below-min', typed: problem.typed, bound }, 'ppi', bound));
    }
  };
  /** The field being typed in keeps its committed figure, which "*2" is worked from; the others follow along. */
  const figureFor = (field: Field) => (typing?.field === field ? printed : shown);
  const sideField = (axis: Axis, inputRef?: Ref<HTMLInputElement>) => {
    const label = axis === 'width' ? 'Width' : 'Height';
    const perUnit = (of: SizeUnit) => pixelsPerUnit(of, document[axis], printed.dpi);
    const scale = perUnit(unit);
    // With the pixels held, a side is a paper length: the resolution's own limits bound it.
    const [most, least] = resamples ? [maxPx, 1]
      : [printed.size[axis] * printed.dpi / MIN_IMAGE_DPI, printed.size[axis] * printed.dpi / MAX_SIZE_DPI];
    const figure = figureFor(axis);
    return (
      <DraftNumberInput
        aria-label={`${label} in ${SIZE_UNIT_NAMES[unit]}`}
        inputRef={inputRef}
        label={label}
        math
        max={most / scale}
        min={least / scale}
        onClamp={(typed, kept) => setNotice(resamples
          ? clampNoticeText(label, typed, kept, 'px', typed > kept ? maxPx : 1)
          : clampNoticeText('Resolution', kept, typed, 'ppi', typed > kept ? MIN_IMAGE_DPI : MAX_SIZE_DPI))}
        onCommit={(value) => commit(axis, value * scale)}
        onDraftProblem={(problem) => reportSideProblem(label, problem)}
        onDraftValue={(value) => type(axis, value === null ? null : value * scale)}
        readEntry={(text, current) => readSizeEntry(text, current, unit, perUnit)}
        unit={unit}
        value={displayInUnit(figure.size[axis], unit, pixelsPerUnit(unit, document[axis], figure.dpi))}
      />
    );
  };
  const scaleTo = (percent: string) => {
    setNotice(null);
    setDraftProblem(null);
    setTyping(null);
    setPrinted({ dpi: printed.dpi, size: scaledSize(document, percent) });
    if (ratio !== null) setRatio(photoRatio);
  };
  const resample = (on: boolean) => {
    setResamples(on);
    setNotice(null);
    setDraftProblem(null);
    setTyping(null);
    if (on) return;
    // Pixel and percent figures cannot move now, so the fields go to paper, at the photo's own pixels.
    setPrinted({ dpi: printed.dpi, size: own.size });
    setRatio(photoRatio);
    if (!isPrintUnit(unit)) setUnit('in');
  };

  const copy = SIZE_ONLY_COPY[kind];
  return (
    <Dialog
      dismissable={false}
      escapeDismissable
      footer={(
        <FrameDialogFooter
          actionLabel={draftProblem ? copy.action : sameSize ? (unchanged ? copy.action : SIZE_ONLY_COPY.resolution) : `${copy.action} to ${dimensionText(shown.size.width, shown.size.height, '')}`}
          atStart={unchanged && !draftProblem && resamples && method === 'smooth' && detail && crispness === DEFAULT_DETAIL_CRISPNESS && ratio === (kind === 'image' ? photoRatio : null)}
          disabledReason={disabledReason}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => {
            setPrinted(own);
            setRatio(kind === 'image' ? photoRatio : null);
            setUnit('px');
            resample(true);
            setMethod('smooth');
            setDetail(true);
            setCrispness(DEFAULT_DETAIL_CRISPNESS);
            setResets((count) => count + 1);
          }}
        />
      )}
      icon={kind === 'image' ? Scaling : Sparkles}
      initialFocusRef={widthInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`${document.name.trim() || 'Untitled'} · ${dimensionText(document.width, document.height)}`}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceStyle={sheetStyle}
      surfaceWidthClass={FRAME_SHEET_WIDTH_CLASS}
      title={copy.title}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (unchanged || draftProblem) return;
          onSubmit({
            ...shown.size,
            ...(shown.dpi === document.dpi ? {} : { dpi: shown.dpi }),
            ...(method === 'hard' && !sameSize ? { sampling: 'nearest' as const } : {}),
            ...(usesDetail ? { detail: crispness / 100 } : {}),
          });
          onOpenChange(false);
        }}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Dimensions</div>
            <ToggleGroup
              items={SIZE_UNIT_ITEMS.map((item) => (resamples || isPrintUnit(item.value) ? item
                : { ...item, disabled: true, disabledReason: SIZE_ONLY_COPY.pixelsHeld }))}
              label="Unit"
              onValueChange={(next) => setUnit(next as SizeUnit)}
              value={unit}
            />
          </div>
          <div className="space-y-2" key={resets}>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
              {sideField('width', widthInputRef)}
              {/* The name stays "Keep proportions" in both states; aria-pressed carries on/off. */}
              <TooltipIconButton
                active={ratio !== null}
                className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                disabled={!resamples}
                label={SIZE_ONLY_COPY.link}
                onClick={() => setRatio(ratio === null ? shown.size.width / shown.size.height : null)}
                side="bottom"
                size="sm"
                tooltip={ratio === null ? SIZE_ONLY_COPY.unlinked : SIZE_ONLY_COPY.link}
              >
                {ratio === null ? <Unlink2 aria-hidden size={14} /> : <Link2 aria-hidden size={14} />}
              </TooltipIconButton>
              {sideField('height')}
            </div>
            {resamples ? (
              <div className="grid"><ToggleGroup
                items={SCALE_PERCENTS.map((percent) => {
                  const fits = Math.max(document.width, document.height) * percent / 100 <= maxPx;
                  return {
                    ariaLabel: `Scale to ${String(percent)}%`, disabled: !fits,
                    disabledReason: `This device allows up to ${maxPx.toLocaleString('en-US')} px a side`,
                    label: `${String(percent)}%`, value: `${String(percent)}%`,
                  };
                })}
                label="Scale"
                onValueChange={scaleTo}
                value={SCALE_PERCENTS.map((percent) => `${String(percent)}%`).find((percent) => {
                  const scaled = scaledSize(document, percent);
                  return scaled.width === shown.size.width && scaled.height === shown.size.height;
                }) ?? ''}
              /></div>
            ) : null}
            {kind === 'image' && resamples && unit === 'px' ? (
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-[11px] text-secondary">Web width</span>
                <div className="grid flex-1"><ToggleGroup
                  items={WEB_WIDTHS_PX.map((px) => ({
                    ariaLabel: `Set width to ${px.toLocaleString('en-US')} px`,
                    disabled: px > maxPx,
                    disabledReason: `This device allows up to ${maxPx.toLocaleString('en-US')} px a side`,
                    label: `${String(px)} px`,
                    value: String(px),
                  }))}
                  label="Common web widths"
                  onValueChange={(next) => {
                    const width = Number(next);
                    if (Number.isFinite(width) && width > 0) commit('width', width);
                  }}
                  value={WEB_WIDTHS_PX.map(String).find((value) => Number(value) === shown.size.width) ?? ''}
                /></div>
              </div>
            ) : null}
            {kind === 'image' ? (
              <div className="w-[200px]"><DraftNumberInput
                aria-label="Resolution in pixels per inch"
                label="Resolution"
                math
                max={MAX_SIZE_DPI}
                min={MIN_IMAGE_DPI}
                onClamp={(typed, kept) => setNotice(clampNoticeText('Resolution', typed, kept, 'ppi'))}
                onCommit={(value) => commit('resolution', value)}
                onDraftProblem={(problem) => {
                  setNotice(null);
                  setDraftProblem(problem ? draftProblemText('Resolution', problem, 'ppi') : null);
                }}
                onDraftValue={(value) => type('resolution', value)}
                unit="ppi"
                value={Math.round(figureFor('resolution').dpi * 100) / 100}
              /></div>
            ) : null}
          </div>
          <ClampNotice text={draftProblem ?? notice} tone={draftProblem ? 'error' : 'info'} />
        </div>
        {kind === 'image' ? (
          <div className="space-y-1">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <Checkbox checked={resamples} label={SIZE_ONLY_COPY.resample} onChange={(event) => resample(event.currentTarget.checked)} />
              <ToggleGroup
                items={RESAMPLE_ITEMS.map((item) => (resamples ? item : { ...item, disabled: true, disabledReason: SIZE_ONLY_COPY.pixelsHeld }))}
                label="Resampling"
                onValueChange={(next) => setMethod(next as ResampleMethod)}
                value={method}
              />
            </div>
            {showsDetail ? (
              <div className="flex min-h-8 items-center gap-6">
                <Checkbox checked={detail} label={SIZE_ONLY_COPY.detail} onChange={(event) => setDetail(event.currentTarget.checked)} />
                {detail ? (
                  <div className="flex min-w-0 flex-1 items-center gap-3 text-[12px] leading-4 text-secondary">
                    <span aria-hidden="true">{SIZE_ONLY_COPY.natural}</span>
                    <Slider ariaLabel={SIZE_ONLY_COPY.crispness} defaultValue={DEFAULT_DETAIL_CRISPNESS} label={SIZE_ONLY_COPY.detail} onChange={setCrispness} value={crispness} />
                    <span aria-hidden="true">{SIZE_ONLY_COPY.crisp}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {/* Always drawn, at the photo's own size too, so the dialog holds still while a figure is typed. */}
        <div aria-label="New size" className="space-y-2.5 rounded-floating bg-control-fill p-3" role="group">
          <SizeMiniature height={96} photo={document} target={shown.size} thumbnail={thumbnail} width={344} />
          <div aria-live="polite" className="numeric flex items-baseline justify-between gap-3 text-[12px] leading-4 text-primary">
            <span className="font-medium">
              {sameSize ? dimensionText(document.width, document.height)
                : arrowText(dimensionText(document.width, document.height, ''), dimensionText(shown.size.width, shown.size.height))}
            </span>
            <span>{scaleText(document, shown.size)}</span>
          </div>
          <SizeFacts dpi={shown.dpi} size={shown.size} source={document} unit={unit} />
        </div>
        <p className="min-h-4 text-[12px] leading-4 text-secondary">{note}</p>
        {/* Keeps DraftNumberInput Enter-to-submit wired while the visible submit lives in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}

/** "Resolution set to 737.28 ppi, the most that keeps the photo within the 16,384 px maximum." */
function resolutionStopNotice(dpi: number, maxPx: number): string {
  return `Resolution set to ${dpi.toLocaleString('en-US')} ppi, the most that keeps the photo within the ${maxPx.toLocaleString('en-US')} px maximum.`;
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
