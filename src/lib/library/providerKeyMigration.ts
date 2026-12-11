/**
 * The one-time move of BYO provider keys out of the desktop page's IndexedDB
 * and into the shell's `keys` section (encrypted with the system Keychain's
 * safe-storage key). docs/adr/0265-draft-adr-provider-keys-on-desktop-live-in-the-shell.md.
 *
 * Per provider, in order: read the IndexedDB row; `keys.set` it; read it back
 * with `keys.get` and compare in memory; only then delete the IndexedDB row.
 * Any failure (a set or get refused, a read-back that differs, a delete that
 * fails) leaves the IndexedDB row where it was, and the next start tries again.
 * A crash between the set and the delete leaves both copies, holding the same
 * value; the next start sets it again (idempotent), verifies and deletes.
 *
 * A key value is never logged, never put in an error and never returned: the
 * outcome is counts only. A row that does not pass the storable-key rule is
 * left alone rather than sent anywhere.
 *
 * Import-light like the store: one runtime import (the IndexedDB door) and
 * types only from the platform seam.
 */

import type { PlatformKeysSection } from '@/lib/platform/host/platformHost';
import { runProviderKeyStore } from './libraryDb';

type Provider = 'openai' | 'gemini';

/** The page's own provider-key rows, as the migration needs them. */
export interface ProviderKeyRows {
  /** The raw row's key for `provider`, or null when there is none. Throws when the store cannot be read. */
  read(provider: Provider): Promise<unknown>;
  /** Deletes the row; throws when it could not. */
  remove(provider: Provider): Promise<void>;
}

/** The IndexedDB `providerKeys` store of `gimpshop-library`, through its one door. */
export const indexedDbProviderKeyRows: ProviderKeyRows = {
  read: provider => runProviderKeyStore<unknown>('readonly', store => store.get(provider)),
  remove: async (provider) => { await runProviderKeyStore('readwrite', store => store.delete(provider)); },
};

export interface ProviderKeyMigrationOutcome {
  /** Keys now held by the shell whose IndexedDB copy was deleted. */
  readonly moved: number;
  /** Keys whose IndexedDB copy was kept (a failure; retried next start). */
  readonly kept: number;
}

export interface ProviderKeyMigrationOptions {
  readonly providers: readonly Provider[];
  /** The storable-key rule; a row failing it is left in place, never sent. */
  readonly isStorable: (value: unknown) => value is string;
  readonly rows?: ProviderKeyRows;
}

/** The stored value of a `{ id, key }` row, or null for anything else. */
function rowValue(row: unknown, provider: Provider, isStorable: (value: unknown) => value is string): string | null {
  if (!row || typeof row !== 'object') return null;
  const record = row as { id?: unknown; key?: unknown };
  return record.id === provider && isStorable(record.key) ? record.key : null;
}

/** Moves one provider's key; true when the IndexedDB copy was deleted after a verified read-back. */
async function moveOne(keys: PlatformKeysSection, rows: ProviderKeyRows, provider: Provider, value: string): Promise<boolean> {
  try {
    const current = await keys.get({ provider });
    // A different, readable key already in the shell is the person's newer one (set on this
    // desktop after a failed move): never overwrite it with the older page copy.
    if (current.ok && current.value.value !== null && current.value.value !== value) return false;
    const set = await keys.set({ provider, value });
    if (!set.ok) return false;
    const readBack = await keys.get({ provider });
    if (!readBack.ok || readBack.value.value !== value) return false;
    await rows.remove(provider);
    return true;
  } catch {
    return false;
  }
}

/**
 * Moves every stored page key into the shell's `keys` section. Never throws;
 * an unreadable IndexedDB counts nothing and changes nothing.
 */
export async function migrateProviderKeysToHost(
  keys: PlatformKeysSection,
  options: ProviderKeyMigrationOptions,
): Promise<ProviderKeyMigrationOutcome> {
  const rows = options.rows ?? indexedDbProviderKeyRows;
  let moved = 0;
  let kept = 0;
  for (const provider of options.providers) {
    let row: unknown;
    try {
      row = await rows.read(provider);
    } catch {
      continue;
    }
    if (row === undefined || row === null) continue;
    const value = rowValue(row, provider, options.isStorable);
    if (value === null) {
      kept += 1;
      continue;
    }
    if (await moveOne(keys, rows, provider, value)) moved += 1;
    else kept += 1;
  }
  return { moved, kept };
}
