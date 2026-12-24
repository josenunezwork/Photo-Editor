import { useEffect, useState, type RefObject } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import { Layers } from 'lucide-react';

import { opDisplayLabel, type OpDefinition } from '@/engine/ops/registry';
import { opDescription, type OpCategoryGroup } from '@/lib/shell/adjustmentSearch';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { Tooltip } from '@/ui/primitives';
import { adjustmentPickerNewLayerActionLabel, adjustmentPickerPrimaryActionLabel } from './addPickerCopy';

const COLUMNS = 2;

/** The tile an arrow key reaches: rows stay inside their category, and leaving one keeps the column. */
export function adjustmentGridStep(
  categories: readonly OpCategoryGroup[],
  current: OpDefinition['type'] | null,
  key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
): OpDefinition['type'] | null {
  const flat = categories.flatMap((category) => category.ops);
  const at = flat.findIndex((op) => op.type === current);
  if (at === -1) return flat[0]?.type ?? null;
  if (key === 'ArrowLeft' || key === 'ArrowRight') return flat[at + (key === 'ArrowRight' ? 1 : -1)]?.type ?? flat[at]!.type;
  const rows = categories.flatMap(({ ops }) => Array.from({ length: Math.ceil(ops.length / COLUMNS) }, (_, row) => ops.slice(row * COLUMNS, (row + 1) * COLUMNS)));
  const row = rows.findIndex((entries) => entries.some((op) => op.type === current));
  const column = rows[row]!.findIndex((op) => op.type === current);
  const next = rows[row + (key === 'ArrowDown' ? 1 : -1)];
  return next ? next[Math.min(column, next.length - 1)]!.type : flat[at]!.type;
}

function OpGlyph({ path }: { path: string | undefined }) {
  return (
    <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center">
      {path ? <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.25} viewBox="0 0 16 16"><path d={path} /></svg> : null}
    </span>
  );
}

/** The Add picker's results: one tile per adjustment, a drawing beside its name; what it does is its tooltip. */
export function AdjustmentPickerGrid({ activeRef, activeType, canAddAsAdjustment, canAddToLayer, categories, layerName, onActive, onSubmit }: {
  activeRef: RefObject<HTMLButtonElement>;
  activeType: OpDefinition['type'] | null;
  canAddAsAdjustment: boolean;
  canAddToLayer: boolean;
  categories: readonly OpCategoryGroup[];
  layerName: string;
  onActive: (type: OpDefinition['type']) => void;
  onSubmit: (op: OpDefinition, asAdjustmentLayer: boolean) => void;
}) {
  const [glyphs, setGlyphs] = useState<Partial<Record<AdjustmentOpType, string>>>({});
  useEffect(() => {
    let mounted = true;
    // A picker without its drawings still works, so a failed load says nothing.
    import('./opGlyphs').then((module) => { if (mounted) setGlyphs(module.OP_GLYPHS); }, () => undefined);
    return () => { mounted = false; };
  }, []);

  return categories.map((category) => (
    <div key={category.category}>
      <div className="px-2 pb-1 text-[11px] text-secondary">{category.category}</div>
      <div className="grid grid-cols-2 gap-0.5">
        {category.ops.map((op) => {
          const active = op.type === activeType;
          const label = opDisplayLabel(op.type);
          const newLayerLabel = adjustmentPickerNewLayerActionLabel(label);
          return (
            <div
              className={clsx('group/op relative flex h-8 min-w-0 rounded transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11', active ? 'bg-active text-primary' : 'text-secondary')}
              key={op.type}
              onMouseEnter={() => onActive(op.type)}
            >
              <Tooltip content={opDescription(op)} side="left"><Popover.Close asChild>
                <button
                  aria-current={active ? 'true' : undefined}
                  aria-label={adjustmentPickerPrimaryActionLabel(label, layerName, opDescription(op), canAddToLayer)}
                  className="focus-ring mo-press flex min-w-0 flex-1 items-center gap-1.5 rounded pl-1.5 pr-1 text-left disabled:cursor-not-allowed disabled:opacity-dim"
                  disabled={!canAddToLayer && !canAddAsAdjustment}
                  onClick={() => onSubmit(op, false)}
                  ref={active ? activeRef : undefined}
                  type="button"
                >
                  <OpGlyph path={glyphs[op.type]} />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-primary">{label}</span>
                </button>
              </Popover.Close></Tooltip>
              {canAddToLayer && canAddAsAdjustment ? (
                <Tooltip content={newLayerLabel} side="bottom"><Popover.Close asChild>
                  <button
                    aria-label={newLayerLabel}
                    className={clsx(
                      'focus-ring mo-press grid h-full w-6 shrink-0 place-items-center rounded text-secondary transition-[color,opacity] duration-150 ease-pro hover:text-primary focus-visible:opacity-100 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:opacity-100',
                      active ? 'opacity-100' : 'opacity-0 group-hover/op:opacity-100',
                    )}
                    onClick={() => onSubmit(op, true)}
                    type="button"
                  >
                    <Layers aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Popover.Close></Tooltip>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  ));
}
