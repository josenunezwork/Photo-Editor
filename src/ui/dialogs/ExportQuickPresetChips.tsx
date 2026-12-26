import type { ReactNode } from 'react';
import { clsx } from 'clsx';

import { usesLetterPaper, type QuickExportPreset } from '@/lib/export/quickPresets';
import { formatExportBytes } from '@/lib/export/exportSizePresets';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { EXPORT_FLOW_COPY as COPY, exportQuickPresetChip, exportQuickPresetLabel } from './exportFlowCopy';
import type { MeasuredSize } from './exportPreviewStatus';
import type { ExportChoiceSize } from './useExportChoiceSizes';

/** Short enough to stand beside the longest preset name: `≈1.8 MB`, `12 MB`, `297 KB`. */
const presetSizeText = ({ bytes, estimated }: MeasuredSize): string => (estimated ? '≈' : '')
  + (bytes >= 999_500 ? (bytes / 1e6).toFixed(bytes >= 9.95e6 ? 0 : 1) + ' MB' : formatExportBytes(bytes));

/** Shows the locale's print unit inside the compact 1-column Print chip; both units remain in the tooltip and Paper row below. */
const compactChipDimensions = (id: string, value: string | null): string | null => {
  if (id !== 'print' || !value?.includes(' · ')) return value;
  const [metric, imperial] = value.split(' · ');
  return (usesLetterPaper() ? imperial : metric) ?? value;
};

/**
 * The starting points, one press each, with the pixels and the bytes each would write. None is lit once the settings
 * match none of them. Last used comes last: it appears after the first export and must not move the others.
 */
export function ExportQuickPresetChips({ active, disabled, dimensions, fileSize, last, onPick, presets, status, children }: {
  active: string | null;
  disabled: boolean;
  /** Pixel size of the file, e.g. `2000 × 2000`; null when it depends on more than the photo. */
  dimensions: (preset: QuickExportPreset) => string | null;
  fileSize: (id: string) => ExportChoiceSize | null;
  last: QuickExportPreset | null;
  onPick: (id: string) => void;
  presets: readonly QuickExportPreset[];
  status: string;
  children?: ReactNode;
}) {
  const chips = [
    ...presets.map((preset) => ({ preset, id: preset.id, label: exportQuickPresetChip(preset), title: exportQuickPresetLabel(preset) })),
    ...(last ? [{ preset: last, id: 'last-used', label: COPY.lastUsed, title: COPY.lastUsedHint }] : []),
  ];
  return <div>
    <div className="mb-1.5 flex h-4 items-center justify-between gap-2">
      <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.presets}</span>
      {/* Beside the title, so neither the offer to save nor its answer moves the presets. */}
      <span className="flex min-w-0 items-center gap-2 whitespace-nowrap">
        <span className="truncate text-[11px] leading-4 text-secondary empty:hidden" role="status">{status}</span>
        {children}
      </span>
    </div>
    <div aria-label={COPY.presets} className="grid grid-cols-3 gap-1.5" role="group">
      {chips.map((chip) => {
        const size = fileSize(chip.id);
        const fullDims = dimensions(chip.preset);
        const chipDims = compactChipDimensions(chip.id, fullDims);
        const tooltip = chip.id === 'print' && fullDims ? `${chip.title} · ${fullDims}` : chip.title;
        // When Last used creates a 7th chip, span the bottom row cleanly instead of leaving a 1/3-width orphan.
        const fullRow = chip.id === 'last-used' && chips.length % 3 === 1;
        return <button
          aria-pressed={active === chip.id}
          className={`${choiceCard(active === chip.id)} flex min-w-0 rounded px-2 text-left disabled:opacity-dim ${fullRow ? 'col-span-3 h-8 items-center justify-between gap-2' : 'h-10 flex-col justify-center'}`}
          data-export-preset={chip.id} disabled={disabled} key={chip.id}
          onClick={() => onPick(chip.id)} title={tooltip} type="button"
        >
          {fullRow ? <>
            <span className="flex min-w-0 items-baseline gap-1.5 text-[12px] leading-4">
              <span className="shrink-0 font-medium text-primary">{chip.label}</span>
              {chipDims ? <span className="numeric truncate text-[11px] tabular-nums text-muted">{chipDims}</span> : null}
            </span>
            {size ? <span className={clsx('numeric shrink-0 animate-fade-in text-[10.5px] tabular-nums text-secondary', size.stale && 'opacity-50')}>{presetSizeText(size.size)}</span> : null}
          </> : <>
            <span className="flex w-full items-baseline justify-between gap-1.5 text-[12px] leading-4">
              <span className="truncate font-medium text-primary">{chip.label}</span>
              {size ? <span className={clsx('numeric shrink-0 animate-fade-in text-[10.5px] tabular-nums text-secondary', size.stale && 'opacity-50')}>{presetSizeText(size.size)}</span> : null}
            </span>
            <span className="numeric h-4 w-full truncate text-[11px] leading-4 tabular-nums text-muted">{chipDims}</span>
          </>}
        </button>;
      })}
    </div>
  </div>;
}
