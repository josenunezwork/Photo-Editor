import type { LayerMergeSetMeta } from '@/lib/layer/layerMergeSet';
import type { Layer } from '@/model/Layer';
import { transformAgain, transformAgainOnCopy, transformAgainRefusal } from '@/state/transformAgain';
import { toggleTransparencyLock, transparencyLockRefusal } from '@/state/transparencyLock';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

type Actions = CanvasActions | null;

/** Edit ▸ Free Transform's two repeats, as in Photoshop. */
export function transformAgainRows(actions: Actions): DropdownItem[] {
  const refusal = transformAgainRefusal();
  const run = (step: () => string | null) => () => {
    const refused = step();
    if (refused) actions?.showToast(refused, 'info');
  };
  const shared = { sideEffect: 'reversible-edit', disabled: refusal !== null, disabledReason: refusal ?? undefined } as const;
  return [
    { commandId: 'editor.edit.transform-again', label: 'Transform Again', ...shared, onSelect: run(transformAgain) },
    { commandId: 'editor.edit.transform-again-on-copy', label: 'Transform Again on a Copy', ...shared, onSelect: run(transformAgainOnCopy) },
  ];
}

/** Copy brings the chosen layers along; this one is the way to a flat picture of them all. */
export function copyMergedRow(actions: Actions, hasDocument: boolean): DropdownItem {
  return {
    commandId: 'editor.edit.copy-merged', label: 'Copy Merged', sideEffect: 'external', disabled: !hasDocument,
    disabledReason: 'Open or create a document first', onSelect: () => actions?.copyCompositeToClipboard(),
  };
}

export function pasteIntoRow(actions: Actions, hasDocument: boolean, hasSelection: boolean): DropdownItem {
  return {
    commandId: 'editor.edit.paste-into', label: 'Paste Into Selection', sideEffect: 'external', disabled: !hasSelection,
    disabledReason: hasDocument ? 'Make a selection first' : 'Open or create a document first',
    onSelect: () => actions?.pasteImageFromClipboard(true),
  };
}

export function stampSelectedRow(actions: Actions, meta: LayerMergeSetMeta): DropdownItem {
  return {
    commandId: 'editor.layer.stamp-selected', label: 'Stamp Selected Layers', sideEffect: 'reversible-edit', disabled: !meta.plan,
    disabledReason: meta.disabledReason, onSelect: () => actions?.mergeLayers('selected', true),
  };
}

export function transparencyLockRow(layer: Layer | null | undefined): DropdownItem {
  const disabledReason = transparencyLockRefusal(layer);
  return {
    commandId: 'editor.layer.toggle-transparency-lock', label: layer?.transparencyLocked ? 'Unlock Transparent Pixels' : 'Lock Transparent Pixels',
    sideEffect: 'reversible-edit', shortcut: '/', disabled: disabledReason !== undefined, disabledReason, onSelect: toggleTransparencyLock,
  };
}
