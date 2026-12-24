import type { ReactNode } from 'react';

import type { QuickExportPreset } from '@/lib/export/quickPresets';
import { BUTTON_CHIP } from '@/ui/primitives/buttonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { EXPORT_FLOW_COPY as COPY, exportQuickPresetChip, exportQuickPresetLabel } from './exportFlowCopy';

const CHIP_CLASS = `${BUTTON_CHIP} aria-pressed:bg-action aria-pressed:text-on-action aria-pressed:hover:bg-action-hover`;

/** The starting points, one press each. None is lit once the settings match none of them. */
export function ExportQuickPresetChips({ active, disabled, hasLast, onPick, presets, status, children }: {
  active: string | null;
  disabled: boolean;
  hasLast: boolean;
  onPick: (id: string) => void;
  presets: readonly QuickExportPreset[];
  status: string;
  children?: ReactNode;
}) {
  const chips = [
    ...(hasLast ? [{ id: 'last-used', label: COPY.lastUsed, title: COPY.lastUsedHint }] : []),
    ...presets.map((preset) => ({ id: preset.id, label: exportQuickPresetChip(preset), title: exportQuickPresetLabel(preset) })),
  ];
  return <div>
    <div className="mb-1.5 flex min-h-4 items-baseline justify-between gap-2">
      <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.presets}</span>
      {children}
    </div>
    <div aria-label={COPY.presets} className="flex flex-wrap gap-1.5" role="group">
      {chips.map((chip) => <button
        aria-pressed={active === chip.id} className={CHIP_CLASS} data-export-preset={chip.id} disabled={disabled} key={chip.id}
        onClick={() => onPick(chip.id)} title={chip.title} type="button"
      >{chip.label}</button>)}
    </div>
    <p className="mt-1 text-[11px] text-secondary empty:hidden" role="status">{status}</p>
  </div>;
}
