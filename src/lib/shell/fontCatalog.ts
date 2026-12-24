import { countNoun } from './copyFormat';

export const FONT_CATALOG_GROUP_ORDER = [
  'brand',
  'current',
  'recommended',
  'sans-serif',
  'serif',
  'monospace',
  'display',
  'local',
] as const;

export type FontCatalogGroupId = (typeof FONT_CATALOG_GROUP_ORDER)[number];
export type FontCatalogSource = 'brand' | 'current' | 'fallback' | 'local';

export interface LocalFontFaceMetadata {
  family: string;
  fullName?: string;
  postscriptName?: string;
  style?: string;
}

export interface FontCatalogEntry {
  availableLocally: boolean;
  faceCount: number;
  family: string;
  group: FontCatalogGroupId;
  id: string;
  keywords: readonly string[];
  label: string;
  /** What a brand kit uses this font for; shown in place of the usual detail. */
  note?: string;
  source: FontCatalogSource;
  styles: readonly string[];
  value: string;
}

export interface FontCatalogGroup {
  entries: FontCatalogEntry[];
  id: FontCatalogGroupId;
  label: string;
}

export interface LocalFontAccessHost {
  isSecureContext?: boolean;
  queryLocalFonts?: () => Promise<readonly unknown[]>;
}

export type LocalFontAccessCapability =
  | { status: 'available'; message: string }
  | { status: 'insecure'; message: string }
  | { status: 'unsupported'; message: string };

export type LocalFontDiscoveryResult =
  | { status: 'loaded'; faces: LocalFontFaceMetadata[]; message: string }
  | { status: 'denied'; faces: []; message: string }
  | { status: 'error'; faces: []; message: string }
  | { status: 'insecure'; faces: []; message: string }
  | { status: 'unsupported'; faces: []; message: string };

const FONT_CATALOG_GROUP_LABELS: Record<FontCatalogGroupId, string> = {
  brand: 'Brand kits',
  current: 'Current document',
  recommended: 'Recommended',
  'sans-serif': 'Sans serif',
  serif: 'Serif',
  monospace: 'Monospace',
  display: 'Display',
  local: 'Installed fonts',
};

function fallbackEntry(
  id: string,
  family: string,
  value: string,
  label: string,
  group: Exclude<FontCatalogGroupId, 'brand' | 'current' | 'local'>,
  keywords: readonly string[] = [],
): FontCatalogEntry {
  return {
    availableLocally: false,
    faceCount: 0,
    family,
    group,
    id: 'fallback:' + id,
    keywords,
    label,
    source: 'fallback',
    styles: [],
    value,
  };
}

/**
 * Browser-safe choices remain usable when Local Font Access is unavailable or
 * denied. Values are complete CSS fallback stacks, so a missing first choice
 * never makes text disappear.
 */
export const FALLBACK_FONT_CATALOG: readonly FontCatalogEntry[] = [
  fallbackEntry(
    'inter',
    'Inter',
    'Inter, system-ui, sans-serif',
    'Sans (Inter)',
    'recommended',
    ['ui', 'interface', 'neutral'],
  ),
  fallbackEntry(
    'system-ui',
    'System UI',
    'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    'System UI',
    'recommended',
    ['native', 'interface', 'platform'],
  ),
  fallbackEntry(
    'arial',
    'Arial',
    'Arial, Helvetica, sans-serif',
    'Arial',
    'sans-serif',
    ['clean', 'neo grotesque'],
  ),
  fallbackEntry(
    'helvetica-neue',
    'Helvetica Neue',
    '"Helvetica Neue", Helvetica, Arial, sans-serif',
    'Helvetica Neue',
    'sans-serif',
    ['swiss', 'neo grotesque'],
  ),
  fallbackEntry(
    'verdana',
    'Verdana',
    'Verdana, Geneva, sans-serif',
    'Verdana',
    'sans-serif',
    ['screen', 'humanist'],
  ),
  fallbackEntry(
    'trebuchet',
    'Trebuchet MS',
    '"Trebuchet MS", Arial, sans-serif',
    'Trebuchet MS',
    'sans-serif',
    ['humanist', 'screen'],
  ),
  fallbackEntry(
    'georgia',
    'Georgia',
    'Georgia, "Times New Roman", serif',
    'Serif',
    'serif',
    ['editorial', 'book'],
  ),
  fallbackEntry(
    'times',
    'Times New Roman',
    '"Times New Roman", Times, serif',
    'Times New Roman',
    'serif',
    ['classic', 'newspaper'],
  ),
  fallbackEntry(
    'palatino',
    'Palatino',
    'Palatino, "Palatino Linotype", "Book Antiqua", serif',
    'Palatino',
    'serif',
    ['book', 'old style'],
  ),
  fallbackEntry(
    'garamond',
    'Garamond',
    'Garamond, Baskerville, serif',
    'Garamond',
    'serif',
    ['book', 'old style'],
  ),
  fallbackEntry(
    'jetbrains-mono',
    'JetBrains Mono',
    '"JetBrains Mono", ui-monospace, monospace',
    'Mono',
    'monospace',
    ['code', 'developer'],
  ),
  fallbackEntry(
    'system-mono',
    'System Monospace',
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    'System Monospace',
    'monospace',
    ['code', 'terminal', 'platform'],
  ),
  fallbackEntry(
    'courier-new',
    'Courier New',
    '"Courier New", Courier, monospace',
    'Courier New',
    'monospace',
    ['typewriter', 'code'],
  ),
  fallbackEntry(
    'impact',
    'Impact',
    'Impact, "Arial Black", sans-serif',
    'Display',
    'display',
    ['headline', 'poster', 'bold'],
  ),
  fallbackEntry(
    'arial-black',
    'Arial Black',
    '"Arial Black", Impact, sans-serif',
    'Arial Black',
    'display',
    ['headline', 'poster', 'heavy'],
  ),
];

function normalizedSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLocaleLowerCase('en-US');
}

function normalizedFamilyKey(value: string): string {
  return normalizedSearchText(value).replace(/\s+/g, ' ');
}

function normalizedMetadataString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized || undefined;
}

function normalizeLocalFontFace(value: unknown): LocalFontFaceMetadata | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const family = normalizedMetadataString(record.family);

  if (!family) {
    return null;
  }

  const fullName = normalizedMetadataString(record.fullName);
  const postscriptName = normalizedMetadataString(record.postscriptName);
  const style = normalizedMetadataString(record.style);

  return {
    family,
    ...(fullName ? { fullName } : {}),
    ...(postscriptName ? { postscriptName } : {}),
    ...(style ? { style } : {}),
  };
}

function uniqueStrings(values: Iterable<string | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values) {
    if (!value) {
      continue;
    }

    const key = normalizedSearchText(value);

    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(value);
  }

  return result;
}

function inferGenericFallback(family: string): 'monospace' | 'sans-serif' | 'serif' {
  const normalized = normalizedFamilyKey(family);

  if (/(mono|code|console|courier|typewriter|menlo|consolas)/.test(normalized)) {
    return 'monospace';
  }

  if (/(serif|times|georgia|garamond|baskerville|palatino|didot|cambria|book antiqua)/.test(normalized)) {
    return 'serif';
  }

  return 'sans-serif';
}

function escapeCssString(value: string): string {
  return value
    .replace(/[\n\r\f]/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/</g, '\\3c ');
}

export function localFontCssFamily(family: string): string {
  const normalized = normalizedMetadataString(family) ?? 'system-ui';
  return '"' + escapeCssString(normalized) + '", ' + inferGenericFallback(normalized);
}

export function primaryFontFamily(fontFamily: string): string {
  const value = fontFamily.trim();

  if (!value) {
    return 'Custom font';
  }

  const quote = value[0];

  if (quote === '"' || quote === "'") {
    let parsed = '';

    for (let index = 1; index < value.length; index += 1) {
      const character = value[index];

      if (character === '\\') {
        if (index + 1 >= value.length) {
          break;
        }

        const hexMatch = /^([0-9a-fA-F]{1,6})([ \t\r\n\f])?/.exec(value.slice(index + 1));

        if (hexMatch) {
          const codePoint = parseInt(hexMatch[1]!, 16);
          if (codePoint > 0 && codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff)) {
            parsed += String.fromCodePoint(codePoint);
          }
          index += hexMatch[0].length;
          continue;
        }

        parsed += value[index + 1]!;
        index += 1;
        continue;
      }

      if (character === quote) {
        return parsed.trim() || 'Custom font';
      }

      parsed += character;
    }

    return parsed.trim() || 'Custom font';
  }

  return value.split(',')[0]?.trim() || 'Custom font';
}

interface LocalFamilyAggregate {
  aliases: string[];
  faceCount: number;
  family: string;
  styles: string[];
}

function aggregateLocalFamilies(faces: readonly LocalFontFaceMetadata[]): LocalFamilyAggregate[] {
  const families = new Map<string, LocalFamilyAggregate>();

  for (const face of faces) {
    const normalizedFace = normalizeLocalFontFace(face);

    if (!normalizedFace) {
      continue;
    }

    const key = normalizedFamilyKey(normalizedFace.family);
    const existing = families.get(key);
    const aliases = [normalizedFace.fullName, normalizedFace.postscriptName];

    if (existing) {
      existing.faceCount += 1;
      existing.aliases = uniqueStrings([...existing.aliases, ...aliases]);
      existing.styles = uniqueStrings([...existing.styles, normalizedFace.style]);
      continue;
    }

    families.set(key, {
      aliases: uniqueStrings(aliases),
      faceCount: 1,
      family: normalizedFace.family,
      styles: uniqueStrings([normalizedFace.style]),
    });
  }

  return [...families.values()].sort((left, right) => left.family.localeCompare(right.family));
}

function localEntry(aggregate: LocalFamilyAggregate): FontCatalogEntry {
  return {
    availableLocally: true,
    faceCount: aggregate.faceCount,
    family: aggregate.family,
    group: 'local',
    id: 'local:' + normalizedFamilyKey(aggregate.family),
    keywords: uniqueStrings([...aggregate.aliases, ...aggregate.styles, 'installed', 'system', 'local']),
    label: aggregate.family,
    source: 'local',
    styles: aggregate.styles,
    value: localFontCssFamily(aggregate.family),
  };
}

function mergeLocalAvailability(entry: FontCatalogEntry, aggregate: LocalFamilyAggregate): FontCatalogEntry {
  return {
    ...entry,
    availableLocally: true,
    faceCount: aggregate.faceCount,
    keywords: uniqueStrings([...entry.keywords, ...aggregate.aliases, ...aggregate.styles, 'installed', 'system', 'local']),
    styles: aggregate.styles,
  };
}

export function buildFontCatalog(
  faces: readonly LocalFontFaceMetadata[] = [],
  currentFontFamily?: string,
  brandFonts: readonly { readonly value: string; readonly note: string }[] = [],
): FontCatalogEntry[] {
  const localFamilies = aggregateLocalFamilies(faces);
  const localByFamily = new Map(localFamilies.map((aggregate) => [normalizedFamilyKey(aggregate.family), aggregate]));
  const fallbackFamilies = new Set<string>();
  const entries = FALLBACK_FONT_CATALOG.map((entry) => {
    const familyKey = normalizedFamilyKey(entry.family);
    fallbackFamilies.add(familyKey);
    const local = localByFamily.get(familyKey);
    return local ? mergeLocalAvailability(entry, local) : { ...entry, keywords: [...entry.keywords], styles: [...entry.styles] };
  });

  for (const local of localFamilies) {
    if (!fallbackFamilies.has(normalizedFamilyKey(local.family))) {
      entries.push(localEntry(local));
    }
  }

  const currentValue = currentFontFamily?.trim();

  if (currentValue && !entries.some((entry) => entry.value === currentValue)) {
    const currentFamily = primaryFontFamily(currentValue);
    const local = localByFamily.get(normalizedFamilyKey(currentFamily));
    entries.unshift({
      availableLocally: local !== undefined,
      faceCount: local?.faceCount ?? 0,
      family: currentFamily,
      group: 'current',
      id: 'current:' + currentValue,
      keywords: uniqueStrings([...(local?.aliases ?? []), ...(local?.styles ?? []), 'document', 'current', 'custom']),
      label: currentFamily,
      source: 'current',
      styles: local?.styles ?? [],
      value: currentValue,
    });
  }

  if (brandFonts.length === 0) return entries;

  // A font a kit uses moves up from the group it is normally listed in, so no font is listed twice.
  const brand = brandFonts.map(({ value, note }): FontCatalogEntry => {
    const listed = entries.find((entry) => entry.value === value);
    if (listed) return { ...listed, group: 'brand', note };
    const family = primaryFontFamily(value);
    const local = localByFamily.get(normalizedFamilyKey(family));
    return {
      availableLocally: local !== undefined,
      faceCount: local?.faceCount ?? 0,
      family,
      group: 'brand',
      id: 'brand:' + value,
      keywords: uniqueStrings([...(local?.aliases ?? []), ...(local?.styles ?? [])]),
      label: family,
      note,
      source: 'brand',
      styles: local?.styles ?? [],
      value,
    };
  });
  const used = new Set(brand.map((entry) => entry.value));
  return [...brand, ...entries.filter((entry) => !used.has(entry.value))];
}

export function filterFontCatalog(entries: readonly FontCatalogEntry[], query: string): FontCatalogEntry[] {
  const tokens = normalizedSearchText(query).split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return entries.map((entry) => ({ ...entry, keywords: [...entry.keywords], styles: [...entry.styles] }));
  }

  return entries.filter((entry) => {
    const haystack = normalizedSearchText([
      entry.label,
      entry.family,
      entry.group,
      FONT_CATALOG_GROUP_LABELS[entry.group],
      entry.source,
      entry.note ?? '',
      entry.availableLocally ? 'installed local system' : '',
      ...entry.keywords,
      ...entry.styles,
    ].join(' '));

    return tokens.every((token) => haystack.includes(token));
  });
}

export function groupFontCatalog(entries: readonly FontCatalogEntry[]): FontCatalogGroup[] {
  return FONT_CATALOG_GROUP_ORDER.flatMap((id) => {
    const groupEntries = entries.filter((entry) => entry.group === id);
    return groupEntries.length > 0 ? [{ entries: groupEntries, id, label: FONT_CATALOG_GROUP_LABELS[id] }] : [];
  });
}

export type FontBrowserListKeyboardAction = { type: 'focus'; optionId: string };

/**
 * Maps a keydown on the font-browser listbox to a roving-focus intent,
 * following the WAI-ARIA APG listbox pattern: ArrowUp/ArrowDown move focus
 * across the flattened option list (wrapping at both ends, so navigation
 * crosses group boundaries the same way the Command Palette listbox does), and
 * Home/End jump to the ends. Returns `null` for keys the listbox does not
 * handle so callers can leave the event's default behavior intact.
 */
export function fontBrowserListKeyboardAction(
  key: string,
  activeOptionId: string | null,
  optionIds: readonly string[],
): FontBrowserListKeyboardAction | null {
  if (optionIds.length === 0) {
    return null;
  }

  const currentIndex = activeOptionId === null ? -1 : optionIds.indexOf(activeOptionId);
  const lastIndex = optionIds.length - 1;
  const anchor = currentIndex < 0 ? 0 : currentIndex;

  switch (key) {
    case 'ArrowDown':
      return { type: 'focus', optionId: optionIds[(anchor + 1) % optionIds.length] };
    case 'ArrowUp':
      return { type: 'focus', optionId: optionIds[(anchor - 1 + optionIds.length) % optionIds.length] };
    case 'Home':
      return { type: 'focus', optionId: optionIds[0] };
    case 'End':
      return { type: 'focus', optionId: optionIds[lastIndex] };
    default:
      return null;
  }
}

function browserLocalFontAccessHost(): LocalFontAccessHost | null {
  if (typeof window === 'undefined') {
    return null;
  }

  return window as unknown as LocalFontAccessHost;
}

export function localFontAccessCapability(
  host: LocalFontAccessHost | null = browserLocalFontAccessHost(),
): LocalFontAccessCapability {
  if (!host || typeof host.queryLocalFonts !== 'function') {
    return {
      status: 'unsupported',
      message: 'This browser cannot list installed fonts. Built-in fonts are still available.',
    };
  }

  if (host.isSecureContext === false) {
    return {
      status: 'insecure',
      message: 'Installed fonts can only be listed from a secure page or localhost.',
    };
  }

  return {
    status: 'available',
    message: 'Installed fonts are private until you choose Load Installed Fonts.',
  };
}

function errorName(error: unknown): string {
  if (!error || typeof error !== 'object' || !('name' in error)) {
    return '';
  }

  return typeof error.name === 'string' ? error.name : '';
}

export async function discoverLocalFonts(
  host: LocalFontAccessHost | null = browserLocalFontAccessHost(),
): Promise<LocalFontDiscoveryResult> {
  const capability = localFontAccessCapability(host);

  if (capability.status !== 'available') {
    return { status: capability.status, faces: [], message: capability.message };
  }

  const queryLocalFonts = host?.queryLocalFonts;

  if (!queryLocalFonts) {
    return {
      status: 'unsupported',
      faces: [],
      message: 'This browser cannot list installed fonts. Built-in fonts are still available.',
    };
  }

  try {
    const result = await queryLocalFonts.call(host);
    const faces = Array.isArray(result)
      ? result.map(normalizeLocalFontFace).filter((face): face is LocalFontFaceMetadata => face !== null)
      : [];
    const familyCount = aggregateLocalFamilies(faces).length;

    return {
      status: 'loaded',
      faces,
      message: 'Loaded ' + countNoun(familyCount, 'installed font family', 'installed font families') + '.',
    };
  } catch (error) {
    const name = errorName(error);

    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return {
        status: 'denied',
        faces: [],
        message: 'Access to installed fonts was not granted. Built-in fonts are still available.',
      };
    }

    return {
      status: 'error',
      faces: [],
      message: 'Installed fonts could not be loaded. Built-in fonts are still available.',
    };
  }
}
