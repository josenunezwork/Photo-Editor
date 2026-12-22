import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportPresetInventory } from '@/lib/export/exportPresetInventory';

export const EXPORT_PRESET_INVENTORY_COPY = {
  refresh: 'Refresh Presets',
  retry: 'Retry Reading',
  label: 'Saved export preset',
  choose: 'Choose a preset',
  empty: 'No saved presets yet',
  unknown: 'Stored presets not confirmed',
  unavailable: 'Your saved presets could not be read. You can still export, and keep new presets for this session.',
  unreadable: 'Your saved presets could not be fully read, so they will not be overwritten. You can still export.',
  oversized: 'Your saved presets are too large to read, so they will not be overwritten. You can still export.',
  refreshed: 'Preset inventory refreshed. Export settings and session-only setups are unchanged.',
  changed: 'That preset changed or was removed. Choose it again before deleting.',
  replacementChanged: 'The preset you are replacing changed. Save again to review it.',
  deleteFailed: 'The preset was not deleted and is still in the list. Try again.',
  deleteBlocked: 'Your saved presets could not be checked, so nothing was deleted. Try again.',
  sessionFull: 'All ' + countNoun(12, 'session-only preset slot') + ' are in use. Delete a session-only setup before keeping another.',
  conflict: 'Stored and session-only setups share a name. Choose which one to apply; Save reviews any replacement.',
  previous: 'That preset is no longer in the list. Your export settings are unchanged.',
  concurrency: 'Presets are shared by every open window; the last save wins.',
} as const;

const exportPresetsLeftOut = (count: number) => count === 1
  ? 'A saved preset couldn’t be read, so it isn’t listed. It’s still on this device, unchanged.'
  : countNoun(count, 'saved preset') + ' couldn’t be read, so they aren’t listed. They’re still on this device, unchanged.';
export const exportPresetInventoryNotice = (inventory: ExportPresetInventory) => inventory.kind === 'unavailable'
  ? EXPORT_PRESET_INVENTORY_COPY.unavailable : inventory.kind === 'unreadable'
    ? inventory.reason === 'oversized' ? EXPORT_PRESET_INVENTORY_COPY.oversized : EXPORT_PRESET_INVENTORY_COPY.unreadable
    : inventory.unreadable ? exportPresetsLeftOut(inventory.unreadable.length) : '';
export const exportPresetEntryLabel = (name: string, origin: 'stored' | 'session') => name + (origin === 'session' ? ' · Session only' : ' · Saved');
export const exportPresetPreviousLabel = (name: string) => 'Previously chosen · “' + name + '”';
export const exportPresetModifiedLabel = (name: string) => 'Modified · “' + name + '”';
export const exportPresetApplied = (name: string, fallback: boolean, session: boolean) => 'Applied “' + name + '”'
  + (session ? ' from this session.' : '.') + (fallback ? ' Export now covers the whole image.' : '');
export const exportPresetDeleted = (name: string, session: boolean) => session
  ? 'Deleted session-only setup “' + name + '”. Stored presets are unchanged.' : 'Deleted stored preset “' + name + '”.';
export const exportPresetReviewPrompt = (name: string, stored: boolean, session: boolean) =>
  'Replace ' + (stored && session ? 'the stored and session-only setups' : stored ? 'the stored preset' : 'the session-only setup')
  + ' named “' + name + '” with these settings?';
