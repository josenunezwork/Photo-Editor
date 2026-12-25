import { Plus, X } from 'lucide-react';

import { dimensionText } from '@/lib/shell/copyFormat';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { TooltipIconButton } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { QUIET_LINK_CLASS } from './exportPreviewStatus';
import type { ExportQueueAction, ExportQueueRow } from './exportWorkspaceModel';

/** Puts one more size into the same export. */
export function AddSizeButton({ busy, count, onAdd }: { busy: boolean; count: number; onAdd: () => void }) {
  return <button className={QUIET_LINK_CLASS + ' inline-flex items-center gap-1'} {...busyRefusal(busy, onAdd)} type="button">
    <Plus aria-hidden="true" className="h-3 w-3" />{count === 1 ? 'Add a Second Size' : 'Add Another Size'}
  </button>;
}

/** The sizes this export writes, each with the name its file gets. The chosen one is what the fields below change. */
export function ExportSizeTabs({ rows, activeId, disabled, onEdit }: {
  rows: readonly ExportQueueRow[];
  activeId: number;
  disabled: boolean;
  onEdit: (action: ExportQueueAction) => void;
}) {
  return <div aria-label="Sizes" className="mb-2 space-y-1" role="group">
    {rows.map((row) => {
      const size = row.width && row.height ? dimensionText(row.width, row.height) : '—';
      return <div className="flex items-center gap-1" key={row.id}>
        <button aria-pressed={row.id === activeId} disabled={disabled} type="button"
          className={`${choiceCard(row.id === activeId)} flex h-8 min-w-0 flex-1 items-center justify-between gap-2 rounded px-2 text-left text-[12px] disabled:opacity-dim`}
          onClick={() => onEdit({ type: 'select', id: row.id })}>
          <span className="numeric shrink-0 tabular-nums text-primary">{size}</span>
          <span className="truncate text-[11px] text-muted">{row.included ? row.fileName : 'Left out'}</span>
        </button>
        <TooltipIconButton disabled={disabled} label={`Remove ${size}`} size="sm" tooltip="Remove this size"
          onClick={() => onEdit({ type: 'remove', id: row.id })}>
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>;
    })}
  </div>;
}
