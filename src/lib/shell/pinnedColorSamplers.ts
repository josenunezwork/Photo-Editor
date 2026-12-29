import { MAX_PINNED_COLOR_SAMPLERS, normalizeStoredRecord, PINNED_COLOR_SAMPLERS_STORAGE_KEY, type PinnedColorSampler } from '@/lib/color/colorSamplers';
import { isRecord } from '@/lib/guards';
import { storedValue, withRowsOfOtherWindows } from '@/lib/platform/storedList';

/** The stored rows, in either form this version wrote; throws for any other, which is then never written over. */
function storedSamplerRows(raw: string): readonly unknown[] {
  const parsed: unknown = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  if (isRecord(parsed) && parsed.version === 1 && Array.isArray(parsed.records)) return parsed.records;
  throw new Error('The stored samplers are in a form of another version.');
}

const pinnedSamplers = storedValue<readonly PinnedColorSampler[]>({
  key: PINNED_COLOR_SAMPLERS_STORAGE_KEY, empty: [],
  parse: raw => {
    const byId = new Map<string, PinnedColorSampler>();
    for (const row of storedSamplerRows(raw)) {
      const record = normalizeStoredRecord(row, byId.size);
      if (record && !byId.has(record.id) && byId.size < MAX_PINNED_COLOR_SAMPLERS) byId.set(record.id, record);
    }
    return [...byId.values()];
  },
  text: (records, raw) => JSON.stringify({
    version: 1,
    records: [
      ...records.map(normalizeStoredRecord).filter(record => record !== null).slice(0, MAX_PINNED_COLOR_SAMPLERS),
      ...(raw === null ? [] : storedSamplerRows(raw)).filter((row, index) => normalizeStoredRecord(row, index) === null),
    ],
  }),
});

export const loadPinnedColorSamplers = (): PinnedColorSampler[] => [...pinnedSamplers.read()];

/** Stores what this window changed from `before` to `records`, beside what another window pinned meanwhile. */
export function persistPinnedColorSamplers(records: readonly PinnedColorSampler[], before: readonly PinnedColorSampler[]): boolean {
  return pinnedSamplers.change(stored => withRowsOfOtherWindows(records, stored, before.map(({ id }) => id), ({ id }) => id)).stored;
}
