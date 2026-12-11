/**
 * Bounded, syntax-only repair of an agy planner reply that is almost one JSON object. It runs only after the reply has
 * failed the strict reader (`extractAgyJsonText` then `JSON.parse`), so a reply that already parses is never touched.
 *
 * Four mechanical defects are repaired, nothing else: prose before the object (or one ```json fence around it), smart
 * quotes around object keys, trailing commas before a closing bracket, and a tail cut off after a complete value that
 * closes cleanly. A repair never adds a key or a value; anything ambiguous (a second object, a brace in the preamble, a
 * reply cut inside a string, after a key, or after a number that may itself be cut) is refused. The repaired object
 * still goes through the unchanged proposal contract.
 */

export type AgyJsonRepairKind = 'preamble' | 'smart-quote-keys' | 'trailing-comma' | 'truncated-tail';

export type AgyJsonRepair = Readonly<{ value: Record<string, unknown>; repairs: readonly AgyJsonRepairKind[] }>;

/** Longest reply text the repair reads; longer replies are left to the retry. */
const MAX_REPAIR_CHARS = 262_144;

/** Smart double quotes a model may put around a key. */
const SMART_QUOTE = /[“”„‟]/u;

/** Returns the repaired object and the repairs used, or null when the text is not one object with mechanical defects. */
export function repairAgyJsonText(raw: string): AgyJsonRepair | null {
  if (raw.length > MAX_REPAIR_CHARS) return null;
  const repairs: AgyJsonRepairKind[] = [];
  let text = raw.trim();

  // One ```json fence: its body, whether or not the closing fence survived a cut-off.
  const fences = text.match(/```/g)?.length ?? 0;
  if (fences > 0) {
    if (fences > 2) return null;
    const open = /```(?:json)?[ \t]*\r?\n?/iu.exec(text);
    if (!open) return null;
    const before = text.slice(0, open.index);
    if (/[{}[\]]/u.test(before)) return null;
    const body = text.slice(open.index + open[0].length);
    const close = body.indexOf('```');
    if (close >= 0 && /[{}[\]]/u.test(body.slice(close + 3))) return null;
    if (before.trim()) repairs.push('preamble');
    text = (close >= 0 ? body.slice(0, close) : body).trim();
  }

  const start = text.indexOf('{');
  if (start < 0) return null;
  if (start > 0) {
    // Prose before the object: refused when it holds a bracket (a second or partial object) or a colon-led key.
    if (/[{}[\]"“”]/u.test(text.slice(0, start))) return null;
    if (!repairs.includes('preamble')) repairs.push('preamble');
    text = text.slice(start);
  }

  if (SMART_QUOTE.test(text)) {
    const swapped = swapSmartQuotedKeys(text);
    if (swapped !== text) {
      repairs.push('smart-quote-keys');
      text = swapped;
    }
  }

  const scanned = scan(text);
  if (scanned === null) return null;
  if (scanned.trailingCommas > 0) repairs.push('trailing-comma');
  if (scanned.closers) repairs.push('truncated-tail');
  if (repairs.length === 0) return null;

  let value: unknown;
  try {
    value = JSON.parse(scanned.text + scanned.closers);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.freeze({ value: value as Record<string, unknown>, repairs: Object.freeze(repairs) });
}

/**
 * Swaps smart quotes for straight ones only where they delimit an object key: outside any straight-quoted string, right
 * after `{` or `,`, around a short key with no quote, backslash or line break, and followed by `:`. Text inside string
 * values (a smart-quoted word in a summary) is never changed.
 */
function swapSmartQuotedKeys(text: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let lastSignificant = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (SMART_QUOTE.test(char) && (lastSignificant === '{' || lastSignificant === ',')) {
      const key = /^([^"\u201C\u201D\u201E\u201F\\\n]{1,200})[\u201C\u201D\u201E\u201F"](\s*:)/u.exec(text.slice(index + 1));
      if (key) {
        out += `"${key[1]}"${key[2]}`;
        index += key[0].length;
        lastSignificant = ':';
        continue;
      }
    }
    if (char === '"') inString = true;
    if (!/\s/u.test(char)) lastSignificant = char;
    out += char;
  }
  return out;
}

/**
 * Walks one top-level object outside strings: drops commas that sit right before a closing bracket and, when the text
 * ends with brackets still open after a complete value, returns the closers to append. Null when the text is not one
 * object (text after it closes, a stray closer) or the cut is not clean.
 */
function scan(text: string): Readonly<{ text: string; closers: string; trailingCommas: number }> | null {
  const stack: string[] = [];
  let out = '';
  let inString = false;
  let escaped = false;
  let trailingCommas = 0;
  let pendingComma = -1;
  let closedAt = -1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (/\s/u.test(char)) {
      out += char;
      continue;
    }
    // Prose after the closed object is dropped, unless it holds another bracket or quote (a second object).
    if (closedAt >= 0) {
      if (/[{}[\]"]/u.test(text.slice(index))) return null;
      break;
    }
    if (char === '}' || char === ']') {
      const expected = stack.pop();
      if (expected !== char) return null;
      if (pendingComma >= 0) {
        out = out.slice(0, pendingComma) + out.slice(pendingComma + 1);
        trailingCommas += 1;
      }
      pendingComma = -1;
      out += char;
      if (stack.length === 0) closedAt = index;
      continue;
    }
    if (pendingComma >= 0 && char === ',') return null;
    pendingComma = char === ',' ? out.length : -1;
    if (char === '{') stack.push('}');
    else if (char === '[') {
      if (stack.length === 0) return null;
      stack.push(']');
    } else if (char === '"') inString = true;
    else if (stack.length === 0) return null;
    out += char;
  }
  if (inString) return null;
  if (stack.length === 0) return { text: out, closers: '', trailingCommas };
  // A cut-off tail: drop one dangling comma, then close only after a complete string, literal, or bracket.
  let body = out.trimEnd();
  if (pendingComma >= 0) body = body.slice(0, -1).trimEnd();
  if (!/(?:["}\]]|\btrue|\bfalse|\bnull)$/u.test(body)) return null;
  return { text: body, closers: stack.reverse().join(''), trailingCommas };
}
