import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, FilePlus2 } from 'lucide-react';

import {
  DOCUMENT_SIZE_PRESETS,
  documentSetupSummary,
  presetMatchesSize,
  type DocumentSizePreset,
} from '@/lib/document/documentPresets';
import { loadRecentCanvasSizes, rememberCanvasSize } from '@/lib/recent/recentCanvasSizes';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { NewDocumentFill } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { Dialog, DraftNumberInput, TooltipIconButton } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { LAYER_FILL_DIALOG_WIDTH_CLASS, LayerFillChoice } from './LayerFillChoice';
import { ClampNotice, clampNoticeText, SizeFields } from './SizeOnlyDialog';

const [HD, LETTER, SQUARE] = DOCUMENT_SIZE_PRESETS;

/** The hub offers three of these; here there is room for what people make: a row for screens, a row to show or print. */
const PRESETS: readonly DocumentSizePreset[] = [
  { dpi: 72, height: 1350, label: 'Post', width: 1080 },
  SQUARE,
  { dpi: 72, height: 1920, label: 'Story', width: 1080 },
  { dpi: 72, height: 500, label: 'Banner', width: 1500 },
  HD,
  { dpi: 300, height: 1200, label: 'Postcard', width: 1800 },
  LETTER,
  { dpi: 300, height: 3508, label: 'A4', width: 2480 },
];

/** The longer side of a drawn page; a very long one keeps a side that can still be seen. */
const PAGE_EDGE = 44;
const PAGE_LEAST = 5;

/** A size to start from, drawn as the page it makes. */
function SizeTile({ active, detail, height, label, onPick, width }: {
  active: boolean; detail: string; height: number; label: string; onPick: () => void; width: number;
}) {
  const scale = PAGE_EDGE / Math.max(width, height);
  const side = (px: number) => Math.max(PAGE_LEAST, Math.round(px * scale));
  return (
    <button
      aria-pressed={active}
      data-dialog-choice=""
      className={'flex min-w-0 flex-col items-center gap-0.5 rounded-floating px-0.5 pb-2 pt-2.5 text-center ' + choiceCard(active)}
      onClick={onPick}
      type="button"
    >
      <span aria-hidden="true" className="mb-1 grid h-11 place-items-center">
        <span
          className={`block rounded-[2px] border-[1.5px] transition-colors duration-150 ease-pro ${active ? 'border-accent bg-accent-surface-strong' : 'border-control bg-button-fill'}`}
          style={{ height: side(height), width: side(width) }}
        />
      </span>
      <span className={`numeric whitespace-nowrap font-medium leading-4 text-primary ${label.length > 9 ? 'text-[11px]' : 'text-[12px]'}`}>{label}</span>
      <span className="numeric whitespace-nowrap text-[11px] leading-4 text-secondary">{detail}</span>
    </button>
  );
}

const DOCUMENT_SIZE_COPY = {
  swap: 'Swap width and height',
  swapSame: 'Width and height are already the same',
  useOpenSize: 'Use Open Document’s Size',
} as const;

function formatInches(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(1);
}

function dpiPhysicalHint(width: number, height: number, dpi: number): string {
  const safeDpi = Math.max(1, dpi);
  const wIn = formatInches(Math.max(1, width) / safeDpi);
  const hIn = formatInches(Math.max(1, height) / safeDpi);
  return `Prints at ${wIn} × ${hIn} in`;
}

export interface DocumentSizeDialogProps {
  actionLabel: string;
  fill: NewDocumentFill;
  height: number;
  includeDpi?: boolean;
  onFillChange: (fill: NewDocumentFill) => void;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
  onStartFromDesign?: () => void;
  onSubmit: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  setDpi: (dpi: number) => void;
  title: string;
  width: number;
  dpi: number;
}

export function DocumentSizeDialog({
  actionLabel,
  dpi,
  fill,
  height,
  includeDpi = false,
  onFillChange,
  onHeightChange,
  onOpenChange,
  onStartFromDesign,
  onSubmit,
  onWidthChange,
  open,
  setDpi,
  title,
  width,
}: DocumentSizeDialogProps) {
  const formId = useId();
  const widthInputRef = useRef<HTMLInputElement>(null);
  // Why a typed size or DPI was moved into range. Held here, not in the fields,
  // so a preset can clear both; this component outlives a closed dialog, so a
  // close clears them too.
  const [sizeNotice, setSizeNotice] = useState<string | null>(null);
  const [dpiNotice, setDpiNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!open) {
      setSizeNotice(null);
      setDpiNotice(null);
    }
  }, [open]);

  // Read as it opens, so a canvas made meanwhile is there and the row never changes under the pointer.
  // A size that is one of the presets is a click away under its name.
  const recents = useMemo(() => (open
    ? loadRecentCanvasSizes().filter((size) => !PRESETS.some((preset) => presetMatchesSize(preset, size.width, size.height, size.dpi)))
    : []), [open]);

  // Read one number at a time, so a brush stroke behind the closed dialog does not re-render it.
  const openWidth = useEditorStore((state) => state.document?.width ?? null);
  const openHeight = useEditorStore((state) => state.document?.height ?? null);
  const openDpi = useEditorStore((state) => state.document?.dpi ?? null);
  const offersOpenSize = openWidth !== null && openHeight !== null
    && (openWidth !== width || openHeight !== height || (includeDpi && openDpi !== null && openDpi !== dpi));
  const applySize = (next: { width: number; height: number; dpi?: number | null }) => {
    setSizeNotice(null);
    setDpiNotice(null);
    onWidthChange(next.width);
    onHeightChange(next.height);
    if (includeDpi && next.dpi !== undefined && next.dpi !== null) setDpi(next.dpi);
  };

  const subtitle = includeDpi
    ? documentSetupSummary(width, height, dpi, fill)
    : `${dimensionText(width, height)} · Blank canvas`;

  const footer = (
    <>
      {onStartFromDesign ? (
        <button
          className="btn btn-ghost focus-ring mo-press mr-auto inline-flex h-8 items-center rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
          onClick={onStartFromDesign}
          type="button"
        >
          Or start from a design…
        </button>
      ) : null}
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={() => onOpenChange(false)}
        type="button"
      >
        Cancel
      </button>
      <button
        className={DIALOG_SUBMIT_BUTTON_CLASS}
        form={formId}
        type="submit"
      >
        {actionLabel}
      </button>
    </>
  );

  return (
    <Dialog
      footer={footer}
      icon={FilePlus2}
      initialFocusRef={widthInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={LAYER_FILL_DIALOG_WIDTH_CLASS}
      title={title}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          rememberCanvasSize({ dpi, height, width });
          onSubmit();
        }}
      >
        {recents.length > 0 ? (
          <div className="space-y-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Recent</div>
            <div className="grid grid-cols-5 gap-2">
              {recents.map((size) => (
                <SizeTile
                  active={presetMatchesSize({ ...size, label: '' }, width, height, includeDpi ? dpi : undefined)}
                  detail={`${String(size.dpi)} DPI`}
                  height={size.height}
                  key={[size.width, size.height, size.dpi].join(':')}
                  label={dimensionText(size.width, size.height, '')}
                  onPick={() => applySize(size)}
                  width={size.width}
                />
              ))}
            </div>
          </div>
        ) : null}
        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Presets</div>
          <div className="grid grid-cols-4 gap-2">
            {PRESETS.map((preset) => (
              <SizeTile
                active={presetMatchesSize(preset, width, height, includeDpi ? dpi : undefined)}
                detail={dimensionText(preset.width, preset.height, '')}
                height={preset.height}
                key={preset.label}
                label={preset.label}
                onPick={() => applySize(preset)}
                width={preset.width}
              />
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex min-h-7 items-center justify-between gap-2">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Dimensions</div>
            <div className="flex items-center gap-1">
              {offersOpenSize ? (
                <button
                  className="btn btn-ghost focus-ring mo-press inline-flex h-7 items-center rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
                  onClick={() => {
                    applySize({ width: openWidth, height: openHeight, dpi: openDpi });
                    // The button leaves once the sizes match, so focus goes to what it filled in.
                    widthInputRef.current?.focus();
                  }}
                  type="button"
                >
                  {DOCUMENT_SIZE_COPY.useOpenSize}
                </button>
              ) : null}
              <TooltipIconButton
                className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                disabled={width === height}
                label={DOCUMENT_SIZE_COPY.swap}
                onClick={() => applySize({ width: height, height: width })}
                side="top"
                size="sm"
                tooltip={width === height ? DOCUMENT_SIZE_COPY.swapSame : DOCUMENT_SIZE_COPY.swap}
              >
                <ArrowLeftRight aria-hidden size={14} />
              </TooltipIconButton>
            </div>
          </div>
          <SizeFields
            height={height}
            notice={sizeNotice}
            onHeightChange={onHeightChange}
            onNoticeChange={setSizeNotice}
            onWidthChange={onWidthChange}
            width={width}
            widthInputRef={widthInputRef}
          />
        </div>

        <div className="space-y-2.5">
          {includeDpi ? (
            // Same label column as Fill below, so the two single-field rows line up.
            <div className="grid grid-cols-[72px_1fr] items-center gap-2" data-document-size-row="dpi">
              <span aria-hidden="true" className="text-[12px] text-secondary">DPI</span>
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="w-24 shrink-0">
                  <DraftNumberInput
                    aria-label="DPI"
                    label=""
                    math
                    min={1}
                    max={1200}
                    onClamp={(typed, committed) => setDpiNotice(clampNoticeText('DPI', typed, committed))}
                    onCommit={(next) => {
                      setDpiNotice(null);
                      setDpi(next);
                    }}
                    value={dpi}
                  />
                </div>
                <span className="min-w-0 break-words text-[11px] leading-4 tabular-nums text-muted">
                  {dpiPhysicalHint(width, height, dpi)}
                </span>
              </div>
            </div>
          ) : null}
          {includeDpi ? <ClampNotice text={dpiNotice} /> : null}
          <div className="grid grid-cols-[72px_1fr] items-center gap-2" data-document-size-row="fill">
            <span className="text-[12px] text-secondary">Fill</span>
            <LayerFillChoice label="Document fill" onValueChange={onFillChange} value={fill} />
          </div>
        </div>
        {/* Keeps DraftNumberInput Enter-to-submit wired while the visible submit lives in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}
