/**
 * Shared guard for post-image-edit overlay-text repairs.
 *
 * After a successful image edit on an overlay-text removal task, running `unmix_overlay_text(..., mode='auto')`
 * (or omitting `mode`, which defaults to `'auto'`) re-introduces grey patches and embossed letter outlines over
 * the cleaned image. Only `mode='plates'` with `base_rgba` set to the edited result is allowed after an image edit.
 */

const ERASE_BACKGROUND_RE = /\b(?:remove|erase|delete|strip|clear)\s+(?:the\s+|all\s+)?(?:white\s+|grey\s+|gray\s+)?background\b/i;
const OVERLAY_TEXT_REMOVAL_RE = /\b(?:remove|erase|delete|strip|wipe|clear)\b.{0,80}\b(?:text|lettering|words?|letters?|promo(?:tional)?|watermark|overlay|caption|typography)\b/i;
const SURFACE_TEXT_REMOVAL_RE = /^(?:(?:please|actually),? +)*(?:remove|erase|delete|strip|wipe|clear) +(?:all +)?(?:the +)?(?:(?:original|printed|painted|embossed) +)?(?:text|lettering|words?|letters?|numbers?) +(?:from|on|off) +(?:the |this |that )?(?:(?:front|back|left|right|upper|lower|locker|cabinet|mailbox|product) +){0,3}(?:doors?|panels?|plates?|faces?|painted surfaces?)\b/iu;

export const POST_EDIT_UNMIX_OVERLAY_TEXT_FEEDBACK =
  'After a successful image edit on an overlay-text removal task, unmix_overlay_text may only be called with mode="plates" and base_rgba set to the edited result (never mode="auto", mode="unmix", or omitted mode). Use unmix_overlay_text(src, mask, mode="plates", base_rgba=images["REPAIR"], clean_white_backdrop=True) for plates, or level_flat_panels(...) for flat-panel tonal shifts.';

export function isProductSurfaceTextRemovalIntent(text: string): boolean {
  return SURFACE_TEXT_REMOVAL_RE.test(text.trim());
}

function isOverlayTextRequest(text: string): boolean {
  return OVERLAY_TEXT_REMOVAL_RE.test(text) && !ERASE_BACKGROUND_RE.test(text);
}

/** The newest authored text request determines whether restoring original lettering is part of the task. */
export function isOverlayTextRemovalIntent(
  texts: readonly (string | null | undefined)[],
  proposedEdits: readonly string[] = [],
): boolean {
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    const text = texts[index];
    if (typeof text !== 'string') continue;
    if (isProductSurfaceTextRemovalIntent(text)) return false;
    if (isOverlayTextRequest(text)) return true;
  }
  return proposedEdits.some(text => !isProductSurfaceTextRemovalIntent(text) && isOverlayTextRequest(text));
}

export interface DisallowedPostEditUnmixCall {
  readonly line: number;
  readonly reason: 'non-plates-mode' | 'missing-base-rgba';
}

function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

/** Skips a Python string literal starting at `index` (supports single, double, and triple quotes) and returns the index after the closing quote. */
function skipPythonString(source: string, index: number): number {
  const quote = source[index]!;
  const triple = source[index + 1] === quote && source[index + 2] === quote;
  let i = index + (triple ? 3 : 1);
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (triple) {
      if (ch === quote && source[i + 1] === quote && source[i + 2] === quote) return i + 3;
      i += 1;
    } else {
      if (ch === quote || ch === '\n') return i + 1;
      i += 1;
    }
  }
  return i;
}

/** Splits a Python call's top-level argument list on commas, respecting nested brackets/parens and string literals. */
function splitTopLevelArgs(argText: string): string[] {
  const args: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < argText.length; ) {
    const ch = argText[i]!;
    if (ch === '#') {
      while (i < argText.length && argText[i] !== '\n') i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipPythonString(argText, i);
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      args.push(argText.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }
  args.push(argText.slice(start));
  return args.map(part => part.trim()).filter(part => part.length > 0);
}

/**
 * Inspects a Python experiment program for any `unmix_overlay_text(...)` call that violates the post-image-edit contract:
 * every call after a successful image edit on an overlay-text task MUST pass `mode='plates'` (or `mode="plates"`)
 * AND a non-`None` `base_rgba=...` argument.
 */
export function findDisallowedPostEditUnmixCall(program: string): DisallowedPostEditUnmixCall | null {
  const needle = 'unmix_overlay_text';
  let line = 1;
  for (let i = 0; i < program.length; ) {
    const ch = program[i]!;
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === '#') {
      while (i < program.length && program[i] !== '\n') i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = skipPythonString(program, i);
      for (let k = i; k < end; k += 1) {
        if (program[k] === '\n') line += 1;
      }
      i = end;
      continue;
    }
    if (
      program.startsWith(needle, i)
      && !isIdentChar(program[i - 1])
      && !isIdentChar(program[i + needle.length])
    ) {
      const callLine = line;
      let j = i + needle.length;
      while (j < program.length && (program[j] === ' ' || program[j] === '\t' || program[j] === '\r' || program[j] === '\n')) {
        j += 1;
      }
      if (program[j] === '(') {
        let depth = 1;
        let k = j + 1;
        while (k < program.length && depth > 0) {
          const c = program[k]!;
          if (c === '#') {
            while (k < program.length && program[k] !== '\n') k += 1;
            continue;
          }
          if (c === "'" || c === '"') {
            k = skipPythonString(program, k);
            continue;
          }
          if (c === '(') depth += 1;
          else if (c === ')') depth -= 1;
          k += 1;
        }
        const argText = program.slice(j + 1, depth === 0 ? k - 1 : k);
        const args = splitTopLevelArgs(argText);
        let hasPlatesMode = false;
        let hasBaseRgba = false;
        for (const arg of args) {
          const eq = arg.indexOf('=');
          if (eq < 0 || arg[eq + 1] === '=') continue;
          const key = arg.slice(0, eq).trim();
          const val = arg.slice(eq + 1).trim();
          if (key === 'mode') {
            hasPlatesMode = /^(['"])plates\1$/.test(val);
          } else if (key === 'base_rgba') {
            hasBaseRgba = val.length > 0 && val !== 'None';
          }
        }
        if (!hasPlatesMode) {
          return Object.freeze({ line: callLine, reason: 'non-plates-mode' });
        }
        if (!hasBaseRgba) {
          return Object.freeze({ line: callLine, reason: 'missing-base-rgba' });
        }
      }
    }
    i += 1;
  }
  return null;
}
