import { FALLBACK_FONT_CATALOG } from '@/lib/shell/fontCatalog';
import { buildFontCatalog } from '@/lib/shell/fontCatalogList';
import { getLocalFontSessionSnapshot } from '@/lib/shell/localFontSession';
import { missingFontSubstitute } from '@/lib/text/fontPresence';
import type { FontOption } from './types';

/**
 * The fonts the app offers for Latin letters: its own list, then the installed ones once they are loaded. In this order,
 * because the search for the nearest font stops when it runs out of time.
 */
export function fontOptions(): FontOption[] {
  const installed = getLocalFontSessionSnapshot().faces;
  const seen = new Set<string>();
  return [...FALLBACK_FONT_CATALOG, ...(installed.length > 0 ? buildFontCatalog(installed, '') : [])].flatMap((entry) => {
    if (entry.group === 'symbols' || entry.group === 'scripts' || entry.group === 'current' || seen.has(entry.value)) return [];
    seen.add(entry.value);
    if (!entry.availableLocally && entry.source !== 'fallback' && missingFontSubstitute(entry.value) !== null) return [];
    const { id, family, label, value } = entry;
    return [{ id, family, label, value, handwriting: entry.group === 'handwriting' }];
  });
}
