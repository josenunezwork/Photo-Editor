import { useId, useState } from 'react';

import { readBatchExportPresets } from '@/lib/library/batchExportPresets';
import { GHOST } from '@/ui/projects/projectButtonStyles';

import { BATCH_EXPORT_REVIEW_COPY } from './batchExportReviewCopy';
import { MIN_PRESET_BATCH } from './exportPresetBatch';

const COPY = BATCH_EXPORT_REVIEW_COPY.presets.several;
const FIELD_LABEL_CLASS = 'text-[12px] font-medium text-secondary';
const META_CLASS = 'text-[11px] leading-4 text-secondary';

/**
 * "Export with Several Presets…": a checklist of the saved presets. Ticking two or more makes the dialog's Export run
 * once per ticked preset, each into its own folder. Hiding the list clears the ticks, so the export is ordinary again.
 */
export function ExportSeveralPresets({ tickedIds, onChange, downloadsChosen }: {
  readonly tickedIds: readonly string[];
  readonly onChange: (ids: string[]) => void;
  /** The Where choice is individual downloads, which several presets cannot use. */
  readonly downloadsChosen: boolean;
}) {
  const id = useId();
  const [opened, setOpen] = useState(tickedIds.length > 0);
  // Ticks arriving from outside (finishing a several-preset export) show the list they belong to.
  const open = opened || tickedIds.length > 0;
  // Read each render: the preset row beside this saves and removes presets in the same storage.
  const presets = readBatchExportPresets();
  if (presets.length < MIN_PRESET_BATCH) return null;
  const ticked = new Set(tickedIds);
  const count = presets.filter(preset => ticked.has(preset.id)).length;
  const toggle = (presetId: string) => {
    const next = new Set(ticked);
    if (next.has(presetId)) next.delete(presetId);
    else next.add(presetId);
    onChange(presets.filter(preset => next.has(preset.id)).map(preset => preset.id));
  };
  return (
    <div className="grid gap-1.5" data-batch-export-several-presets="true">
      <div>
        <button
          aria-controls={`${id}-list`}
          aria-expanded={open}
          className={GHOST}
          onClick={() => {
            if (open) onChange([]);
            setOpen(!open);
          }}
          type="button"
        >
          {open ? COPY.close : COPY.open}
        </button>
      </div>
      {open ? (
        <fieldset aria-describedby={`${id}-status`} className="grid gap-1" id={`${id}-list`}>
          <legend className={FIELD_LABEL_CLASS}>{COPY.legend}</legend>
          {presets.map(preset => (
            <label className="flex min-h-7 items-center gap-2 text-[12px] text-primary" key={preset.id}>
              <input checked={ticked.has(preset.id)} onChange={() => toggle(preset.id)} type="checkbox" />
              {preset.name}
            </label>
          ))}
          <p className={META_CLASS} id={`${id}-status`}>
            {count < MIN_PRESET_BATCH ? COPY.needTwo : downloadsChosen ? COPY.downloadsRefused : COPY.chosen(count)}
          </p>
          <p className={META_CLASS}>{COPY.help}</p>
        </fieldset>
      ) : null}
    </div>
  );
}
