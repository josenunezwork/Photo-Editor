import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportPresetInventory } from '@/lib/export/exportPresetInventory';

export const EXPORT_PRESET_INVENTORY_COPY = {
  refresh: 'Refresh Presets',
  retry: 'Retry Reading',
  label: 'Saved export preset',
  choose: 'Choose a preset',
  empty: 'No saved presets yet',
  unknown: 'Stored presets not confirmed',
  unavailable: 'Browser storage could not be read. Export remains available; new setups can be kept for this session.',
  unreadable: 'Stored presets could not be read completely. They will not be overwritten. Export remains available.',
  oversized: 'Stored presets exceed the supported size. They will not be overwritten. Export remains available.',
  refreshed: 'Preset inventory refreshed. Export settings and session-only setups are unchanged.',
  changed: 'The stored preset changed or disappeared. Choose it again to review the current setup before deleting.',
  replacementChanged: 'The replacement target changed. Save again to review the current preset.',
  deleteFailed: 'Deletion was not saved. The stored preset remains listed; retry only when you are ready.',
  deleteBlocked: 'Stored presets could not be confirmed. Nothing was deleted.',
  sessionFull: 'All ' + countNoun(12, 'session-only preset slot') + ' are in use. Delete a session-only setup before keeping another.',
  conflict: 'Stored and session-only setups share a name. Choose which one to apply; Save reviews any replacement.',
  previous: 'The previously chosen preset is no longer in this inventory. Export settings are unchanged; choose a current preset to delete it.',
  concurrency: 'Each save rereads browser storage. Simultaneous changes in another window can still race with the write.',
} as const;

export const exportPresetInventoryNotice = (inventory: ExportPresetInventory) => inventory.kind === 'unavailable'
  ? EXPORT_PRESET_INVENTORY_COPY.unavailable : inventory.kind === 'unreadable'
    ? inventory.reason === 'oversized' ? EXPORT_PRESET_INVENTORY_COPY.oversized : EXPORT_PRESET_INVENTORY_COPY.unreadable
    : '';
export const exportPresetEntryLabel = (name: string, origin: 'stored' | 'session') => name + (origin === 'session' ? ' · Session only' : ' · Stored');
export const exportPresetPreviousLabel = (name: string) => 'Previously chosen · “' + name + '”';
export const exportPresetModifiedLabel = (name: string) => 'Modified · “' + name + '”';
export const exportPresetApplied = (name: string, fallback: boolean, session: boolean) => 'Applied “' + name + '”'
  + (session ? ' from this session.' : '.') + (fallback ? ' Export scope fell back to Document.' : '');
export const exportPresetDeleted = (name: string, session: boolean) => session
  ? 'Deleted session-only setup “' + name + '”. Stored presets are unchanged.' : 'Deleted stored preset “' + name + '”.';
export const exportPresetReviewPrompt = (name: string, stored: boolean, session: boolean) =>
  'Replace ' + (stored && session ? 'the stored and session-only setups' : stored ? 'the stored preset' : 'the session-only setup')
  + ' named “' + name + '” with these settings?';
