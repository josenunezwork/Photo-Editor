import { useEffect, useMemo, useRef, useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic } from 'lucide-react';

import { DialogButtons, Dialog, DraftNumberInput, Select, ToggleGroup, Tooltip } from '@/ui/primitives';
import { buildFontCatalog, primaryFontFamily } from '@/lib/shell/fontCatalog';
import { textAlignToggleItems, textStyleToggleMeta } from '@/lib/shell/toolStatus';
import type { TextContent } from '@/model/Layer';

import { TEXT_LAYER_DIALOG_COPY } from './TextLayerDialog.copy';

export function TextLayerDialog({
  align,
  bold,
  color,
  content,
  defaultContent,
  fontFamily,
  fontSize,
  italic,
  letterSpacing,
  lineHeight,
  name,
  onAlignChange,
  onBoldChange,
  onColorChange,
  onContentChange,
  onFontFamilyChange,
  onFontSizeChange,
  onItalicChange,
  onLetterSpacingChange,
  onLineHeightChange,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  align: TextContent['align'];
  bold: boolean;
  color: string;
  content: string;
  /** Shown as a placeholder; never used as the layer's text. */
  defaultContent?: string;
  fontFamily: string;
  fontSize: number;
  italic: boolean;
  letterSpacing: number;
  lineHeight: number;
  name: string;
  onAlignChange: (align: TextContent['align']) => void;
  onBoldChange: (bold: boolean) => void;
  onColorChange: (color: string) => void;
  onContentChange: (content: string) => void;
  onFontFamilyChange: (fontFamily: string) => void;
  onFontSizeChange: (fontSize: number) => void;
  onItalicChange: (italic: boolean) => void;
  onLetterSpacingChange: (letterSpacing: number) => void;
  onLineHeightChange: (lineHeight: number) => void;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  // Focus opens in the Text box: the words are what a new text layer is for, and
  // typing into Name (with "Text" selected) used to rename the layer instead.
  const textBoxRef = useRef<HTMLTextAreaElement>(null);
  // Why the last typed number moved into its field's range. With onClamp set, the
  // first Enter on an out-of-range entry shows the kept value and this reason
  // instead of adding a layer at a size never on screen; the next Enter adds.
  const [clampNotice, setClampNotice] = useState<string | null>(null);
  useEffect(() => setClampNotice(null), [open]);
  const commitWith = (commit: (value: number) => void) => (value: number) => {
    setClampNotice(null);
    commit(value);
  };
  const noticeOnClamp = (field: string, unit?: string) => (typed: number, committed: number) =>
    setClampNotice(TEXT_LAYER_DIALOG_COPY.clampNotice(field, typed, committed, unit));
  const hasName = name.trim().length > 0;
  // An empty Text box refuses Add: the placeholder is a hint, never the layer's words.
  const hasText = content.trim().length > 0;
  const canCreate = hasName && hasText;
  const boldMeta = textStyleToggleMeta('bold', bold);
  const italicMeta = textStyleToggleMeta('italic', italic);
  const fontOptions = useMemo(() => {
    const options = buildFontCatalog([], fontFamily).map(({ label, value }) => ({ label, value }));

    if (fontFamily.trim() && !options.some((option) => option.value === fontFamily)) {
      options.unshift({ label: primaryFontFamily(fontFamily), value: fontFamily });
    }

    return options;
  }, [fontFamily]);
  const missingReason = TEXT_LAYER_DIALOG_COPY.missingReason(hasName, hasText);

  return (
    <Dialog initialFocusRef={textBoxRef} open={open} onOpenChange={onOpenChange} title="Add Text Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canCreate) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="text-layer-name">Name</label>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            id="text-layer-name"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </div>
        <label className="grid grid-cols-[72px_1fr] gap-2 text-[12px] text-secondary">
          <span className="pt-1.5 text-[11px] text-muted">Text</span>
          <textarea
            className="focus-ring h-20 resize-none rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary"
            onChange={(event) => onContentChange(event.currentTarget.value)}
            placeholder={defaultContent}
            ref={textBoxRef}
            value={content}
          />
        </label>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Font</span>
          <Select
            label="Text font"
            onChange={onFontFamilyChange}
            options={fontOptions}
            value={fontFamily}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 md:grid md:grid-cols-[72px_auto_1fr]">
          <span className="w-[72px] shrink-0 text-[11px] text-muted md:w-auto">Style</span>
          <div className="flex overflow-hidden rounded border border-border bg-input">
            <Tooltip content={boldMeta.tooltip} side="bottom">
              <button
                aria-label={boldMeta.ariaLabel}
                aria-pressed={bold}
                className={textDialogStyleButtonClass(bold)}
                onClick={() => onBoldChange(!bold)}
                type="button"
              >
                <Bold aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            <Tooltip content={italicMeta.tooltip} side="bottom">
              <button
                aria-label={italicMeta.ariaLabel}
                aria-pressed={italic}
                className={textDialogStyleButtonClass(italic)}
                onClick={() => onItalicChange(!italic)}
                type="button"
              >
                <Italic aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
          <div className="basis-full md:basis-auto md:min-w-0">
            <div className="[&_[role=radio]]:px-1">
              <ToggleGroup
                coarse="floor"
                items={textAlignToggleItems().map((item) => ({
                  ...item,
                  icon: textAlignIcon(item.value as TextContent['align']),
                }))}
                label="Text alignment"
                onValueChange={(value) => onAlignChange(value as TextContent['align'])}
                value={align}
              />
            </div>
          </div>
        </div>
        {/* Draft-then-commit, as in the Image Size fields: a typed value is
            clamped into the field's own range on blur or Enter (min/max alone
            only hint, so Size 999 or Spacing -500 reached the new layer), the
            reason is shown below, and clearing a field restores its previous value instead of 0. The unit
            suffixes stay plain text, so label scrubbing is off. */}
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Size</span>
          <DraftNumberInput
            aria-label={TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel}
            label="px"
            max={400}
            min={6}
            scrub={false}
            onClamp={noticeOnClamp('Size', 'px')}
            onCommit={commitWith(onFontSizeChange)}
            step={1}
            value={fontSize}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Line height</span>
          <DraftNumberInput
            aria-label={TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel}
            label="×"
            max={3}
            min={0.5}
            scrub={false}
            onClamp={noticeOnClamp('Line height')}
            onCommit={commitWith(onLineHeightChange)}
            step={0.05}
            value={Math.round(lineHeight * 100) / 100}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">{TEXT_LAYER_DIALOG_COPY.letterSpacingRowLabel}</span>
          <DraftNumberInput
            aria-label={TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel}
            label="px"
            max={80}
            min={-20}
            scrub={false}
            onClamp={noticeOnClamp(TEXT_LAYER_DIALOG_COPY.letterSpacingRowLabel, 'px')}
            onCommit={commitWith(onLetterSpacingChange)}
            step={0.5}
            value={Math.round(letterSpacing * 10) / 10}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Color</span>
          <label className="flex h-8 cursor-pointer items-center gap-2 rounded border border-border bg-input px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary">
            <input
              className="h-4 w-6 cursor-pointer rounded border border-border bg-transparent p-0"
              onChange={(event) => onColorChange(event.currentTarget.value)}
              type="color"
              value={color}
            />
            <span className="font-mono text-[11px] uppercase">{color}</span>
          </label>
        </div>
        {clampNotice ? (
          <p aria-atomic="true" aria-live="polite" className="numeric text-[11px] leading-4 text-secondary" role="status">
            {clampNotice}
          </p>
        ) : null}
        {/* Why Create is off, readable without hovering; nothing while it is on. */}
        {missingReason ? <p className="text-[11px] text-secondary">{missingReason}</p> : null}
        <DialogButtons
          actionLabel="Add Text Layer"
          disabled={!canCreate}
          disabledReason={missingReason ?? undefined}
          onCancel={() => onOpenChange(false)}
        />
      </form>
    </Dialog>
  );
}

function textDialogStyleButtonClass(active: boolean): string {
  return [
    'focus-ring grid h-7 w-7 place-items-center border-r border-border text-secondary transition-colors duration-150 ease-pro last:border-r-0 hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11',
    active ? 'bg-active text-primary' : '',
  ].join(' ');
}

function textAlignIcon(align: TextContent['align']) {
  const className = 'h-3.5 w-3.5';

  if (align === 'center') {
    return <AlignCenter aria-hidden="true" className={className} />;
  }

  if (align === 'right') {
    return <AlignRight aria-hidden="true" className={className} />;
  }

  return <AlignLeft aria-hidden="true" className={className} />;
}
