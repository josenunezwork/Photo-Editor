/** Chooses one layer or a top-down range of layers for a program without adding a History step (`commandValues/layer.ts`). */
import type { EditorCommandParameters, EditorCommandRefusalCodeV1 } from '@/lib/automation/recipe/editorCommands';
import { flattenAllLayersTopDown, type Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const refused = (code: EditorCommandRefusalCodeV1, reason: string) => ({ code, reason, status: 'no-op' } as const);

function missingLayerReason(row: number, count: number): string {
  return count === 0
    ? 'This photo has no layers.'
    : `There is no layer ${row.toString()}: this photo has ${count.toString()}, and 1 is the top one.`;
}

export function runChooseLayerCommand(
  kind: 'chooseLayer' | 'chooseLayers',
  asked: Document | null,
  values: EditorCommandParameters,
): unknown {
  if (!asked) return refused('run-document-missing', 'No photo is open: open one first with openImageDataUrl.');
  const state = useEditorStore.getState();
  if (state.document !== asked) return refused('run-no-op', 'The photo changed meanwhile. Run the command again.');

  const rows = flattenAllLayersTopDown(asked);

  if (kind === 'chooseLayer') {
    const row = values.number as number;
    const target = rows[row - 1];
    if (!target) return refused('run-no-op', missingLayerReason(row, rows.length));
    state.setActiveLayer(target.id);
    if (useEditorStore.getState().activeLayerId !== target.id) {
      return refused('run-result-unverified', 'Could not choose that layer.');
    }
    return { sideEffect: 'view', status: 'applied' } as const;
  }

  const from = values.from as number;
  const to = values.to as number;
  if (from > rows.length) return refused('run-no-op', missingLayerReason(from, rows.length));
  if (to > rows.length) return refused('run-no-op', missingLayerReason(to, rows.length));
  if (from > to) {
    return refused('run-no-op', `The starting layer (${from.toString()}) must not be below the ending layer (${to.toString()}): 1 is the top one.`);
  }

  const picked = rows.slice(from - 1, to);
  const ids = picked.map((layer) => layer.id);
  const activeId = ids[0]!;
  state.setLayerSelection(ids, activeId);
  const after = useEditorStore.getState();
  if (after.activeLayerId !== activeId || !ids.every((id) => after.selectedLayerIds.includes(id))) {
    return refused('run-result-unverified', 'Could not choose those layers.');
  }
  return { sideEffect: 'view', status: 'applied' } as const;
}
