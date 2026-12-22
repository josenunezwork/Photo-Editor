/**
 * For a list kept as one JSON array, where each row is checked alone: a row this build cannot read is left out of the
 * list, and every later save writes it back as it was stored. A newer version of the editor may still read it.
 */

const JSON_SPACE = new Set([' ', '\t', '\n', '\r']);

/**
 * The exact text of each top-level element of a JSON array, for text that JSON.parse has already accepted as an
 * array. Brackets, braces and commas inside strings are skipped by tracking strings and their escapes.
 */
export function topLevelElementTexts(raw: string): string[] | null {
  const texts: string[] = [];
  let depth = 0;
  let inString = false;
  let start = -1;
  for (let at = 0; at < raw.length; at += 1) {
    const char = raw[at]!;
    if (inString) {
      if (char === '\\') at += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '[' || char === '{') {
      depth += 1;
      if (depth === 1) {
        if (char !== '[') return null;
        start = at + 1;
      }
    } else if (char === ']' || char === '}') {
      depth -= 1;
      if (depth === 0) {
        const last = raw.slice(start, at).trim();
        if (last !== '' || texts.length > 0) texts.push(last);
        return raw.slice(at + 1).split('').every((rest) => JSON_SPACE.has(rest)) ? texts : null;
      }
    } else if (char === ',' && depth === 1) {
      texts.push(raw.slice(start, at).trim());
      start = at + 1;
    }
  }
  return null;
}

/** The JSON text of each stored row that `readable` refuses, in stored order; none when the value is not a list. */
export function unreadableRowTexts(raw: string | null, readable: (row: unknown) => boolean): readonly string[] {
  if (!raw) return [];
  try {
    const rows: unknown = JSON.parse(raw);
    const texts = Array.isArray(rows) ? topLevelElementTexts(raw) : null;
    if (!Array.isArray(rows) || !texts || texts.length !== rows.length) return [];
    return texts.filter((_, index) => !readable(rows[index]));
  } catch {
    return [];
  }
}

/**
 * The JSON to store for `rows`, followed by the rows of `raw` that `parse` refuses, unchanged. A row still equal to what
 * its stored text parses to is written back as that text too, so a field or step only a newer version of the editor
 * understands survives. Throws when `raw` holds something other than a list: the caller refuses the save, because
 * writing over it would lose it.
 */
export function listJsonKeepingUnreadable(rows: readonly unknown[], raw: string | null, parse: (row: unknown) => unknown): string {
  const stored: unknown = raw ? JSON.parse(raw) : [];
  const texts = raw && Array.isArray(stored) ? topLevelElementTexts(raw) : [];
  if (!Array.isArray(stored) || texts?.length !== stored.length) throw new Error('The stored list could not be read.');
  const known = new Map<string, string>();
  const unreadable: string[] = [];
  stored.forEach((row: unknown, index) => {
    const parsed = parse(row);
    if (parsed === null) unreadable.push(texts[index]!);
    else known.set(JSON.stringify(parsed), texts[index]!);
  });
  return `[${[...rows.map(row => { const json = JSON.stringify(row); return known.get(json) ?? json; }), ...unreadable].join(',')}]`;
}
