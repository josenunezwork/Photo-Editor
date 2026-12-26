import { useRef } from 'react';

import { dimensionText, numberText } from '@/lib/shell/copyFormat';
import type { ExportFormat } from '@/lib/export/exportFormats';
import {
  CM, EXPORT_PAPERS, fillsPaper, orderedExportPapers, paperPpi, PRINT_PPI, type ExportPaper, type ExportPrint, type QuickExportPreset,
} from '@/lib/export/quickPresets';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Select } from '@/ui/primitives';
import { QUIET_LINK_CLASS } from './exportPreviewStatus';
import type { ExportDialogVisit } from './useExportSourceReview';

/** Below this a print held in the hand looks soft. */
const SOFT_PPI = 200;
const FULL_SIZE = 'full';

export const carriesPaperSize = (format: ExportFormat): boolean => format !== 'webp' && format !== 'avif';

const inUnit = (width: number, height: number, perPixel: number, unit: string): string =>
  dimensionText(numberText(Math.round(width * perPixel * 10) / 10), numberText(Math.round(height * perPixel * 10) / 10), '') + ' ' + unit;

/** `20.3 × 25.4 cm · 8 × 10 in`: how large these pixels come out of a printer. */
export const paperSizeText = (width: number, height: number, ppi: number): string =>
  inUnit(width, height, CM / ppi, 'cm') + ' · ' + inUnit(width, height, 1 / ppi, 'in');

/**
 * Crop to Fill the Paper closes Export and is over when Export is back as it was set. A crop cannot start under a dialog,
 * so it waits for `afterClose`, called once the dialog is off the screen.
 */
export function useCropToPaper(visit: ExportDialogVisit, startCrop: CanvasActions['startCropPreview'], close: () => void) {
  const waiting = useRef<(() => void) | null>(null);
  return {
    start: async (paper: ExportPaper, now: QuickExportPreset) => {
      const { cropToPaper } = await import('./cropToPaper');
      if (!startCrop || !visit.active) return;
      waiting.current = () => cropToPaper(paper, now, startCrop);
      close();
    },
    afterClose: () => { waiting.current?.(); waiting.current = null; },
  };
}

/** What the file measures on paper, and the paper it should fill. */
export function ExportPaperRow({ print, width, height, disabled, onPaper, onCrop }: {
  print: ExportPrint;
  /** Of the file. */
  width: number;
  height: number;
  disabled: boolean;
  onPaper: (paper: ExportPaper | undefined) => void;
  /** Cuts the photo to the shape of the paper. Absent where that would not change what is exported. */
  onCrop?: (paper: ExportPaper) => void;
}) {
  const { paper } = print;
  const ppi = paper ? paperPpi(width, height, paper) : print.ppi;
  const soft = paper !== undefined && ppi < SOFT_PPI;
  return <div data-export-paper-row="">
    <div className="flex min-h-8 items-center gap-2">
      <span aria-hidden="true" className="w-[4.5rem] shrink-0 text-[12px] text-secondary">Paper</span>
      <Select className="min-w-0 flex-1" disabled={disabled} label="Paper" value={paper ?? FULL_SIZE}
        options={[{ value: FULL_SIZE, label: 'As large as is sharp' },
          ...orderedExportPapers().map((value) => ({ value, label: EXPORT_PAPERS[value].name }))]}
        onChange={(value) => onPaper(value in EXPORT_PAPERS ? value as ExportPaper : undefined)} />
    </div>
    <div className="flex flex-wrap items-baseline justify-between gap-x-1.5">
      <p className="numeric text-[11px] leading-4 text-secondary" role="status">
        {soft ? `Too small for ${EXPORT_PAPERS[paper].name}: ${Math.round(ppi).toString()} ppi looks soft. Sharp up to ${inUnit(width, height, CM / PRINT_PPI, 'cm')}.`
          : `${paperSizeText(width, height, ppi)} at ${Math.round(ppi).toString()} ppi`}
      </p>
      {paper && onCrop && !fillsPaper(width, height, paper)
        ? <button className={QUIET_LINK_CLASS} disabled={disabled} onClick={() => onCrop(paper)} type="button">Crop to Fill the Paper</button> : null}
    </div>
  </div>;
}
