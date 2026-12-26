import { clsx } from 'clsx';

import { locksOn } from '@/lib/layer/layerLocks';
import { layerPanelLockActionMeta } from '@/lib/layer/layerPanelMeta';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { unlockTransparentPixels } from '@/state/transparencyLock';
import { Locked, LockedWhereClear, Unlocked } from '@/ui/icons/glyphs/layer';
import { Tooltip } from '@/ui/primitives';
import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';

import type { LayerRowCell } from './layerRowKeys';
import type { LayerRowHandlers } from './LayerRowParts';
import type { LayerRowLockAction } from './useLayerRowActionFocus';

/** The one lock a row shows: its own, else that of a group it is in, else the one on its transparent pixels. */
export type RowLock = 'layer' | 'group' | 'transparent-pixels' | null;

export function rowLock(layer: Layer, lockedGroupName: string | null): RowLock {
  if (layer.locked) return 'layer';
  if (lockedGroupName !== null) return 'group';
  return layer.transparencyLocked ? 'transparent-pixels' : null;
}

/** What a press on the row's lock does: it takes away the lock the row shows, and locks a layer that shows none. */
export function rowLockPress(layerId: string): { readonly action: LayerRowLockAction; readonly run: () => void } | null {
  const { document, setLayerLocked } = useEditorStore.getState();
  const layer = findLayerById(document?.layers, layerId);
  if (!document || !layer) return null;
  const groups = locksOn(document, layer);
  if (layer.locked) return { action: 'unlock', run: () => setLayerLocked(layerId, false, false) };
  if (groups[0]) return { action: 'unlock', run: () => setLayerLocked(groups[0]!.id, false, groups.map(({ id }) => id)) };
  if (layer.transparencyLocked) return { action: 'unlock-transparent-pixels', run: () => unlockTransparentPixels(layerId) };
  return { action: 'lock', run: () => setLayerLocked(layerId, true, false) };
}

function lockWords(shown: RowLock, layer: Layer, lockedGroupName: string | null): { readonly label: string; readonly name: string; readonly detail?: string } {
  if (shown === 'group') {
    return { label: 'Unlock group ' + (lockedGroupName ?? ''), name: 'Locked with the group “' + (lockedGroupName ?? '') + '”', detail: 'Click to unlock the group' };
  }
  if (shown === 'transparent-pixels') {
    return { label: 'Unlock transparent pixels of ' + layer.name, name: 'Transparent pixels are locked', detail: 'Click to unlock them' };
  }
  const { ariaLabel, tooltip } = layerPanelLockActionMeta(layer);
  return { label: ariaLabel, name: tooltip };
}

export function LayerRowLock({ handlers, hiddenClass, layer, lockedGroupName, lockPreview }: {
  handlers: LayerRowHandlers;
  /** How the button waits, unseen, on a row that shows no lock. */
  hiddenClass: string;
  layer: Layer;
  lockedGroupName: string | null;
  /** The lock a swipe across this row will give it, else null. */
  lockPreview: boolean | null;
}) {
  const shown = rowLock(lockPreview === null ? layer : { ...layer, locked: lockPreview }, lockedGroupName);
  const { detail, label, name } = lockWords(shown, layer, lockedGroupName);
  const Mark = shown === 'transparent-pixels' ? LockedWhereClear : shown ? Locked : Unlocked;
  return (
    <Tooltip content={name} detail={detail} side="left">
      <button
        aria-label={label}
        aria-pressed={shown === null || shown === 'layer' ? layer.locked : undefined}
        className={clsx(BUTTON_ICON_SMALL, shown === null && lockPreview === null ? hiddenClass : 'pointer-events-auto')}
        data-layer-row-lock={shown ?? 'none'}
        data-layer-cell={'lock' satisfies LayerRowCell}
        onClick={(event) => {
          event.stopPropagation();
          handlers.onToggleLock(layer, event.currentTarget);
        }}
        onPointerDown={(event) => handlers.onLockPointerDown(layer, event)}
        tabIndex={-1}
        type="button"
      >
        {/* A lock that comes from the group is quieter than the layer's own. */}
        <Mark aria-hidden="true" className={clsx('h-3.5 w-3.5', shown === 'group' ? 'text-muted' : shown && 'text-primary')} />
      </button>
    </Tooltip>
  );
}
