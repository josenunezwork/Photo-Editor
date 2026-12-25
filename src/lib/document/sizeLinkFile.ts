import { isRecord } from '@/lib/guards';
import { LINKED_PARTS, type AgreedLayer, type AgreedPart, type SizeLink } from '@/model/SizeLink';

/** Longer than any id or print the app writes. */
const MOST_LETTERS = 160;
const MOST_LAYERS = 4096;
/** How many earlier values of one part are remembered. */
export const MOST_SEEN = 12;

const isName = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MOST_LETTERS;

function parsePart(value: unknown): AgreedPart | null {
  if (!isRecord(value) || !isName(value.own) || !isName(value.version) || !isName(value.by)) return null;
  const seen = Array.isArray(value.seen) ? value.seen.filter(isName).slice(-MOST_SEEN) : [];
  return { own: value.own, version: value.version, by: value.by, ...(seen.length > 0 ? { seen } : {}), ...(value.ownWay === true ? { ownWay: true as const } : {}), ...(isName(value.passed) ? { passed: value.passed } : {}) };
}

function parseLayer(value: unknown): AgreedLayer | null {
  if (!isRecord(value) || !isName(value.by)) return null;
  const given = isRecord(value.parts) ? value.parts : {};
  const parts = Object.fromEntries(LINKED_PARTS.flatMap((part) => {
    const agreed = parsePart(given[part]);
    return agreed ? [[part, agreed]] : [];
  }));
  return { by: value.by, parts, ...(value.gone === true ? { gone: true as const } : {}), ...(value.alone === true ? { alone: true as const } : {}), ...(value.passed === true ? { passed: true as const } : {}) };
}

/** The link out of a saved file. A damaged one is left out: the picture itself does not need it. */
export function parseSizeLink(value: unknown): SizeLink | undefined {
  if (!isRecord(value) || !isName(value.family) || !isName(value.size) || !isRecord(value.keys) || !isRecord(value.layers)) return undefined;
  const keys = Object.entries(value.keys).filter((entry): entry is [string, string] => isName(entry[0]) && isName(entry[1]));
  const layers = Object.entries(value.layers).flatMap(([key, entry]) => {
    const layer = isName(key) ? parseLayer(entry) : null;
    return layer ? [[key, layer] as const] : [];
  });
  if (keys.length > MOST_LAYERS || layers.length > MOST_LAYERS) return undefined;
  const fit = value.fit === 'stretch' || value.fit === 'whole' ? value.fit : 'cover';
  return { family: value.family, size: value.size, fit, keys: Object.fromEntries(keys), layers: Object.fromEntries(layers) };
}
