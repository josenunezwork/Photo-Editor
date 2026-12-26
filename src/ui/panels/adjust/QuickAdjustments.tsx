import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus } from 'lucide-react';

import { opDisplayLabel } from '@/engine/ops/registry';
import { emptyEffectQuickStartOptions } from '@/lib/effect/effectMeta';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { QUICK_ADJUSTMENT_GLYPHS } from '@/ui/icons/glyphs/extra-slim-adjust';
import { Tooltip, TooltipIconButton } from '@/ui/primitives';
import { ADJUSTMENT_LIST_COPY } from './adjustmentListCopy';

const QUICK_STARTS = emptyEffectQuickStartOptions();

const LIGHT_TYPES = ['brightness-contrast', 'exposure', 'levels', 'curves'] as const satisfies readonly AdjustmentOpType[];

/** Four ways to change the light, by name, while the panel lists no adjustment. The first adjustment brings the title row's icons back. */
export function QuickLightButtons({ onAdd }: { readonly onAdd: (type: AdjustmentOpType) => void }) {
  return (
    <div aria-label={ADJUSTMENT_LIST_COPY.quickAdds} className="grid grid-cols-2 gap-1.5 border-b border-border px-3 py-2" role="group">
      {LIGHT_TYPES.map((type) => {
        const Glyph = QUICK_ADJUSTMENT_GLYPHS[type] ?? Plus;
        const label = 'Add ' + opDisplayLabel(type);
        return (
          <Tooltip content={label} key={type} side="bottom">
            <button
              aria-label={label}
              className="btn btn-quiet focus-ring mo-press inline-flex h-7 min-w-0 items-center gap-1.5 rounded bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              onClick={() => onAdd(type)}
              type="button"
            >
              <Glyph aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" />
              {/* The first half of a double name: "Brightness-Contrast" is wider than its button. */}
              <span className="truncate">{opDisplayLabel(type).split('-', 1)[0]}</span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/**
 * Brightness-Contrast, Levels and Curves, one press each. In Pro they sit in the panel's title row, which never scrolls:
 * a short panel moves on to the adjustment just added, and these stay in sight and under the pointer.
 */
export function QuickAdjustments({ inTitleRow, onAdd }: { readonly inTitleRow: boolean; readonly onAdd: (type: AdjustmentOpType) => void }) {
  const groupRef = useRef<HTMLDivElement>(null);
  const [titleRow, setTitleRow] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setTitleRow(groupRef.current?.closest('section')?.querySelector<HTMLElement>('[data-adjust-header-actions]') ?? null);
  }, []);
  const group = (
    <div aria-label={ADJUSTMENT_LIST_COPY.quickAdds} className="flex" data-effect-quick-adds="true" ref={groupRef} role="group">
      {QUICK_STARTS.map((option) => {
        const Glyph = QUICK_ADJUSTMENT_GLYPHS[option.type] ?? Plus;
        return (
          <TooltipIconButton
            className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            key={option.type}
            label={'Add ' + option.label}
            onClick={() => onAdd(option.type)}
            side="bottom"
            size="sm"
            tooltip={'Add ' + option.label}
          >
            <Glyph aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
        );
      })}
    </div>
  );
  return inTitleRow && titleRow ? createPortal(group, titleRow) : group;
}
