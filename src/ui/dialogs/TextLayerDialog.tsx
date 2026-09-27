import { useMemo, useRef } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic } from 'lucide-react';

import { DialogButtons, Dialog, NumberInput, Select, ToggleGroup, Tooltip } from '@/ui/primitives';
import { textLayerSetupSummary } from '@/lib/text/textOptions';
import { buildFontCatalog, primaryFontFamily } from '@/lib/shell/fontCatalog';
import { textAlignToggleItems, textStyleToggleMeta } from '@/lib/shell/toolStatus';
import type { TextContent } from '@/model/Layer';

import { TEXT_LAYER_DIALOG_COPY } from './TextLayerDialog.copy';

export function TextLayerDialog({
  align,
  bold,
  color,
  content,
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
  const nameInputRef = useRef<HTMLInputElement>(null);
  const canCreate = name.trim().length > 0 && content.trim().length > 0;
  const boldMeta = textStyleToggleMeta('bold', bold);
  const italicMeta = textStyleToggleMeta('italic', italic);
  const fontOptions = useMemo(() => {
    const options = buildFontCatalog([], fontFamily).map(({ label, value }) => ({ label, value }));

    if (fontFamily.trim() && !options.some((option) => option.value === fontFamily)) {
      options.unshift({ label: primaryFontFamily(fontFamily), value: fontFamily });
    }

    return options;
  }, [fontFamily]);
  const setupSummary = textLayerSetupSummary({
    align,
    bold,
    color,
    content,
    fontFamily,
    fontSize,
    italic,
    letterSpacing,
    lineHeight,
    name,
  });

  return (
    <Dialog initialFocusRef={nameInputRef} open={open} onOpenChange={onOpenChange} title="Add Text Layer">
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
            ref={nameInputRef}
            value={name}
          />
        </div>
        <label className="grid grid-cols-[72px_1fr] gap-2 text-[12px] text-secondary">
          <span className="pt-1.5 text-[11px] text-muted">Text</span>
          <textarea
            className="focus-ring h-20 resize-none rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary"
            onChange={(event) => onContentChange(event.currentTarget.value)}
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
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Size</span>
          <NumberInput
            aria-label={TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel}
            label="Px"
            max={400}
            min={6}
            onChange={(event) => {
              const nextSize = event.currentTarget.valueAsNumber;

              if (Number.isFinite(nextSize)) {
                onFontSizeChange(nextSize);
              }
            }}
            step={1}
            value={fontSize}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Line</span>
          <NumberInput
            aria-label={TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel}
            label="Ht"
            max={3}
            min={0.5}
            onChange={(event) => {
              const nextLineHeight = event.currentTarget.valueAsNumber;

              if (Number.isFinite(nextLineHeight)) {
                onLineHeightChange(nextLineHeight);
              }
            }}
            step={0.05}
            value={Math.round(lineHeight * 100) / 100}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Track</span>
          <NumberInput
            aria-label={TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel}
            label="Px"
            max={80}
            min={-20}
            onChange={(event) => {
              const nextLetterSpacing = event.currentTarget.valueAsNumber;

              if (Number.isFinite(nextLetterSpacing)) {
                onLetterSpacingChange(nextLetterSpacing);
              }
            }}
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
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">New text layer</div>
          <div className="numeric break-words text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Create" disabled={!canCreate} onCancel={() => onOpenChange(false)} />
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
