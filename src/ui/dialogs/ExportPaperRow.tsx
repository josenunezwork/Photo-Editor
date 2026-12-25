import { dimensionText, numberText } from '@/lib/shell/copyFormat';
import type { ExportFormat } from '@/lib/export/exportFormats';
import { EXPORT_PAPERS, paperPpi, PRINT_PPI, type ExportPaper, type ExportPrint } from '@/lib/export/quickPresets';
import { Select } from '@/ui/primitives';

const CM = 2.54;
/** Below this a print held in the hand looks soft. */
const SOFT_PPI = 200;
const FULL_SIZE = 'full';

export const carriesPaperSize = (format: ExportFormat): boolean => format !== 'webp' && format !== 'avif';

const inUnit = (width: number, height: number, perPixel: number, unit: string): string =>
  dimensionText(numberText(Math.round(width * perPixel * 10) / 10), numberText(Math.round(height * perPixel * 10) / 10), '') + ' ' + unit;

/** `20.3 × 25.4 cm · 8 × 10 in`: how large these pixels come out of a printer. */
export const paperSizeText = (width: number, height: number, ppi: number): string =>
  inUnit(width, height, CM / ppi, 'cm') + ' · ' + inUnit(width, height, 1 / ppi, 'in');

/** What the file measures on paper, and the paper it should fill. */
export function ExportPaperRow({ print, width, height, disabled, onPaper }: {
  print: ExportPrint;
  /** Of the file. */
  width: number;
  height: number;
  disabled: boolean;
  onPaper: (paper: ExportPaper | undefined) => void;
}) {
  const ppi = print.paper ? paperPpi(width, height, print.paper) : print.ppi;
  const soft = print.paper !== undefined && ppi < SOFT_PPI;
  return <div data-export-paper-row="">
    <div className="flex min-h-8 items-center gap-2">
      <span aria-hidden="true" className="w-[4.5rem] shrink-0 text-[12px] text-secondary">Paper</span>
      <Select className="min-w-0 flex-1" disabled={disabled} label="Paper" value={print.paper ?? FULL_SIZE}
        options={[{ value: FULL_SIZE, label: 'As large as is sharp' },
          ...Object.entries(EXPORT_PAPERS).map(([value, { name }]) => ({ value, label: name }))]}
        onChange={(value) => onPaper(value in EXPORT_PAPERS ? value as ExportPaper : undefined)} />
    </div>
    <p className="numeric text-[11px] leading-4 text-secondary" role="status">
      {soft ? `Too small for ${EXPORT_PAPERS[print.paper!].name}: ${Math.round(ppi).toString()} ppi looks soft. Sharp up to ${inUnit(width, height, CM / PRINT_PPI, 'cm')}.`
        : `${paperSizeText(width, height, ppi)} at ${Math.round(ppi).toString()} ppi`}
    </p>
  </div>;
}
