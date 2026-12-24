import { countNoun } from '@/lib/shell/copyFormat';
import { Undo } from '@/ui/icons/glyphs/history';
import { Tooltip } from '@/ui/primitives';
import type { LayerRowCell } from './layerRowKeys';

/** The width the row's name gives up while the offer stands. */
export const LAYER_HIDE_UNDO_PX = 64;

/** At the end of the row just hidden, in the place of its hover actions. `count` is how many layers come back. */
export function LayerHideUndoButton({ count, layerName, onHold, onUndo }: {
  count: number;
  layerName: string;
  onHold: (held: boolean) => void;
  onUndo: () => void;
}) {
  const label = count > 1 ? 'Show ' + countNoun(count, 'layer') + ' again' : 'Show “' + layerName + '” again';
  return (
    <Tooltip content={label} side="left">
      <button
        aria-label={'Undo: ' + label}
        className="btn btn-quiet focus-ring mo-press mr-1 inline-flex h-6 w-[60px] items-center justify-center gap-1 rounded bg-button-fill text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
        data-layer-cell={'undo-hide' satisfies LayerRowCell}
        onBlur={() => onHold(false)}
        onClick={(event) => { event.stopPropagation(); onUndo(); }}
        onFocus={() => onHold(true)}
        onPointerEnter={() => onHold(true)}
        onPointerLeave={() => onHold(false)}
        tabIndex={-1}
        type="button"
      >
        <Undo aria-hidden="true" className="h-3.5 w-3.5" />
        Undo
      </button>
    </Tooltip>
  );
}
