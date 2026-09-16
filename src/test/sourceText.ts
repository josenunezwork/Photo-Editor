/**
 * The code half of a module's source text, for tests that scan source as text.
 *
 * A negative assertion over a whole module — "this file never names `fetch(`",
 * "nothing here says `dispatch`" — is a statement about what the module DOES,
 * so it must read the code and not the prose. Run against raw source it also
 * bans the words from every comment, which turns the module's own explanation
 * of the rule into a test failure: the comment that argues *against* granting
 * authority necessarily names the authority it refuses. Pass the source through
 * {@link codeOnly} first and the assertion says what it means.
 *
 * The contract a reader cannot infer: every comment character becomes a space
 * and every newline survives, so line and column numbers are unchanged and a
 * failure excerpt still points at the real line. String and template literals
 * are code — a banned token inside one still fires, which is what keeps
 * `fetch('…')` and a `` `${base}/fetch` `` template from hiding behind quotes.
 *
 * Fail direction: the scanner is lexical, not a parser. It does not model JSX
 * text, so `<span>a//b</span>` outside braces is read as a line comment and
 * blanked; a token hidden in JSX prose therefore escapes the ban. That is the
 * same direction `scripts/check-ui-contract.ts` chose for its `skipComments`
 * rules, and it is the safe one here too: a missed ban is visible in review,
 * while blanking live code would hide a violation for good.
 *
 * Pointer: the trap table in `docs/plan/17-comment-audit-2026-09-16.md` § 4
 * lists the assertions this helper exists for.
 */

/** Characters after which a `/` opens a regular expression rather than divides. */
const REGEX_ALLOWED_AFTER = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '<', '>', '\n',
]);

/** Keywords after which a `/` opens a regular expression (`return /x/.test(s)`). */
const REGEX_ALLOWED_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await',
]);

function startsRegex(source: string, index: number): boolean {
  let cursor = index - 1;
  while (cursor >= 0 && /\s/u.test(source[cursor] as string)) cursor -= 1;
  if (cursor < 0) return true;
  const previous = source[cursor] as string;
  if (REGEX_ALLOWED_AFTER.has(previous)) return true;
  if (!/[A-Za-z0-9_$]/u.test(previous)) return false;
  let start = cursor;
  while (start >= 0 && /[A-Za-z0-9_$]/u.test(source[start] as string)) start -= 1;
  return REGEX_ALLOWED_KEYWORDS.has(source.slice(start + 1, cursor + 1));
}

/**
 * Blank every comment in `source`, preserving line count, column positions and
 * every string, template and regular-expression literal.
 *
 * Blanks `//` line comments (trailing ones included), `/* … *\/` and `/** … *\/`
 * blocks wherever they appear — a JSDoc `@example` block is a comment and goes
 * with them — and the interior of a JSX `{/* … *\/}` comment, whose braces are
 * code and stay. Everything else is returned byte for byte.
 */
export function codeOnly(source: string): string {
  const out = source.split('');
  const blank = (from: number, to: number): void => {
    for (let i = from; i < to; i += 1) if (out[i] !== '\n') out[i] = ' ';
  };
  // `templates` records, for each open template literal, how many `{` have been
  // seen inside its current `${…}` substitution, so the matching `}` returns to
  // the template rather than ending an object literal.
  const templates: number[] = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index] as string;
    const next = source[index + 1];
    if (character === '/' && next === '/') {
      let end = index;
      while (end < source.length && source[end] !== '\n') end += 1;
      blank(index, end);
      index = end;
      continue;
    }
    if (character === '/' && next === '*') {
      let end = source.indexOf('*/', index + 2);
      end = end === -1 ? source.length : end + 2;
      blank(index, end);
      index = end;
      continue;
    }
    if (character === "'" || character === '"') {
      index += 1;
      while (index < source.length && source[index] !== character) {
        if (source[index] === '\\') index += 1;
        else if (source[index] === '\n') break;
        index += 1;
      }
      index += 1;
      continue;
    }
    if (character === '`') {
      templates.push(0);
      index += 1;
      while (index < source.length) {
        const inner = source[index] as string;
        if (inner === '\\') { index += 2; continue; }
        if (inner === '`') { templates.pop(); index += 1; break; }
        if (inner === '$' && source[index + 1] === '{') { index += 2; break; }
        index += 1;
      }
      continue;
    }
    if (character === '{' && templates.length > 0) {
      templates[templates.length - 1] += 1;
      index += 1;
      continue;
    }
    if (character === '}' && templates.length > 0) {
      const depth = templates[templates.length - 1] as number;
      if (depth === 0) {
        // Back inside the template literal that opened this substitution.
        index += 1;
        while (index < source.length) {
          const inner = source[index] as string;
          if (inner === '\\') { index += 2; continue; }
          if (inner === '`') { templates.pop(); index += 1; break; }
          if (inner === '$' && source[index + 1] === '{') { index += 2; break; }
          index += 1;
        }
        continue;
      }
      templates[templates.length - 1] = depth - 1;
      index += 1;
      continue;
    }
    if (character === '/' && startsRegex(source, index)) {
      let cursor = index + 1;
      let inClass = false;
      while (cursor < source.length) {
        const inner = source[cursor] as string;
        if (inner === '\\') { cursor += 2; continue; }
        if (inner === '\n') break;
        if (inner === '[') inClass = true;
        else if (inner === ']') inClass = false;
        else if (inner === '/' && !inClass) { cursor += 1; break; }
        cursor += 1;
      }
      index = cursor;
      continue;
    }
    index += 1;
  }
  return out.join('');
}
