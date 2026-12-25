export const FONT_CATALOG_GROUP_ORDER = [
  'favorite',
  'recent',
  'brand',
  'current',
  'recommended',
  'sans-serif',
  'serif',
  'monospace',
  'display',
  'handwriting',
  'local',
  'scripts',
  'symbols',
] as const;

export type FontCatalogGroupId = (typeof FONT_CATALOG_GROUP_ORDER)[number];
/** The groups a font belongs to by its drawing. */
type FontKind = Extract<FontCatalogGroupId, 'recommended' | 'sans-serif' | 'serif' | 'monospace' | 'display' | 'handwriting'>;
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

function fallbackEntry(
  id: string,
  family: string,
  value: string,
  label: string,
  group: FontKind,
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
  fallbackEntry(
    'condensed',
    'Arial Narrow',
    '"Arial Narrow", "Avenir Next Condensed", "Roboto Condensed", sans-serif',
    'Condensed',
    'display',
    ['narrow', 'size', 'measure'],
  ),
  fallbackEntry(
    'handwriting',
    'Bradley Hand',
    '"Bradley Hand", "Segoe Print", Noteworthy, "Comic Sans MS", cursive',
    'Handwriting',
    'handwriting',
    ['note', 'script', 'pen'],
  ),
];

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

export function browserLocalFontAccessHost(): LocalFontAccessHost | null {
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
    message: 'Fonts on this device show only when you ask.',
  };
}
