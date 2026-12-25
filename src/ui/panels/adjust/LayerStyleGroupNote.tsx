import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { MergeDown } from '@/ui/icons/glyphs/layer';
import { BUTTON_CHIP_GHOST } from '@/ui/primitives/buttonStyles';
import { Tooltip } from '@/ui/primitives';

/** The lowest layer in sight: in a badge or a button it is the ground the rest lies on, so its shadow is the group's. */
function bottomLayer(layers: readonly Layer[], groupId: string): Layer | null {
  for (const child of layers) {
    if (child.parentId !== groupId || !child.visible) continue;
    if (child.type === 'raster' && !child.clipToBelow) return child;
    const inner = child.type === 'group' ? bottomLayer(layers, child.id) : null;
    if (inner) return inner;
  }
  return null;
}

/** In a group's Layer styles seat: a style is drawn on one layer, so this leads to the ones that can carry it. */
export function LayerStyleGroupNote({ group }: { group: Layer }) {
  const actions = useOptionalCanvasActions();
  const bottom = useEditorStore((state) => bottomLayer(state.document?.layers ?? [], group.id));
  const styleBottom = () => {
    if (!bottom) return;
    useEditorStore.getState().setActiveLayer(bottom.id);
    // The layer's own section stands lower down than this note did.
    requestAnimationFrame(() => {
      document.querySelector('[data-inspector-section="layer-effects"]')?.scrollIntoView({ block: 'nearest' });
    });
  };
  const mergeGroup = () => {
    // Merge takes every selected layer, and others may be selected along with the group.
    useEditorStore.getState().setActiveLayer(group.id);
    actions?.mergeLayers('selected');
  };
  return (
    <section aria-label="Layer styles" className="space-y-1 border-b border-border px-3 pb-2 pt-1" data-inspector-section="layer-effects">
      <p className="text-[12px] font-semibold text-primary">Layer styles</p>
      <p className="text-[11px] leading-4 text-secondary">
        A group has no styles of its own.{bottom ? ' A shadow or outline on its bottom layer usually does the same.' : ''}
      </p>
      <div className="-mx-1 flex min-w-0 flex-wrap items-center gap-1">
        {bottom ? (
          <button className={BUTTON_CHIP_GHOST + ' min-w-0 max-w-full'} onClick={styleBottom} type="button">
            <span className="truncate">Style “{bottom.name}”</span>
          </button>
        ) : null}
        <Tooltip content="Merge the group into one layer, which can carry a style" side="bottom">
          <button className={BUTTON_CHIP_GHOST} onClick={mergeGroup} type="button">
            <MergeDown aria-hidden="true" className="h-3.5 w-3.5" />
            Merge Group
          </button>
        </Tooltip>
      </div>
    </section>
  );
}
