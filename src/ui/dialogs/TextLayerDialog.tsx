import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Italic, Type } from 'lucide-react';

import { publishBridgedRecentColor } from '@/lib/recent/recentColors';
import { dimensionText } from '@/lib/shell/copyFormat';
import { textAlignToggleItems, textStyleToggleMeta } from '@/lib/shell/toolOptionControls';
import { startingTextFontSize, type TextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { FontBrowser } from '@/ui/panels/FontBrowser';
import { ColorSwatch, Dialog, DraftNumberInput, ToggleGroup, Tooltip } from '@/ui/primitives';
import { TextField } from '@/ui/primitives/TextField';
import { BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { TEXT_AREA_CLASS as SHARED_TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';

import { TEXT_LAYER_DIALOG_COPY } from './TextLayerDialog.copy';

const DIALOG_WIDTH_CLASS = 'w-[min(460px,calc(100vw-24px))]';

const TEXT_AREA_CLASS = SHARED_TEXT_AREA_CLASS.dialog + ' h-20 resize-none';

const DIALOG_SUBMIT_REASON_CLASS =
  'aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

const PREVIEW_MIN_FONT_PX = 11;
const PREVIEW_MAX_FONT_PX = 44;

const DARK_PREVIEW_BACKDROP: CSSProperties = {
  backgroundColor: '#232326',
  backgroundImage:
    'linear-gradient(45deg, rgba(255,255,255,0.055) 25%, transparent 25%),'
    + ' linear-gradient(-45deg, rgba(255,255,255,0.055) 25%, transparent 25%),'
    + ' linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.055) 75%),'
    + ' linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.055) 75%)',
  backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0',
  backgroundSize: '12px 12px',
};

const LIGHT_PREVIEW_BACKDROP: CSSProperties = {
  backgroundColor: '#f3f3f5',
  backgroundImage:
    'linear-gradient(45deg, rgba(0,0,0,0.05) 25%, transparent 25%),'
    + ' linear-gradient(-45deg, rgba(0,0,0,0.05) 25%, transparent 25%),'
    + ' linear-gradient(45deg, transparent 75%, rgba(0,0,0,0.05) 75%),'
    + ' linear-gradient(-45deg, transparent 75%, rgba(0,0,0,0.05) 75%)',
  backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0',
  backgroundSize: '12px 12px',
};

/**
 * Picks a dark or light studio canvas behind the live type specimen so near-white
 * default ink (#F2F2F4) stays legible in light mode and near-black ink stays
 * legible in dark mode.
 */
function prefersDarkPreviewBackdrop(color: string): boolean {
  const hex = color.trim().replace(/^#/u, '');
  let r = 242;
  let g = 242;
  let b = 244;

  if (hex.length === 3 || hex.length === 4) {
    r = parseInt(hex[0]! + hex[0]!, 16);
    g = parseInt(hex[1]! + hex[1]!, 16);
    b = parseInt(hex[2]! + hex[2]!, 16);
  } else if (hex.length === 6 || hex.length === 8) {
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
  } else {
    return true;
  }

  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return true;
  }

  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.45;
}

function previewSampleText(content: string, defaultContent?: string): string {
  const firstLine = content
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (firstLine) return firstLine;
  const fallback = defaultContent?.trim();
  return fallback || TEXT_LAYER_DIALOG_COPY.previewPlaceholder;
}

const STYLE_SEGMENT = `${BUTTON_SEGMENT} w-7 !px-0`;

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
  const formId = useId();
  const reasonId = useId();
  // Focus opens in the Text box: the words are what a new text layer is for, and
  // typing into Name (with "Text" selected) used to rename the layer instead.
  const textBoxRef = useRef<HTMLTextAreaElement>(null);
  const liveDocument = useEditorStore((state) => state.document);
  // Why the last typed number moved into its field's range. With onClamp set, the
  // first Enter on an out-of-range entry shows the kept value and this reason
  // instead of adding a layer at a size never on screen; the next Enter adds.
  const [clampNotice, setClampNotice] = useState<string | null>(null);
  const pickedColor = useRef<string | null>(null);
  useEffect(() => {
    setClampNotice(null);
    pickedColor.current = null;
  }, [open]);
  // Until the person picks a size, words start at the Text tool's size for this photo; the remembered one is for a small canvas.
  useLayoutEffect(() => {
    const { document, textFontSizeAutomatic } = useEditorStore.getState();
    if (open && document && textFontSizeAutomatic) onFontSizeChange(startingTextFontSize(document.width, document.height));
  }, [onFontSizeChange, open]);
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
  const submit = () => {
    if (!canCreate) return;
    const picked = pickedColor.current;
    onSubmit();
    if (picked) {
      pickedColor.current = null;
      publishBridgedRecentColor(picked);
    }
  };
  const boldMeta = textStyleToggleMeta('bold', bold);
  const italicMeta = textStyleToggleMeta('italic', italic);
  const missingReason = TEXT_LAYER_DIALOG_COPY.missingReason(hasName, hasText);
  const subtitle = liveDocument
    ? `${liveDocument.name.trim() || 'Untitled'} · ${dimensionText(liveDocument.width, liveDocument.height)}`
    : TEXT_LAYER_DIALOG_COPY.fallbackSubtitle;

  const darkBackdrop = prefersDarkPreviewBackdrop(color);
  const previewText = previewSampleText(content, defaultContent);
  const previewFontSize = Math.min(Math.max(Number.isFinite(fontSize) ? fontSize : 24, PREVIEW_MIN_FONT_PX), PREVIEW_MAX_FONT_PX);
  const previewLetterSpacing = Math.min(Math.max(Number.isFinite(letterSpacing) ? letterSpacing : 0, -4), 24);
  const previewLineHeight = Number.isFinite(lineHeight) ? lineHeight : 1.25;

  const footer = (
    <div className="flex w-full items-center justify-between gap-3">
      {/* Why Add is off, readable without hovering; nothing while it is on. */}
      {missingReason ? (
        <p className="min-w-0 text-[11px] leading-4 text-secondary" id={reasonId}>{missingReason}</p>
      ) : (
        <span aria-hidden="true" />
      )}
      <div className="flex shrink-0 items-center gap-2">
        <button
          className={DIALOG_CANCEL_BUTTON_CLASS}
          onClick={() => onOpenChange(false)}
          type="button"
        >
          Cancel
        </button>
        {/* One element in both states, so focus survives the action turning on. */}
        <button
          aria-describedby={missingReason ? reasonId : undefined}
          aria-disabled={missingReason ? 'true' : undefined}
          className={missingReason ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
          form={formId}
          onClick={missingReason ? (event) => event.preventDefault() : undefined}
          title={missingReason ?? undefined}
          type="submit"
        >
          Add Text Layer
        </button>
      </div>
    </div>
  );

  return (
    <Dialog
      footer={footer}
      icon={Type}
      initialFocusRef={textBoxRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_CLASS}
      title="Add Text Layer"
      tone="tool"
    >
      <form
        className="space-y-3.5"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div
          aria-label={TEXT_LAYER_DIALOG_COPY.previewLabel}
          className="flex h-[72px] w-full items-center overflow-hidden rounded-floating px-3.5 shadow-[inset_0_0_0_1px_var(--hairline)]"
          data-preview-backdrop={darkBackdrop ? 'dark' : 'light'}
          data-preview-placeholder={hasText ? undefined : 'true'}
          data-text-layer-preview=""
          role="region"
          style={darkBackdrop ? DARK_PREVIEW_BACKDROP : LIGHT_PREVIEW_BACKDROP}
        >
          <span
            className={hasText ? 'block w-full truncate whitespace-nowrap' : 'block w-full truncate whitespace-nowrap opacity-65'}
            data-text-layer-preview-sample=""
            style={{
              color,
              fontFamily,
              fontSize: `${previewFontSize.toString()}px`,
              fontStyle: italic ? 'italic' : 'normal',
              fontWeight: bold ? 700 : 400,
              letterSpacing: `${previewLetterSpacing.toString()}px`,
              lineHeight: previewLineHeight,
              textAlign: align,
            }}
          >
            {previewText}
          </span>
        </div>

        <div className="space-y-2.5">
          <TextField
            id="text-layer-name"
            label="Name"
            labelWidth={84}
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
          <label className="grid grid-cols-[84px_1fr] gap-2">
            <span className="pt-2 text-[12px] text-secondary">Text</span>
            <textarea
              className={TEXT_AREA_CLASS}
              onChange={(event) => onContentChange(event.currentTarget.value)}
              onKeyDown={(event) => {
                // Plain Enter is a newline here; Cmd/Ctrl+Enter is the same
                // commit chord the canvas text editor teaches. An IME confirm
                // must never submit, and a blank Name or Text still refuses.
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.altKey) return;
                event.preventDefault();
                submit();
              }}
              placeholder={defaultContent}
              ref={textBoxRef}
              value={content}
            />
          </label>
          <div className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-[12px] text-secondary">Font</span>
            <FontBrowser
              align="start"
              onChange={onFontFamilyChange}
              triggerClassName="!h-8 w-full !px-2.5 !text-[13px]"
              value={fontFamily}
            />
          </div>
          <div className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-[12px] text-secondary">Style</span>
            <div className="flex min-w-0 items-center gap-2">
              <div className={SEGMENT_TRACK}>
                <Tooltip content={boldMeta.tooltip} side="bottom">
                  <button
                    aria-label={boldMeta.ariaLabel}
                    aria-pressed={bold}
                    className={STYLE_SEGMENT}
                    data-state={bold ? 'on' : 'off'}
                    onClick={() => onBoldChange(!bold)}
                    type="button"
                  >
                    <Bold aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2.25} />
                  </button>
                </Tooltip>
                <Tooltip content={italicMeta.tooltip} side="bottom">
                  <button
                    aria-label={italicMeta.ariaLabel}
                    aria-pressed={italic}
                    className={STYLE_SEGMENT}
                    data-state={italic ? 'on' : 'off'}
                    onClick={() => onItalicChange(!italic)}
                    type="button"
                  >
                    <Italic aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2.25} />
                  </button>
                </Tooltip>
              </div>
              <div className="min-w-0 flex-1 [&_.control-segment]:flex-1 [&_.control-segmented]:flex [&_.control-segmented]:w-full">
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
              suffixes sit inside the trailing edge so every input left-aligns on the 84px track. */}
          <div className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-[12px] text-secondary">Size</span>
            <div className="relative min-w-0">
              <DraftNumberInput
                aria-label={TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel}
                className="!h-8 !text-[13px]"
                label=""
                math
                unit="px"
                max={2000}
                min={6}
                scrub={false}
                onClamp={noticeOnClamp('Size', 'px')}
                onCommit={commitWith(onFontSizeChange)}
                step={1}
                value={fontSize}
              />
            </div>
          </div>
          <div className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-[12px] text-secondary">Line height</span>
            <div className="relative min-w-0">
              <DraftNumberInput
                aria-label={TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel}
                className="!h-8 !text-[13px]"
                label=""
                math
                unit="×"
                max={3}
                min={0.5}
                scrub={false}
                onClamp={noticeOnClamp('Line height')}
                onCommit={commitWith(onLineHeightChange)}
                step={0.05}
                value={Math.round(lineHeight * 100) / 100}
              />
            </div>
          </div>
          <div className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-[12px] text-secondary">{TEXT_LAYER_DIALOG_COPY.letterSpacingRowLabel}</span>
            <div className="relative min-w-0">
              <DraftNumberInput
                aria-label={TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel}
                className="!h-8 !text-[13px]"
                label=""
                math
                unit="px"
                max={80}
                min={-20}
                scrub={false}
                onClamp={noticeOnClamp(TEXT_LAYER_DIALOG_COPY.letterSpacingRowLabel, 'px')}
                onCommit={commitWith(onLetterSpacingChange)}
                step={0.5}
                value={Math.round(letterSpacing * 10) / 10}
              />
            </div>
          </div>
          <div className="grid grid-cols-[84px_1fr] items-center gap-2">
            <span className="text-[12px] text-secondary">Color</span>
            <span className="inline-flex h-8 items-center gap-2.5 text-[12px] text-secondary">
              <ColorSwatch hideLabel label="Color" onChange={onColorChange} onClose={(next) => { pickedColor.current = next; }} value={color} />
              <span className="font-mono text-[12px] uppercase tabular-nums">{color}</span>
            </span>
          </div>
        </div>

        {clampNotice ? (
          <p aria-atomic="true" aria-live="polite" className="numeric text-[11px] leading-4 text-secondary" role="status">
            {clampNotice}
          </p>
        ) : null}
        {/* Keeps DraftNumberInput's Enter-to-submit and out-of-range clamp interception active with a pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}

function textAlignIcon(align: TextContent['align']) {
  const className = 'h-3.5 w-3.5';

  if (align === 'center') {
    return <AlignCenter aria-hidden="true" className={className} />;
  }

  if (align === 'right') {
    return <AlignRight aria-hidden="true" className={className} />;
  }

  if (align === 'justify') {
    return <AlignJustify aria-hidden="true" className={className} />;
  }

  return <AlignLeft aria-hidden="true" className={className} />;
}
