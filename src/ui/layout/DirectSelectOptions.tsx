import { shortenName } from '@/lib/shell/copyFormat';
import { convertVectorAnchor, vectorSelectionSummary } from '@/lib/vector/vectorAnchorEdit';
import { DELETE_VECTOR_ANCHOR_BLOCKED, anchorAt, deleteVectorAnchor, deleteVectorShapeOrSubpath } from '@/lib/vector/vectorPathEdit';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { Trash2 } from '@/ui/icons/startupIcons';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';

import { GlyphAction, GlyphSegment } from './OptionGlyphControls';
import { ANCHOR_GLYPHS } from './optionGlyphs';
import { toolIcons } from './Toolbar';
import { VectorAnchorGeometryHost } from './VectorAnchorGeometryHost';
import { directSelectOptionsCopy as COPY } from './directSelectOptionsCopy';
import { GHOST_OPTION_BUTTON_CLASS, toolOptionsBarCopy } from './toolOptionsBarCopy';

/** Direct Selection's row: the anchor in hand and what can be done to it, or the way to a path when there is none. */
export function DirectSelectOptions({ document, editIsActive, layer }: {
  document: Document; editIsActive?: () => boolean; layer: Layer | null;
}) {
  return layer?.vector
    ? <AnchorOptions content={layer.vector} editIsActive={editIsActive} layer={layer} locked={layerHasLockedAncestry(document, layer)} />
    : <NoPathOptions document={document} />;
}

const PenGlyph = toolIcons.pen;

function AnchorOptions({ content, editIsActive, layer, locked }: {
  content: VectorContent; editIsActive?: () => boolean; layer: Layer; locked: boolean;
}) {
  const held = useEditorStore((state) => state.vectorSelection);
  const anchor = held ? anchorAt(content, held) : null;
  const ref = anchor ? held : null;
  const reason = locked ? COPY.locked : ref === null ? COPY.pickAnchor : null;
  const remaining = ref ? deleteVectorAnchor(content, ref) : null;
  const remainingWithoutPath = ref ? deleteVectorShapeOrSubpath(content, ref) : null;
  const hasMultiplePaths = content.shapes.length > 1 || content.shapes.some((s) => s.path.subpaths.length > 1);
  const removeReason = reason ?? (remaining === null ? DELETE_VECTOR_ANCHOR_BLOCKED : null);
  const removePathReason = reason ?? (remainingWithoutPath === null ? COPY.pickAnchor : null);
  const smooth = Boolean(anchor && (anchor.hIn ?? anchor.hOut));
  const edit = (next: VectorContent | null, label: string) => {
    if (next && next !== content && !editIsActive?.()) useEditorStore.getState().updateVectorContent(layer.id, next, label);
  };

  return (
    <>
      <GlyphSegment
        glyphs={ANCHOR_GLYPHS}
        items={[
          { value: 'corner', label: COPY.corner, tooltip: COPY.cornerTooltip, disabled: reason !== null, disabledReason: reason ?? undefined },
          { value: 'smooth', label: COPY.smooth, tooltip: COPY.smoothTooltip, disabled: reason !== null, disabledReason: reason ?? undefined },
        ]}
        label={COPY.kind}
        onValueChange={(value) => { if (ref && (value === 'smooth') !== smooth) edit(convertVectorAnchor(content, ref), 'Convert anchor'); }}
        value={anchor ? smooth ? 'smooth' : 'corner' : ''}
      />
      <VectorAnchorGeometryHost editIsActive={editIsActive} />
      <TooltipIconButton disabled={removeReason !== null} label={COPY.remove} onClick={() => edit(remaining, 'Delete anchor')} side="bottom" size="sm" tooltip={removeReason ?? COPY.remove}>
        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
      </TooltipIconButton>
      {hasMultiplePaths ? (
        <Tooltip content={removePathReason ?? COPY.removePathTooltip} side="bottom">
          <button
            className={GHOST_OPTION_BUTTON_CLASS}
            disabled={removePathReason !== null}
            onClick={() => edit(remainingWithoutPath, 'Delete path')}
            type="button"
          >
            {COPY.removePath}
          </button>
        </Tooltip>
      ) : null}
      <Tooltip content={toolOptionsBarCopy.directSelectGuide()} side="bottom">
        <span className="numeric whitespace-nowrap text-[11px] text-secondary">{vectorSelectionSummary(content, ref)}</span>
      </Tooltip>
    </>
  );
}

function NoPathOptions({ document }: { document: Document }) {
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  // Top of the stack first: the path a person sees.
  const path = document.layers.filter((layer) => layer.vector && layer.visible && !layerHasLockedAncestry(document, layer)).at(-1);
  return (
    <>
      <Tooltip content={toolOptionsBarCopy.directSelectGuide()} side="bottom">
        <span className="whitespace-nowrap text-[11px] text-secondary">{COPY.noPath}</span>
      </Tooltip>
      <div className="flex items-center gap-1">
        {path ? (
          <Tooltip content={COPY.selectPathTooltip(shortenName(path.name))} side="bottom">
            <button className={GHOST_OPTION_BUTTON_CLASS} onClick={() => useEditorStore.getState().setActiveLayer(path.id)} type="button">{COPY.selectPath}</button>
          </Tooltip>
        ) : null}
        {path ? <GlyphAction detail={COPY.drawPathTooltip} glyph={PenGlyph} label={COPY.drawPath} onPress={() => setActiveTool('pen')} /> : (
          <Tooltip content={COPY.drawPathTooltip} side="bottom">
            <button className={GHOST_OPTION_BUTTON_CLASS + ' flex items-center gap-1.5'} onClick={() => setActiveTool('pen')} type="button"><PenGlyph aria-hidden="true" size={16} />{COPY.drawPath}</button>
          </Tooltip>
        )}
        <GlyphAction detail={COPY.drawShapeTooltip} glyph={toolIcons.shape} label={COPY.drawShape} onPress={() => setActiveTool('shape')} />
      </div>
    </>
  );
}
