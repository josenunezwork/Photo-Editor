import {
  CONVERT_MAX_KB,
  CONVERT_MAX_LONGEST_SIDE,
  CONVERT_MAX_PERCENT,
  CONVERT_MAX_QUALITY,
  CONVERT_MIN_KB,
  CONVERT_MIN_LONGEST_SIDE,
  CONVERT_MIN_PERCENT,
  CONVERT_MIN_QUALITY,
  type ConvertMetadataMode,
  type ConvertNamingMode,
  type ConvertOutputFormat,
  type ConvertPdfMode,
  type ConvertQualityMode,
  type ConvertSettings,
  type ConvertSizeMode,
} from '@/lib/export/convertPhotos/convertPhotosModel';
import { BUTTON_CHIP, BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Slider } from '@/ui/primitives/Slider';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';

import { CONVERT_PHOTOS_COPY as COPY } from './convertPhotosCopy';

export interface ConvertNumericDrafts {
  readonly longestSidePx: string;
  readonly percent: string;
  readonly maxKb: string;
  readonly startNumber: string;
}

const FORMAT_OPTIONS: readonly { readonly value: ConvertOutputFormat; readonly label: string }[] = [
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
  { value: 'avif', label: 'AVIF' },
  { value: 'pdf', label: 'PDF' },
];

const QUICK_KB_CAPS = [200, 500, 1000] as const;
const QUICK_PERCENTS = [25, 50, 75] as const;
const SEGMENT_FULL = '[&_.control-segmented]:grid [&_.control-segmented]:w-full';

export interface ConvertPhotosSettingsRailProps {
  readonly locked: boolean;
  readonly dragging: boolean;
  readonly entryCount: number;
  readonly totalInputBytes: number;
  readonly settings: ConvertSettings;
  readonly numericDrafts: ConvertNumericDrafts;
  readonly avifSupported: boolean;
  readonly isOnePdf: boolean;
  readonly isLossless: boolean;
  readonly staleResults: boolean;
  readonly willFlattenTransparency: boolean;
  readonly maybeTransparentInput: boolean;
  readonly flattenedCount: number;
  readonly unpreservedMetadataCount: number;
  readonly firstInputName: string | null;
  readonly firstPreviewName: string | null;
  readonly onAddMore: () => void;
  readonly onClearAll: () => void;
  readonly onUpdateSettings: (patch: Partial<ConvertSettings>) => void;
  readonly onUpdateNumericDraft: (field: keyof ConvertNumericDrafts, raw: string) => void;
  readonly onCommitStartNumberBlur: () => void;
}

export function ConvertPhotosSettingsRail({
  locked,
  dragging,
  entryCount,
  totalInputBytes,
  settings,
  numericDrafts,
  avifSupported,
  isOnePdf,
  isLossless,
  staleResults,
  willFlattenTransparency,
  maybeTransparentInput,
  flattenedCount,
  unpreservedMetadataCount,
  firstInputName,
  firstPreviewName,
  onAddMore,
  onClearAll,
  onUpdateSettings,
  onUpdateNumericDraft,
  onCommitStartNumberBlur,
}: ConvertPhotosSettingsRailProps) {
  const fieldClass = `${TEXT_FIELD_CLASS.dialog} mt-1`;
  const showFlattenedDone = !staleResults && flattenedCount > 0;
  const showTransparencyNote = showFlattenedDone || (willFlattenTransparency && maybeTransparentInput);
  const showUnpreservedMeta = !staleResults && settings.metadata === 'keep' && unpreservedMetadataCount > 0;

  return (
    <section
      aria-label="Conversion settings"
      className="min-w-0 space-y-3.5 pb-2 md:-mr-2 md:overflow-y-auto md:pr-2"
    >
      <fieldset disabled={locked} className="min-w-0 space-y-3.5">
        {/* Files summary bar */}
        <div className={`flex items-center gap-1.5 rounded-floating border border-dashed px-3 py-2 transition-colors duration-150 ease-pro ${dragging ? 'border-accent bg-accent-surface' : 'border-hairline bg-control-fill'}`}>
          <p className="mr-auto min-w-0 truncate text-[13px] font-medium tabular-nums text-primary">
            {COPY.filesCount(entryCount, totalInputBytes)}
          </p>
          <button type="button" className={BUTTON_SECONDARY} onClick={onAddMore}>
            {COPY.addMore}
          </button>
          <button type="button" className={BUTTON_GHOST} onClick={onClearAll}>
            {COPY.clearAll}
          </button>
        </div>

        {/* Format */}
        <div className={`space-y-1.5 ${SEGMENT_FULL}`}>
          <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sectionFormat}</h3>
          <ToggleGroup
            label={COPY.sectionFormat}
            value={settings.format}
            items={FORMAT_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
              disabled: opt.value === 'avif' && !avifSupported,
              disabledReason: opt.value === 'avif' && !avifSupported ? COPY.avifUnavailable : undefined,
            }))}
            onValueChange={(next) => onUpdateSettings({ format: next as ConvertOutputFormat })}
          />
          {settings.format === 'pdf' ? (
            <div className="space-y-2 pt-1">
              <ToggleGroup
                label={COPY.pdfModeLabel}
                value={settings.pdfMode}
                items={[
                  { value: 'one-file', label: COPY.pdfOneFile },
                  { value: 'one-each', label: COPY.pdfOneEach },
                ]}
                onValueChange={(next) => onUpdateSettings({ pdfMode: next as ConvertPdfMode })}
              />
              {isOnePdf ? (
                <label className="block text-[11px] text-muted">
                  {COPY.pdfNameLabel}
                  <input
                    type="text"
                    className={fieldClass}
                    value={settings.combinedPdfName}
                    onChange={(e) => onUpdateSettings({ combinedPdfName: e.target.value })}
                  />
                </label>
              ) : null}
            </div>
          ) : null}
          {showTransparencyNote ? (
            <p data-convert-transparency-note="" className="text-[11px] leading-4 text-secondary">
              {showFlattenedDone
                ? COPY.jpegTransparencyDone(flattenedCount)
                : settings.format === 'pdf'
                  ? COPY.pdfTransparencyNotice
                  : COPY.jpegTransparencyNotice}
            </p>
          ) : null}
        </div>

        {/* Size */}
        <div className={`space-y-1.5 ${SEGMENT_FULL}`}>
          <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sectionSize}</h3>
          <ToggleGroup
            label={COPY.sectionSize}
            value={settings.sizeMode}
            items={[
              { value: 'original', label: COPY.sizeOriginal },
              { value: 'longest-side', label: COPY.sizeLongestSide },
              { value: 'percent', label: COPY.sizePercent },
            ]}
            onValueChange={(next) => onUpdateSettings({ sizeMode: next as ConvertSizeMode })}
          />
          {settings.sizeMode === 'longest-side' ? (
            <div className="space-y-1 pt-0.5">
              <label className="block text-[11px] text-muted">
                {COPY.longestSideLabel}
                <input
                  type="number"
                  inputMode="numeric"
                  min={CONVERT_MIN_LONGEST_SIDE}
                  max={CONVERT_MAX_LONGEST_SIDE}
                  className={`${fieldClass} text-right tabular-nums`}
                  value={numericDrafts.longestSidePx}
                  onChange={(e) => onUpdateNumericDraft('longestSidePx', e.target.value)}
                />
              </label>
              <p className="text-[11px] leading-4 text-muted">{COPY.longestSideHint}</p>
            </div>
          ) : null}
          {settings.sizeMode === 'percent' ? (
            <div className="space-y-1.5 pt-0.5">
              <label className="block text-[11px] text-muted">
                {COPY.percentLabel}
                <input
                  type="number"
                  inputMode="numeric"
                  min={CONVERT_MIN_PERCENT}
                  max={CONVERT_MAX_PERCENT}
                  className={`${fieldClass} text-right tabular-nums`}
                  value={numericDrafts.percent}
                  onChange={(e) => onUpdateNumericDraft('percent', e.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PERCENTS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className={BUTTON_CHIP}
                    onClick={() => onUpdateNumericDraft('percent', String(pct))}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Quality / Max KB */}
        <div className={`space-y-1.5 ${SEGMENT_FULL}`}>
          <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sectionQuality}</h3>
          <ToggleGroup
            label={COPY.sectionQuality}
            value={settings.qualityMode}
            items={[
              { value: 'quality', label: isLossless ? COPY.modeLossless : COPY.modeQuality },
              { value: 'max-kb', label: COPY.modeMaxKb },
            ]}
            onValueChange={(next) => onUpdateSettings({ qualityMode: next as ConvertQualityMode })}
          />
          {settings.qualityMode === 'quality' ? (
            isLossless ? (
              <p className="text-[11px] leading-4 text-muted">{COPY.pngLosslessNote}</p>
            ) : (
              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-muted">{COPY.qualityLabel}</span>
                  <span className="font-medium tabular-nums text-primary">{settings.quality}%</span>
                </div>
                <Slider
                  label={COPY.qualityLabel}
                  min={CONVERT_MIN_QUALITY}
                  max={CONVERT_MAX_QUALITY}
                  step={1}
                  value={settings.quality}
                  defaultValue={85}
                  valueText={`${settings.quality}%`}
                  onChange={(value) => onUpdateSettings({ quality: Math.round(value) })}
                />
              </div>
            )
          ) : (
            <div className="space-y-1.5 pt-0.5">
              <label className="block text-[11px] text-muted">
                {isOnePdf ? COPY.maxKbPdfLabel : COPY.maxKbLabel}
                <input
                  type="number"
                  inputMode="numeric"
                  min={CONVERT_MIN_KB}
                  max={CONVERT_MAX_KB}
                  className={`${fieldClass} text-right tabular-nums`}
                  value={numericDrafts.maxKb}
                  onChange={(e) => onUpdateNumericDraft('maxKb', e.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_KB_CAPS.map((kb) => (
                  <button
                    key={kb}
                    type="button"
                    className={BUTTON_CHIP}
                    onClick={() => onUpdateNumericDraft('maxKb', String(kb))}
                  >
                    {kb >= 1000 ? `${kb / 1000} MB` : `${kb} KB`}
                  </button>
                ))}
              </div>
              <p className="text-[11px] leading-4 text-muted">{COPY.maxKbHint}</p>
            </div>
          )}
        </div>

        {/* Place and camera data */}
        <div className={`space-y-1.5 ${SEGMENT_FULL}`}>
          <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sectionMetadata}</h3>
          <ToggleGroup
            label={COPY.sectionMetadata}
            value={settings.metadata}
            items={[
              { value: 'remove', label: COPY.metadataRemove },
              { value: 'keep', label: COPY.metadataKeep },
            ]}
            onValueChange={(next) => onUpdateSettings({ metadata: next as ConvertMetadataMode })}
          />
          {settings.metadata === 'keep' ? (
            <p className="text-[11px] leading-4 text-muted">
              {settings.format === 'avif' || settings.format === 'pdf'
                ? COPY.metadataKeepUnsupported
                : COPY.metadataKeepHint}
            </p>
          ) : null}
          {showUnpreservedMeta ? (
            <p data-convert-metadata-note="" className="text-[11px] leading-4 text-secondary">
              {COPY.metadataUnpreservedDone(unpreservedMetadataCount)}
            </p>
          ) : null}
        </div>

        {/* File names */}
        {!isOnePdf ? (
          <div className={`space-y-1.5 ${SEGMENT_FULL}`}>
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sectionNames}</h3>
            <ToggleGroup
              label={COPY.sectionNames}
              value={settings.namingMode}
              items={[
                { value: 'original', label: COPY.namingOriginal },
                { value: 'suffix', label: COPY.namingSuffix },
                { value: 'number', label: COPY.namingNumber },
              ]}
              onValueChange={(next) => onUpdateSettings({ namingMode: next as ConvertNamingMode })}
            />
            {settings.namingMode === 'suffix' ? (
              <label className="block pt-0.5 text-[11px] text-muted">
                {COPY.suffixLabel}
                <input
                  type="text"
                  className={fieldClass}
                  value={settings.nameSuffix}
                  onChange={(e) => onUpdateSettings({ nameSuffix: e.target.value })}
                />
              </label>
            ) : null}
            {settings.namingMode === 'number' ? (
              <div className="grid grid-cols-[minmax(0,1fr)_84px] gap-2 pt-0.5">
                <label className="block text-[11px] text-muted">
                  {COPY.prefixLabel}
                  <input
                    type="text"
                    className={fieldClass}
                    value={settings.namePrefix}
                    onChange={(e) => onUpdateSettings({ namePrefix: e.target.value })}
                  />
                </label>
                <label className="block text-[11px] text-muted">
                  {COPY.startNumberLabel}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={99_999}
                    className={`${fieldClass} text-right tabular-nums`}
                    value={numericDrafts.startNumber}
                    onChange={(e) => onUpdateNumericDraft('startNumber', e.target.value)}
                    onBlur={onCommitStartNumberBlur}
                  />
                </label>
              </div>
            ) : null}
            {firstInputName && firstPreviewName && firstPreviewName !== firstInputName ? (
              <p className="truncate text-[11px] text-muted" title={COPY.namePreview(firstInputName, firstPreviewName)}>
                {COPY.namePreview(firstInputName, firstPreviewName)}
              </p>
            ) : null}
          </div>
        ) : null}
      </fieldset>
    </section>
  );
}
