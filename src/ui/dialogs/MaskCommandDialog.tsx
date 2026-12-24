import { ArrowRight, Copy, Eye, Feather, Layers, SquareDashed, TriangleAlert } from 'lucide-react';
import { Contrast } from '@/ui/icons/moreIcons';
import { useId, useRef, useState, type CSSProperties } from 'react';
import { shortenName } from '@/lib/shell/copyFormat';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, DraftNumberInput, Select, Slider } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_RESET_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { MASK_COMMAND_COPY as COPY } from './maskCommandCopy';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetStyle } from './photoSheet';
import { useMaskPropertyPreview } from './useMaskPropertyPreview';
import { closeMaskCommand, maskCopyDestinations, type MaskCommandRequest } from './maskCommandStore';

const FEATHER_MAX = 1000;
const DENSITY_MAX = 100;

const CHECKER_STYLE: CSSProperties = {
  backgroundColor: 'var(--bg-inset)',
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '10px 10px',
};

const SUBMIT_REASON_CLASS =
  'aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

/** Menu labels carry a trailing ellipsis; dialog titles must not. */
function dialogTitleFromCommand(menuLabel: string): string {
  return menuLabel.replace(/(?:\.\.\.|…)+$/u, '');
}

function MaskPropertyPreview({
  density,
  initialValue,
  layer,
  maskThumb,
  unit,
  value,
}: {
  density: boolean;
  initialValue: number;
  layer: Layer;
  maskThumb?: string;
  unit: string;
  value: number;
}) {
  const filterId = useId();
  const currentFeather = Math.round((layer.maskProperties?.feather ?? 0) * 10) / 10;
  const currentDensity = Math.round((layer.maskProperties?.density ?? 1) * 1000) / 10;
  const previewFeather = density ? currentFeather : value;
  const previewDensity = density ? value : currentDensity;

  // `layerThumbnails[id].mask` already captures `effectiveMask(layer)` (current feather, density,
  // and inversion). Layer only the additional blur or fade over it so nothing double-applies.
  const extraBlurPx = !density && value > initialValue
    ? Math.min(10, Math.sqrt(value - initialValue) * 0.65)
    : 0;
  const relativeOpacity = density && initialValue > 0 && value < initialValue
    ? Math.max(0, Math.min(1, value / initialValue))
    : 1;
  const fallbackBlur = Math.min(7, Math.sqrt(Math.max(0, previewFeather)) * 0.45);
  const fallbackFade = Math.max(0, Math.min(1, 1 - previewDensity / 100));

  const headline = density
    ? value === 100
      ? 'Full strength'
      : value === 0
        ? 'Hides nothing'
        : `${value}% strength`
    : value === 0
      ? 'Sharp edge'
      : `${value} px soft edge`;

  const comparison = value !== initialValue
    ? `${initialValue} ${unit} → ${value} ${unit}`
    : 'No change yet';

  const metaParts = [
    density ? `Feather ${currentFeather} px` : `Density ${currentDensity}%`,
    ...(layer.maskProperties?.inverted ? ['Inverted'] : []),
    ...(!layer.maskEnabled ? ['Mask off'] : []),
  ];

  return (
    <section
      aria-label="Mask preview"
      className="flex items-center gap-3 rounded-floating bg-control-fill p-3"
      data-mask-command-preview={density ? 'density' : 'feather'}
    >
      <div
        className="relative flex h-[54px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded bg-white ring-1 ring-inset ring-hairline"
        data-mask-command-preview-thumb={maskThumb ? 'layer' : 'sample'}
      >
        {maskThumb ? (
          <img
            alt=""
            className="h-full w-full object-cover transition-[filter,opacity] duration-150 ease-pro motion-reduce:transition-none"
            draggable={false}
            src={maskThumb}
            style={{
              filter: extraBlurPx > 0 ? `blur(${extraBlurPx.toFixed(1)}px)` : undefined,
              opacity: relativeOpacity,
              transform: extraBlurPx > 0 ? 'scale(1.06)' : undefined,
            }}
          />
        ) : (
          <svg aria-hidden="true" className="h-full w-full" viewBox="0 0 72 54">
            <defs>
              <filter id={filterId} x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation={fallbackBlur.toFixed(2)} />
              </filter>
            </defs>
            <rect fill="#18181b" height="54" width="72" x="0" y="0" />
            <circle cx="36" cy="27" fill="#ffffff" filter={fallbackBlur > 0 ? `url(#${filterId})` : undefined} r="15" />
            {fallbackFade > 0 ? <rect fill="#ffffff" fillOpacity={fallbackFade.toFixed(2)} height="54" width="72" x="0" y="0" /> : null}
          </svg>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="break-words text-[13px] font-medium leading-4 tabular-nums text-primary">{headline}</p>
        <p className="break-words text-[12px] leading-4 tabular-nums text-secondary">{comparison}</p>
        <p className="break-words text-[11px] leading-4 tabular-nums text-muted">{metaParts.join(' · ')}</p>
      </div>
    </section>
  );
}

function MaskCopyPreview({
  destination,
  destinationOrdinal,
  destinationThumb,
  emptyReason,
  maskThumb,
}: {
  destination: Layer | undefined;
  emptyReason: string;
  destinationOrdinal: number;
  destinationThumb?: string;
  maskThumb?: string;
}) {
  return (
    <section
      aria-label="Mask copy preview"
      className="flex items-center gap-3 rounded-floating bg-control-fill p-3"
      data-mask-command-preview="copyTo"
    >
      <div className="flex shrink-0 items-center gap-2">
        <div
          className="flex h-10 w-[52px] items-center justify-center overflow-hidden rounded ring-1 ring-inset ring-hairline"
          data-mask-command-source-thumb={maskThumb ? 'layer' : 'empty'}
          style={CHECKER_STYLE}
        >
          {maskThumb ? (
            <img alt="" className="h-full w-full object-cover" draggable={false} src={maskThumb} />
          ) : (
            <SquareDashed aria-hidden="true" className="h-4 w-4 text-muted" strokeWidth={2} />
          )}
        </div>
        <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} />
        <div
          className="flex h-10 w-[52px] items-center justify-center overflow-hidden rounded ring-1 ring-inset ring-hairline"
          data-mask-command-dest-thumb={destinationThumb ? 'layer' : 'empty'}
          style={CHECKER_STYLE}
        >
          {destinationThumb ? (
            <img alt="" className="h-full w-full object-cover" draggable={false} src={destinationThumb} />
          ) : (
            <Layers aria-hidden="true" className="h-4 w-4 text-muted" strokeWidth={2} />
          )}
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="truncate text-[13px] font-medium text-primary">
          {destination ? `${destinationOrdinal}. ${shortenName(destination.name)}` : 'No destination layer'}
        </p>
        {destination ? (
          destination.hasMask ? (
            <p className="flex items-center gap-1.5 text-[12px] leading-4 text-warn">
              <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
              <span className="min-w-0 flex-1 break-words">Replaces existing mask</span>
            </p>
          ) : (
            <p className="break-words text-[12px] leading-4 text-secondary">Adds a copy of this mask</p>
          )
        ) : (
          <p className="break-words text-[12px] leading-4 text-secondary">{emptyReason}</p>
        )}
      </div>
    </section>
  );
}

export function MaskCommandDialog({ request }: { request: MaskCommandRequest }) {
  const formId = useId();
  const reasonId = useId();
  const document = useEditorStore(state => state.document);
  const layerThumbnails = useEditorStore(state => state.layerThumbnails);
  const layer = request.document.layers.find(candidate => candidate.id === request.layerId)!;
  const destinations = maskCopyDestinations(request.document, layer.id);
  // Other layers exist but every one is locked or in a locked group: say so, not "add a layer".
  const noDestination = request.document.layers.length > 1 ? COPY.allDestinationsLocked : COPY.noDestination;
  const density = request.kind === 'density';
  const max = density ? DENSITY_MAX : FEATHER_MAX;
  const unit = density ? '%' : 'px';
  const defaultValue = density ? 100 : 0;
  const initialValue = density ? Math.round((layer.maskProperties?.density ?? 1) * 1000) / 10 : layer.maskProperties?.feather ?? 0;
  const [value, setValue] = useState(initialValue);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState(destinations[0]?.id ?? '');
  const fieldRef = useRef<HTMLInputElement>(null);
  const selectRef = useRef<HTMLButtonElement>(null);
  const current = document === request.document;
  const inRange = Number.isFinite(value) && value >= 0 && value <= max;
  // One line saying why the action is unavailable, so a disabled button is never silent.
  const reason = !current ? COPY.unavailable
    : request.kind === 'copyTo' ? (destinations.some(candidate => candidate.id === target) ? null : noDestination)
      : inRange ? null : density ? COPY.densityRange : COPY.featherRange;
  const title = dialogTitleFromCommand(request.kind === 'copyTo' ? COPY.copyTo : density ? COPY.density : COPY.feather);
  const layerName = layer.name.trim() || 'Untitled layer';
  const maskState = layer.maskEnabled ? 'Layer mask' : 'Mask off';
  const subtitle = request.kind === 'copyTo' ? `From ${layerName} · ${maskState}` : `${layerName} · ${maskState}`;
  const action = request.kind === 'copyTo' ? COPY.copyMask : density ? COPY.setDensity : COPY.setFeather;
  const label = density ? COPY.densityLabel : COPY.featherLabel;
  const displayLabel = label.split(' (')[0]!;
  const safeValue = Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
  const destination = destinations.find(candidate => candidate.id === target);
  const destinationOrdinal = destination ? request.document.layers.indexOf(destination) + 1 : 0;

  const [before, setBefore] = useState(false);
  const beforePress = useBeforePress({ onChange: setBefore, showing: before });
  const changes = request.kind !== 'copyTo' && current && inRange && value !== initialValue;
  useMaskPropertyPreview(request.document, layer.id, changes && !before ? (density ? { density: value / 100 } : { feather: value }) : null);
  const sheetStyle = usePhotoSheetStyle(request.kind !== 'copyTo');
  // Over the panels, like the filter dialogs, so the whole photo stays in sight.
  const seat = sheetStyle && { ...sheetStyle, right: 12 };
  const change = (next: number) => { setNotice(null); setBefore(false); setValue(next); };

  const submit = () => {
    if (reason !== null || useEditorStore.getState().document !== request.document) return;
    if (request.kind === 'copyTo') useEditorStore.getState().copyLayerMask(layer.id, target);
    else useEditorStore.getState().setLayerMaskProperties(layer.id, density ? { density: value / 100 } : { feather: value });
    closeMaskCommand();
  };

  const footer = (
    <>
      {request.kind === 'copyTo' ? null : (
        <button
          aria-disabled={value === defaultValue || undefined}
          className={DIALOG_RESET_BUTTON_CLASS}
          onClick={() => change(defaultValue)}
          type="button"
        >
          Reset
        </button>
      )}
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={closeMaskCommand}
        type="button"
      >
        {COPY.cancel}
      </button>
      {/* One element in both states, so focus survives the action turning on. */}
      <button
        aria-describedby={reason ? reasonId : undefined}
        aria-disabled={reason ? 'true' : undefined}
        className={reason ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
        data-dialog-form-submit=""
        form={formId}
        onClick={reason ? event => event.preventDefault() : undefined}
        title={reason ?? undefined}
        type="submit"
      >
        {action}
      </button>
      {reason ? (
        <span className="sr-only" id={reasonId}>
          {reason}
        </span>
      ) : null}
    </>
  );

  return (
    <Dialog
      footer={footer}
      icon={request.kind === 'copyTo' ? Copy : density ? Contrast : Feather}
      initialFocusRef={request.kind === 'copyTo' ? selectRef : fieldRef}
      onOpenChange={open => { if (!open) closeMaskCommand(); }}
      open
      {...(request.kind === 'copyTo' ? {} : {
        overlayClassName: PHOTO_SHEET_OVERLAY_CLASS, surfaceStyle: seat, surfaceWidthClass: 'w-[min(340px,calc(100vw-24px))]',
      })}
      subtitle={subtitle}
      title={title}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onKeyDownCapture={event => { if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation(); }}
        onSubmit={event => { event.preventDefault(); submit(); }}
      >
        {/* Keeps DraftNumberInput Enter-to-submit and out-of-range clamp interception active with a pinned footer. */}
        <button aria-hidden="true" className="hidden" data-dialog-form-submit="" tabIndex={-1} type="submit" />

        {request.kind === 'copyTo' ? (
          <>
            <MaskCopyPreview
              destination={destination}
              destinationOrdinal={destinationOrdinal}
              destinationThumb={destination ? layerThumbnails[destination.id]?.layer : undefined}
              emptyReason={noDestination}
              maskThumb={layerThumbnails[layer.id]?.mask}
            />
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.destination}</div>
              <Select
                className="min-h-8 w-full"
                disabled={destinations.length === 0}
                label={COPY.destination}
                onChange={setTarget}
                options={destinations.map(candidate => {
                  const ordinal = request.document.layers.indexOf(candidate) + 1;
                  return {
                    ariaLabel: `${ordinal}. ${candidate.name}`,
                    label: `${ordinal}. ${shortenName(candidate.name)}`,
                    title: candidate.name,
                    value: candidate.id,
                  };
                })}
                triggerRef={selectRef}
                value={target}
              />
            </div>
          </>
        ) : (
          <>
            <MaskPropertyPreview
              density={density}
              initialValue={initialValue}
              layer={layer}
              maskThumb={layerThumbnails[layer.id]?.mask}
              unit={unit}
              value={safeValue}
            />
            <div className="space-y-1.5" data-mask-command-slider-row={request.kind}>
              <div className="flex items-center justify-between gap-2">
                <span
                  className="cursor-default select-none text-[12px] font-medium text-primary"
                  onDoubleClick={() => change(defaultValue)}
                  title={`Double-click to reset to ${defaultValue} ${unit}`}
                >
                  {displayLabel}
                </span>
                <div className="flex items-center gap-1.5">
                  <DraftNumberInput
                    aria-label={label}
                    className="selection:bg-action selection:text-on-action"
                    inputRef={fieldRef}
                    label=""
                    math
                    max={max}
                    min={0}
                    onClamp={(typed, committed) => setNotice(clampNoticeText(displayLabel, typed, committed, unit))}
                    onCommit={change}
                    step={1}
                    unit={unit}
                    value={value}
                    flush
                    variant="inline"
                  />
                </div>
              </div>
              <Slider
                fineDrag
                label={label}
                max={max}
                min={0}
                onChange={change}
                onThumbDoubleClick={() => change(defaultValue)}
                step={1}
                trackSpan={density ? undefined : [0, 100]}
                value={safeValue}
                valueText={`${safeValue} ${unit}`}
              />
              <ClampNotice text={notice} />
            </div>
            <div className="flex justify-end">
              <button
                aria-pressed={before}
                className={'focus-ring mo-press inline-flex h-7 select-none items-center gap-1.5 rounded px-2 text-[12px] font-medium disabled:opacity-50 '
                  + (before ? 'bg-action text-on-action' : 'text-primary hover:bg-button-fill')}
                disabled={!changes}
                title={before ? BEFORE_COPY.backTip : BEFORE_COPY.tip}
                {...beforePress}
                type="button"
              >
                <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                {BEFORE_COPY.before}
              </button>
            </div>
          </>
        )}
        {reason !== null ? <p role="status" className="text-[12px] leading-4 text-secondary">{reason}</p> : null}
      </form>
    </Dialog>
  );
}
