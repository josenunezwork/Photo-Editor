import { primaryFontFamily, type LocalFontFaceMetadata } from './fontCatalog';

const WEIGHT_NAMES: Readonly<Record<number, string>> = {
  100: 'Thin', 200: 'Extra Light', 300: 'Light', 400: 'Regular', 500: 'Medium',
  600: 'Semibold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black',
};

const ALL_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/** Built-in choices known to carry more than Regular and Bold; used until the browser shares the installed faces. */
const BUILT_IN_WEIGHTS: Readonly<Record<string, readonly number[]>> = {
  inter: ALL_WEIGHTS,
  'system-ui': ALL_WEIGHTS,
  'helvetica neue': [100, 200, 300, 400, 500, 700],
  'jetbrains mono': [100, 200, 300, 400, 500, 600, 700, 800],
};

export function fontWeightName(weight: number): string {
  return WEIGHT_NAMES[weight] ?? weight.toString();
}

function weightOfFace(style: string): number {
  const name = style.toLocaleLowerCase('en-US').replace(/[\s_-]+/g, '');
  if (/(extra|ultra)light/.test(name)) return 200;
  if (/thin|hairline/.test(name)) return 100;
  if (/(semi|demi)bold|^demi/.test(name)) return 600;
  if (/(extra|ultra)bold/.test(name)) return 800;
  if (/black|heavy/.test(name)) return 900;
  if (/light/.test(name)) return 300;
  if (/medium/.test(name)) return 500;
  if (/bold/.test(name)) return 700;
  return 400;
}

/**
 * The weights a font offers beyond the Bold button's two, lightest first; empty when Bold already covers them.
 * Installed faces win over the built-in list, because they say what this computer really has.
 */
export function fontWeightChoices(fontFamily: string, installed: readonly LocalFontFaceMetadata[]): readonly number[] {
  const family = primaryFontFamily(fontFamily).toLocaleLowerCase('en-US');
  const faces = installed.filter(face => face.family.toLocaleLowerCase('en-US') === family);
  const weights = faces.length > 1
    ? [...new Set(faces.map(face => weightOfFace(face.style ?? '')))].sort((left, right) => left - right)
    : BUILT_IN_WEIGHTS[family] ?? [];
  return weights.length > 2 ? weights : [];
}
