import { useId, useState } from 'react';
import { createPortal } from 'react-dom';

import { readBatchExportPresets } from '@/lib/library/batchExportPresets';
import { Checkbox } from '@/ui/primitives/Checkbox';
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
export function ExportSeveralPresets({ tickedIds, onChange, downloadsChosen, linkSlot, linkClassName }: {
  readonly tickedIds: readonly string[];
  readonly onChange: (ids: string[]) => void;
  /** The Where choice is individual downloads, which several presets cannot use. */
  readonly downloadsChosen: boolean;
  /** Where the open/close control is drawn when it belongs on the preset row; null or absent draws it above the list. */
  readonly linkSlot?: HTMLElement | null;
  /** The control's class when it sits in `linkSlot`. */
  readonly linkClassName?: string;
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
  const toggleButton = (
    <button
      aria-controls={`${id}-list`}
      aria-expanded={open}
      className={linkSlot && linkClassName ? linkClassName : GHOST}
      onClick={() => {
        if (open) onChange([]);
        setOpen(!open);
      }}
      type="button"
    >
      {open ? COPY.close : COPY.open}
    </button>
  );
  return (
    <div className="grid gap-1.5" data-batch-export-several-presets="true">
      {linkSlot ? createPortal(toggleButton, linkSlot) : <div>{toggleButton}</div>}
      {open ? (
        <fieldset aria-describedby={`${id}-status`} className="grid gap-1" id={`${id}-list`}>
          <legend className={FIELD_LABEL_CLASS}>{COPY.legend}</legend>
          {presets.map(preset => (
            <Checkbox checked={ticked.has(preset.id)} key={preset.id} label={preset.name} onChange={() => toggle(preset.id)} />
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
