import { useMemo } from 'react';

import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { shapeWithWords, type ShapeWithWords } from '@/model/shapeWithWords';
import { isSizeLineShape } from '@/model/sizeLineIdentity';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { BADGE_WORDS_ID } from './stepGlyphs';

/** The badge in hand, both halves of it free to change. */
function wholeBadge(document: Document | null, wanted: boolean): ShapeWithWords | null {
  const group = wanted ? activeLayerOf(document) : null;
  if (!document || group?.type !== 'group') return null;
  const half = document.layers.find(({ parentId, vector }) => vector && parentId === group.id);
  if (!half || isSizeLineShape(half)) return null;
  const badge = shapeWithWords(document, half);
  return badge && ![badge.shape, badge.text].some((layer) => layerHasLockedAncestry(document, layer)) ? badge : null;
}

/** The one badge chosen as a whole, for the bar below the photo. */
export function useWholeBadge(wanted: boolean): ShapeWithWords | null {
  const group = useEditorStore((state) => wholeBadge(state.document, wanted && state.selectedLayerIds.length <= 1)?.group ?? null);
  const shape = useEditorStore((state) => (group ? wholeBadge(state.document, true)?.shape ?? null : null));
  const text = useEditorStore((state) => (group ? wholeBadge(state.document, true)?.text ?? null : null));
  return useMemo(() => (group && shape && text ? { group, shape, text } : null), [group, shape, text]);
}

export const isNumbered = ({ text }: ShapeWithWords): boolean => /^\s*\d+\s*$/u.test(text.text?.content ?? '');

/** Opens a badge's words for typing. With Move in hand they and their shape are one thing again when that is done. */
export function badgeWordsStep(badge: ShapeWithWords, actions: () => CanvasActions | null): ContextualCommandSuggestion {
  const numbered = isNumbered(badge);
  const title = numbered ? 'Edit Number' : 'Edit Text';
  const run = () => {
    const { document, setActiveLayer, setActiveTool } = useEditorStore.getState();
    if (!document) return;
    setActiveTool('move');
    setActiveLayer(badge.text.id);
    if (!actions()?.editActiveTextOnCanvas?.(document.id, badge.text.id)) setActiveLayer(badge.group.id);
  };
  return { command: { id: BADGE_WORDS_ID, title, group: 'Type', enabled: true, run }, label: title, rationale: numbered ? 'Type another number on it.' : 'Type other words on it.' };
}
