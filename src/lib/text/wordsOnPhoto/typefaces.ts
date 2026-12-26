import { FALLBACK_FONT_CATALOG } from '@/lib/shell/fontCatalog';
import { missingFontSubstitute } from '@/lib/text/fontPresence';

/** A typeface this computer has. */
export interface Typeface {
  /** For `TextContent.fontFamily`: this typeface, then what may stand in for it on another computer. */
  readonly family: string;
  readonly name: string;
}

/**
 * What the words may be set in, the best first. The first one the computer has is used and named. The app's font list
 * shows them all once they are installed; each row ends on typefaces that both macOS and Windows have.
 */
const TYPEFACES = {
  didone: ['Didot', 'Bodoni 72', 'Bodoni MT', 'Baskerville', 'Georgia', 'Times New Roman'],
  book: ['Baskerville', 'Hoefler Text', 'Palatino', 'Palatino Linotype', 'Georgia', 'Times New Roman'],
  grotesque: ['Helvetica Neue', 'Inter', 'Segoe UI', 'Arial'],
  geometric: ['Avenir Next', 'Futura', 'Century Gothic', 'Segoe UI', 'Arial'],
  condensed: ['Avenir Next Condensed', 'Arial Narrow', 'Roboto Condensed', 'Arial'],
} as const;

export type TypefaceKind = keyof typeof TYPEFACES;
export type Typefaces = Readonly<Record<TypefaceKind, Typeface>>;

const isInstalled = (name: string) => typeof document !== 'undefined' && missingFontSubstitute(`"${name}"`) === null;

export function findTypefaces(has: (name: string) => boolean = isInstalled): Typefaces {
  const find = (kind: TypefaceKind): Typeface => {
    const names: readonly string[] = TYPEFACES[kind];
    const found = names.findIndex(has);
    const from = found < 0 ? names.length - 1 : found;
    const name = names[from]!;
    // Written as the font list writes it, so that the list marks it as the chosen one.
    const listed = FALLBACK_FONT_CATALOG.find((entry) => entry.family === name);
    const generic = kind === 'didone' || kind === 'book' ? 'serif' : 'sans-serif';
    return { name, family: listed?.value ?? [...names.slice(from).map((each) => `"${each}"`), generic].join(', ') };
  };
  return { didone: find('didone'), book: find('book'), grotesque: find('grotesque'), geometric: find('geometric'), condensed: find('condensed') };
}
