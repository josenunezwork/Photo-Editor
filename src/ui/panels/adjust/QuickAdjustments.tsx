import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus } from 'lucide-react';

import { emptyEffectQuickStartOptions } from '@/lib/effect/effectMeta';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { QUICK_ADJUSTMENT_GLYPHS } from '@/ui/icons/glyphs/extra-slim-adjust';
import { TooltipIconButton } from '@/ui/primitives';
import { ADJUSTMENT_LIST_COPY } from './adjustmentListCopy';

const QUICK_STARTS = emptyEffectQuickStartOptions();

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
