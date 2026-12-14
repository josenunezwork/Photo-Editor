import { useRef, useState, type Ref } from 'react';

import { Dialog, DialogButtons, DraftNumberInput, Select, Slider, ToggleGroup } from '@/ui/primitives';
import {
  COLOR_RANGE_CRITERION_OPTIONS,
  COLOR_RANGE_MODE_OPTIONS,
  type ColorRangeSettings,
} from '@/lib/color/colorRange';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import type { SelectionBounds, SelectionCombineMode } from '@/model/Selection';

import { COLOR_RANGE_COPY as COPY } from './colorRangeDialogCopy';
import { ClampNotice, clampNoticeText } from './SizeOnlyDialog';

const ROW_CLASS = 'grid grid-cols-[88px_1fr] items-center gap-2';
const ROW_LABEL_CLASS = 'text-[11px] text-muted';

/**
 * A label-grid row holding a slider and its number field, laid out like the
 * Inspector's ScalarSliderControl (slider, then a 68px field). The unit cell is
 * always present so Threshold and Feather line up whether or not they carry one.
 * The slider moves the setting live; the field commits once on blur or Enter.
 */
function SliderFieldRow({
  inputRef,
  label,
  max,
  onChange,
  unit,
  value,
}: {
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  max: number;
  onChange: (value: number) => void;
  unit?: string;
  value: number;
}) {
  // Why a typed number was moved into range; cleared by the next commit.
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <>
      <div className={ROW_CLASS}>
        <span className={ROW_LABEL_CLASS}>{label}</span>
        <div className="grid grid-cols-[1fr_68px_16px] items-center gap-2">
          <Slider label={label} max={max} min={0} onChange={onChange} step={1} value={value} />
          <DraftNumberInput
            aria-label={label}
            inputRef={inputRef}
            label=""
            max={max}
            min={0}
            onClamp={(typed, committed) => setNotice(clampNoticeText(label, typed, committed, unit))}
            onCommit={(next) => { setNotice(null); onChange(next); }}
            value={value}
          />
          <span className="text-[11px] text-secondary">{unit ?? ''}</span>
        </div>
      </div>
      <ClampNotice text={notice} />
    </>
  );
}

/**
 * Select ▸ Color Range. Presentational only: ColorRangeDialogHost owns the
 * store-backed open state, live preview, and committed submit lifecycle.
 */
export function ColorRangeDialog({
  documentWidth,
  onOpenChange,
  onSettingsChange,
  onSubmit,
  open,
  settings,
  submitError = null,
  submitting = false,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  onOpenChange: (open: boolean) => void;
  onSettingsChange: (patch: Partial<ColorRangeSettings>) => void;
  onSubmit: () => void;
  open: boolean;
  previewBounds: SelectionBounds | null;
  settings: ColorRangeSettings;
  submitError?: string | null;
  /** A submit is computing; the action refuses presses until it settles. */
  submitting?: boolean;
}) {
  const thresholdInputRef = useRef<HTMLInputElement>(null);
  const noDocument = documentWidth === null;

  return (
    <Dialog
      description={COPY.description}
      initialFocusRef={thresholdInputRef}
      onOpenChange={onOpenChange}
      open={open}
      title={COPY.title}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          // The action stays focusable while unavailable, so refuse here too.
          if (!noDocument && !submitting) onSubmit();
        }}
      >
        <div className={ROW_CLASS}>
          <label className={ROW_LABEL_CLASS} htmlFor="color-range-reference">
            {COPY.reference}
          </label>
          <div className="flex items-center gap-2">
            <input
              aria-label={COPY.referenceAria}
              className="h-7 w-12 cursor-pointer rounded border border-border bg-transparent p-0"
              id="color-range-reference"
              onChange={(event) => onSettingsChange({ color: event.currentTarget.value })}
              type="color"
              value={settings.color}
            />
            <span className="numeric text-[11px] uppercase text-secondary">{settings.color}</span>
          </div>
        </div>
        <div className={ROW_CLASS}>
          <span className={ROW_LABEL_CLASS}>{COPY.selectBy}</span>
          <Select
            label={COPY.selectByAria}
            onChange={(value) => onSettingsChange({ criterion: value as SelectCriterion })}
            options={COLOR_RANGE_CRITERION_OPTIONS.map((option) => ({ ...option }))}
            value={settings.criterion}
          />
        </div>
        <div className={ROW_CLASS}>
          <span className={ROW_LABEL_CLASS}>{COPY.combine}</span>
          <ToggleGroup
            coarse="floor"
            items={COLOR_RANGE_MODE_OPTIONS.map((option) => ({
              ariaLabel: COPY.combineItemAria(option.label),
              label: option.label,
              value: option.value,
            }))}
            label={COPY.combineAria}
            onValueChange={(value) => onSettingsChange({ mode: value as SelectionCombineMode })}
            value={settings.mode}
          />
        </div>
        <SliderFieldRow
          inputRef={thresholdInputRef}
          label={COPY.threshold}
          max={255}
          onChange={(threshold) => onSettingsChange({ threshold })}
          value={settings.threshold}
        />
        <SliderFieldRow
          label={COPY.feather}
          max={256}
          onChange={(feather) => onSettingsChange({ feather })}
          unit={COPY.pixelsUnit}
          value={settings.feather}
        />
        <div className={ROW_CLASS}>
          <span className={ROW_LABEL_CLASS}>{COPY.edge}</span>
          <ToggleGroup
            coarse="floor"
            items={[
              { ariaLabel: COPY.edgeSmoothAria, label: COPY.edgeSmooth, value: 'on' },
              { ariaLabel: COPY.edgeHardAria, label: COPY.edgeHard, value: 'off' },
            ]}
            label={COPY.edgeAria}
            onValueChange={(value) => onSettingsChange({ antialias: value === 'on' })}
            value={settings.antialias ? 'on' : 'off'}
          />
        </div>
        {submitError ? (
          <div className="rounded border border-danger bg-danger-surface px-3 py-2 text-[11px] leading-5 text-primary" role="alert">
            {submitError}
          </div>
        ) : null}
        {submitting ? (
          <p className="text-right text-[11px] text-muted" role="status">
            {COPY.selecting}
          </p>
        ) : noDocument ? (
          // DialogButtons owns the footer, so the reason sits directly above the
          // disabled action, aligned with it, rather than leaving it unexplained.
          <p className="text-right text-[11px] text-muted" data-color-range-disabled-reason="">
            {COPY.noDocumentReason}
          </p>
        ) : null}
        <DialogButtons actionLabel={COPY.action} disabled={noDocument || submitting} disabledReason={submitting ? COPY.selecting : COPY.noDocumentReason} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
