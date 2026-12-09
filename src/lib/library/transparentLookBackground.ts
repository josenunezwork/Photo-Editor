/**
 * Whether a Look's background leaves see-through pixels ('transparent' or an 8-digit hex below full alpha).
 * Kept out of `batchExportSettings.ts`, which is pinned to the batch-export review chunk, so the Look dialog can ask
 * without that chunk joining its first-use download.
 */
export function isTransparentLookBackground(background: string | null | undefined): boolean {
  if (!background) return false;
  const normalized = background.trim().toLowerCase();
  if (normalized === 'transparent') return true;
  return /^#[0-9a-f]{8}$/.test(normalized) && Number.parseInt(normalized.slice(7, 9), 16) < 255;
}
