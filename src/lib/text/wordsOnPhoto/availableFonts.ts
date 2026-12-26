import { FALLBACK_FONT_CATALOG, primaryFontFamily } from '@/lib/shell/fontCatalog';
import { isGenericFontFamily, missingFontSubstitute } from '@/lib/text/fontPresence';

/** A font resolved from the app's own catalog that is really present on this device. */
export interface ResolvedAppFont {
  /** CSS font-family stack starting with the installed family, ready for TextContent.fontFamily. */
  readonly fontFamily: string;
  /** Plain human-readable name of the font actually drawn on this computer. */
  readonly label: string;
}

/** Built-in font catalog entries indexed by their id suffix (e.g. 'georgia', 'helvetica-neue'). */
const CATALOG_BY_ID = new Map(
  FALLBACK_FONT_CATALOG.map((entry) => [entry.id.replace(/^fallback:/u, ''), entry]),
);

function splitStack(list: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote = '';
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i]!;
    if (ch === ',' && !quote) {
      if (current.trim()) out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
    if (ch === '\\') {
      i += 1;
      current += list[i] ?? '';
      continue;
    }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const GENERIC_LABELS: Readonly<Record<string, string>> = {
  'system-ui': 'System UI',
  '-apple-system': 'System UI',
  'ui-sans-serif': 'System Sans',
  'ui-serif': 'System Serif',
  'ui-monospace': 'System Mono',
  'sans-serif': 'Sans',
  serif: 'Serif',
  monospace: 'Mono',
};

function labelForFamily(family: string): string {
  const lower = family.trim().toLowerCase();
  if (GENERIC_LABELS[lower]) return GENERIC_LABELS[lower]!;
  return primaryFontFamily(family);
}

/**
 * Checks whether a single named CSS family is really drawn on this computer using the app's own
 * canvas glyph-width probe (`fontPresence.ts`). In non-DOM environments returns false so callers
 * can pass a custom probe or fall through cleanly to platform families.
 */
function defaultIsFamilyPresent(family: string): boolean {
  if (typeof document === 'undefined') return false;
  // Pass only the single named family (no generic tail) so missingFontSubstitute answers null iff
  // that exact family is present on the device or declared in document.fonts.
  return missingFontSubstitute(family) === null;
}

/**
 * Picks the first font really present on this computer from an ordered list of app-catalog ids
 * (from `FALLBACK_FONT_CATALOG`). When a stack's first family is missing, walks its remaining named
 * families (e.g. Garamond → Baskerville) before moving to the next catalog entry, and returns a
 * stack starting with the family that is truly there so `FontBrowser` and the photo agree.
 */
export function resolveAvailableAppFont(
  catalogIds: readonly string[],
  isPresent: (family: string) => boolean = defaultIsFamilyPresent,
): ResolvedAppFont {
  const fallbackGeneric = catalogIds.some((id) => id.includes('mono') || id === 'courier-new')
    ? 'monospace'
    : catalogIds.some((id) => id === 'georgia' || id === 'palatino' || id === 'garamond' || id === 'times')
      ? 'serif'
      : 'sans-serif';

  for (const id of catalogIds) {
    const entry = CATALOG_BY_ID.get(id);
    if (!entry) continue;
    const families = splitStack(entry.value);
    const tailGeneric = families.find((family) => {
      const lower = family.toLowerCase();
      return lower === 'sans-serif' || lower === 'serif' || lower === 'monospace';
    }) ?? fallbackGeneric;

    for (let index = 0; index < families.length; index += 1) {
      const family = families[index]!;
      const lower = family.toLowerCase();
      // Skip bare last-resort generics here; keep looking for a real named or platform font first.
      if (lower === 'sans-serif' || lower === 'serif' || lower === 'monospace' || lower === 'cursive' || lower === 'fantasy') {
        continue;
      }
      if (isGenericFontFamily(family)) {
        // Platform families such as system-ui or ui-monospace are guaranteed present.
        const stack = index === 0 ? entry.value : `${families.slice(index).join(', ')}`;
        return { fontFamily: stack, label: labelForFamily(family) };
      }
      if (isPresent(family)) {
        // If the catalog's own leading family is present, keep the exact catalog stack so FontBrowser
        // highlights the catalog entry cleanly; otherwise start the stack at the present substitute.
        const stack = index === 0 ? entry.value : `${family}, ${tailGeneric}`;
        return { fontFamily: stack, label: labelForFamily(family) };
      }
    }
  }

  // Last resort when running in a headless/stub environment without any canvas font metrics.
  const firstEntry = catalogIds.map((id) => CATALOG_BY_ID.get(id)).find(Boolean) ?? FALLBACK_FONT_CATALOG[1]!;
  return { fontFamily: firstEntry.value, label: primaryFontFamily(firstEntry.value) };
}

/** Font roles used across the eight arrangements, every id belonging to `FALLBACK_FONT_CATALOG`. */
export const FONT_ROLE_CANDIDATES = {
  /** Clean neo-grotesque / humanist sans for Swiss modern headlines and crisp subtitles. */
  cleanSans: ['helvetica-neue', 'inter', 'system-ui', 'arial', 'verdana'],
  /** Classic book / magazine serif for editorial headlines. */
  editorialSerif: ['garamond', 'palatino', 'georgia', 'times'],
  /** High-legibility display serif with crisp contrast and italic clarity. */
  displaySerif: ['georgia', 'palatino', 'garamond', 'times'],
  /** Narrow / condensed display sans for bold poster headlines. */
  condensed: ['condensed', 'helvetica-neue', 'arial', 'system-ui'],
  /** Monospace for contemporary shop / studio catalog kickers. */
  mono: ['jetbrains-mono', 'system-mono', 'courier-new'],
} as const;

export type FontRole = keyof typeof FONT_ROLE_CANDIDATES;

export type ResolvedFontPalette = Readonly<Record<FontRole, ResolvedAppFont>>;

export function resolveFontPalette(
  isPresent: (family: string) => boolean = defaultIsFamilyPresent,
): ResolvedFontPalette {
  return {
    cleanSans: resolveAvailableAppFont(FONT_ROLE_CANDIDATES.cleanSans, isPresent),
    editorialSerif: resolveAvailableAppFont(FONT_ROLE_CANDIDATES.editorialSerif, isPresent),
    displaySerif: resolveAvailableAppFont(FONT_ROLE_CANDIDATES.displaySerif, isPresent),
    condensed: resolveAvailableAppFont(FONT_ROLE_CANDIDATES.condensed, isPresent),
    mono: resolveAvailableAppFont(FONT_ROLE_CANDIDATES.mono, isPresent),
  };
}
