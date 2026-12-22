import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeftRight, Check, FilePlus2 } from 'lucide-react';

import {
  DOCUMENT_SIZE_PRESETS,
  documentSetupSummary,
  presetMatchesSize,
  presetSizeLabel,
} from '@/lib/document/documentPresets';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { NewDocumentFill } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, DraftNumberInput, TooltipIconButton } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { LAYER_FILL_DIALOG_WIDTH_CLASS, LayerFillChoice } from './LayerFillChoice';
import { ClampNotice, clampNoticeText, SizeFields } from './SizeOnlyDialog';

/** The page itself, drawn to the preset's proportions inside a 16 px box. */
function PresetShape({ height, width }: { height: number; width: number }) {
  const scale = 16 / Math.max(width, height);
  return (
    <span
      className="block rounded-[2px] border-[1.5px] border-current"
      style={{ height: `${(height * scale).toFixed(1)}px`, width: `${(width * scale).toFixed(1)}px` }}
    />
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

interface DocumentSizeDialogProps {
  actionLabel: string;
  fill: NewDocumentFill;
  height: number;
  includeDpi?: boolean;
  onFillChange: (fill: NewDocumentFill) => void;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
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
          onSubmit();
        }}
      >
        {/* Keeps DraftNumberInput Enter-to-submit wired while the visible submit lives in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />

        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>Presets</div>
          <div className="grid grid-cols-3 gap-2">
            {DOCUMENT_SIZE_PRESETS.map((preset) => {
              const active = presetMatchesSize(preset, width, height, includeDpi ? dpi : undefined);

              return (
                <button
                  aria-pressed={active}
                  className={[
                    'focus-ring relative flex min-w-0 flex-col items-start gap-1 rounded-floating p-3 text-left transition-[background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro active:scale-[.98]',
                    active
                      ? 'bg-accent-surface [&:not(:focus-visible)]:shadow-[inset_0_0_0_1.5px_var(--accent)]'
                      : 'bg-control-fill hover:bg-control-fill-hover [&:not(:focus-visible)]:shadow-[inset_0_0_0_1px_var(--hairline)]',
                  ].join(' ')}
                  key={preset.label}
                  onClick={() => applySize(preset)}
                  type="button"
                >
                  <span
                    aria-hidden="true"
                    className={`mb-0.5 flex h-7 w-7 items-center justify-center rounded ${
                      active ? 'bg-action text-on-action' : 'bg-control-fill-hover text-secondary'
                    }`}
                  >
                    <PresetShape height={preset.height} width={preset.width} />
                  </span>
                  <span className="max-w-full break-words text-[13px] font-medium leading-4 text-primary">
                    {preset.label}
                  </span>
                  <span className="numeric max-w-full break-words text-[12px] leading-4 tabular-nums text-secondary">
                    {presetSizeLabel(preset)}
                  </span>
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute right-2 top-2 flex h-4 w-4 animate-pop-in items-center justify-center rounded-full bg-action text-on-action"
                    >
                      <Check className="h-2.5 w-2.5" strokeWidth={3} />
                    </span>
                  ) : null}
                </button>
              );
            })}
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
      </form>
    </Dialog>
  );
}
