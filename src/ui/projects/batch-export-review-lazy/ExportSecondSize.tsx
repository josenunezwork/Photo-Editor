import { Plus, X } from 'lucide-react';
import { useState } from 'react';

import { MAX_BATCH_EXPORT_LONG_EDGE_PX, MAX_BATCH_EXPORT_SQUARE_EDGE_PX, MIN_BATCH_EXPORT_LONG_EDGE_PX, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { IconButton } from '@/ui/primitives/IconButton';
import { GHOST } from '@/ui/projects/projectButtonStyles';

import { BATCH_EXPORT_REVIEW_COPY } from './batchExportReviewCopy';
import { exportEdgeOf, suggestedSecondEdge } from './twoSizeExport';

const COPY = BATCH_EXPORT_REVIEW_COPY.secondSize;

/** Under Size: the same photos once more in another size, in the same export. */
export function ExportSecondSize({ edge, id, onChange, settings }: {
  readonly edge: number | null;
  readonly id: string;
  readonly onChange: (edge: number | null) => void;
  readonly settings: BatchExportSettings;
}) {
  const [notice, setNotice] = useState<HeldClampNotice | null>(null);
  if (edge === null) {
    return <div><button className={`${GHOST} -ml-3 gap-1.5`} data-batch-export-second-size="add" onClick={() => onChange(suggestedSecondEdge(settings))} type="button">
      <Plus aria-hidden="true" className="h-3 w-3" />{COPY.add}
    </button></div>;
  }
  const isSquare = settings.longEdgePreset === 'square';
  const isSame = exportEdgeOf(settings) === edge;
  return <div className="grid gap-1" data-batch-export-second-size="on">
    <label className="text-[12px] font-medium text-secondary" htmlFor={id}>{isSquare ? COPY.square : COPY.longEdge}</label>
    <div className="flex items-center gap-1">
      <DraftNumberInput aria-describedby={`${id}-help`} id={id} label="" max={isSquare ? MAX_BATCH_EXPORT_SQUARE_EDGE_PX : MAX_BATCH_EXPORT_LONG_EDGE_PX}
        min={MIN_BATCH_EXPORT_LONG_EDGE_PX} onClamp={(typed, committed) => setNotice(heldClampNotice(COPY.name, typed, committed, 'px'))}
        onCommit={(next) => { setNotice(null); onChange(Math.round(next)); }} step={1} value={edge} />
      <IconButton label={COPY.remove} onClick={() => onChange(null)} size="sm"><X aria-hidden="true" size={14} /></IconButton>
    </div>
    <ClampNotice text={heldClampText(notice, { [COPY.name]: edge })} />
    <p className="text-[11px] leading-4 text-secondary" id={`${id}-help`} role={isSame ? 'alert' : undefined}>{isSame ? COPY.same : COPY.help}</p>
  </div>;
}
