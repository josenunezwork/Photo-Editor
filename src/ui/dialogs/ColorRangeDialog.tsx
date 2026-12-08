import { useRef } from 'react';

import { Dialog, DialogButtons, DraftNumberInput, Select, ToggleGroup } from '@/ui/primitives';
import {
  COLOR_RANGE_CRITERION_OPTIONS,
  COLOR_RANGE_MODE_OPTIONS,
  colorRangeSummary,
  type ColorRangeSettings,
} from '@/lib/color/colorRange';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import type { SelectionBounds, SelectionCombineMode } from '@/model/Selection';

/**
 * Select ▸ Color Range. Presentational only: ColorRangeDialogHost owns the
 * store-backed open state, live preview, and committed submit lifecycle.
 */
export function ColorRangeDialog({
  documentHeight,
  documentWidth,
  onOpenChange,
  onSettingsChange,
  onSubmit,
  open,
  previewBounds,
  settings,
  submitError = null,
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
}) {
  const summary = colorRangeSummary({ documentHeight, documentWidth, previewBounds, settings });
  const thresholdInputRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      description="Selects every pixel in the merged image within the threshold of the reference color."
      initialFocusRef={thresholdInputRef}
      onOpenChange={onOpenChange}
      open={open}
      title="Color Range"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="color-range-reference">
            Reference
          </label>
          <div className="flex items-center gap-2">
            <input
              aria-label="Color range reference color"
              className="h-7 w-12 cursor-pointer rounded border border-border bg-transparent p-0"
              id="color-range-reference"
              onChange={(event) => onSettingsChange({ color: event.currentTarget.value })}
              type="color"
              value={settings.color}
            />
            <span className="numeric text-[11px] uppercase text-secondary">{settings.color}</span>
          </div>
        </div>
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Select by</span>
          <Select
            label="Color range criterion"
            onChange={(value) => onSettingsChange({ criterion: value as SelectCriterion })}
            options={COLOR_RANGE_CRITERION_OPTIONS.map((option) => ({ ...option }))}
            value={settings.criterion}
          />
        </div>
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Combine</span>
          <ToggleGroup
            coarse="floor"
            items={COLOR_RANGE_MODE_OPTIONS.map((option) => ({
              ariaLabel: option.label + ' color range selection',
              label: option.label,
              value: option.value,
            }))}
            label="Color range combine mode"
            onValueChange={(value) => onSettingsChange({ mode: value as SelectionCombineMode })}
            value={settings.mode}
          />
        </div>
        <DraftNumberInput
          inputRef={thresholdInputRef}
          label="Threshold"
          max={255}
          min={0}
          onCommit={(threshold) => onSettingsChange({ threshold })}
          value={settings.threshold}
        />
        <DraftNumberInput
          label="Feather"
          max={256}
          min={0}
          onCommit={(feather) => onSettingsChange({ feather })}
          value={settings.feather}
        />
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Edge</span>
          <ToggleGroup
            coarse="floor"
            items={[
              { ariaLabel: 'Smooth color range edge', label: 'Smooth', value: 'on' },
              { ariaLabel: 'Hard color range edge', label: 'Hard', value: 'off' },
            ]}
            label="Color range edge antialiasing"
            onValueChange={(value) => onSettingsChange({ antialias: value === 'on' })}
            value={settings.antialias ? 'on' : 'off'}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Color range result guide</div>
          <div className="numeric break-words text-primary" data-color-range-summary="">{summary}</div>
        </div>
        {submitError ? (
          <div className="rounded border border-danger bg-danger-surface px-3 py-2 text-[11px] leading-5 text-primary" role="alert">
            {submitError}
          </div>
        ) : null}
        <DialogButtons actionLabel="Select Colors" disabled={documentWidth === null} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
