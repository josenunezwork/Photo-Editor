/**
 * The one file-name template grammar: literal text with `{token}` parts, for example `{sku}-{seq:2}-1600`.
 * Pure: it neither sanitises nor de-collides; the export name planner does that with its existing code.
 * Exported so the export list CSV or a later caption column can reuse the same grammar.
 *
 * Tokens are only values the name planner knows before any file is written: the photo name, its SKU,
 * its place in the export, its place within its SKU, the project name, the Look name (when the export comes from a Look run) and the
 * planned output width and height (from the export's size settings and the photo's stored dimensions).
 * The caller refuses a template whose look or size value is unknown before export starts.
 */

export const NAME_TEMPLATE_TOKENS = Object.freeze(['title', 'sku', 'seq', 'position', 'project', 'look', 'width', 'height'] as const);
export type NameTemplateToken = (typeof NAME_TEMPLATE_TOKENS)[number];

export const MAX_NAME_TEMPLATE_LENGTH = 120;
/**
 * `{seq:N}` pads the sequence to N digits; without N it uses the planner's width (at least 3).
 * `{position:N}` pads the same way; without N it is not padded.
 */
export const MAX_NAME_TEMPLATE_SEQ_DIGITS = 6;

export type NameTemplatePart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'token'; readonly token: NameTemplateToken; readonly digits?: number };

export type NameTemplateError =
  | { readonly kind: 'empty' }
  | { readonly kind: 'too-long' }
  | { readonly kind: 'unclosed-brace' }
  | { readonly kind: 'unknown-token'; readonly token: string };

export type NameTemplateParse =
  | { readonly ok: true; readonly parts: readonly NameTemplatePart[] }
  | { readonly ok: false; readonly error: NameTemplateError };

export interface NameTemplateValues {
  readonly title: string;
  readonly sku: string;
  readonly project: string;
  readonly seq: number;
  /** Width used by a bare `{seq}`. */
  readonly seqDigits: number;
  /**
   * The photo's 1-based place within its SKU, in the order the 'sku' pattern uses. Optional so callers
   * that never offer {position} compile unchanged; renders empty when absent.
   */
  readonly position?: number;
  /** Absent when unknown; the caller refuses such a template before export, so it renders empty only in a stray call. */
  readonly look?: string;
  readonly width?: number;
  readonly height?: number;
}

const TOKEN_BODY = /^([a-z]+)(?::([0-9]+))?$/u;

function tokenPart(body: string): NameTemplatePart | null {
  const match = TOKEN_BODY.exec(body.trim().toLowerCase());
  if (!match) return null;
  const token = NAME_TEMPLATE_TOKENS.find(item => item === match[1]);
  if (!token) return null;
  if (match[2] === undefined) return { kind: 'token', token };
  const digits = Number(match[2]);
  if ((token !== 'seq' && token !== 'position') || digits < 1 || digits > MAX_NAME_TEMPLATE_SEQ_DIGITS) return null;
  return { kind: 'token', token, digits };
}

export function parseNameTemplate(text: string): NameTemplateParse {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: false, error: { kind: 'empty' } };
  if (trimmed.length > MAX_NAME_TEMPLATE_LENGTH) return { ok: false, error: { kind: 'too-long' } };
  const parts: NameTemplatePart[] = [];
  let literal = '';
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]!;
    if (char === '}') return { ok: false, error: { kind: 'unclosed-brace' } };
    if (char !== '{') {
      literal += char;
      continue;
    }
    const close = trimmed.indexOf('}', index + 1);
    const nextOpen = trimmed.indexOf('{', index + 1);
    if (close < 0 || (nextOpen >= 0 && nextOpen < close)) return { ok: false, error: { kind: 'unclosed-brace' } };
    const body = trimmed.slice(index + 1, close);
    const part = tokenPart(body);
    if (!part) return { ok: false, error: { kind: 'unknown-token', token: `{${body}}` } };
    if (literal) parts.push({ kind: 'text', text: literal });
    literal = '';
    parts.push(part);
    index = close;
  }
  if (literal) parts.push({ kind: 'text', text: literal });
  return { ok: true, parts };
}

export function nameTemplateUsesToken(parts: readonly NameTemplatePart[], token: NameTemplateToken): boolean {
  return parts.some(part => part.kind === 'token' && part.token === token);
}

/** True when every photo would get the same stem, so only de-collision numbers tell them apart. */
export function nameTemplateIsConstant(parts: readonly NameTemplatePart[]): boolean {
  return !parts.some(part => part.kind === 'token' && part.token !== 'project' && part.token !== 'look');
}

export function renderNameTemplate(parts: readonly NameTemplatePart[], values: NameTemplateValues): string {
  return parts.map((part) => {
    if (part.kind === 'text') return part.text;
    switch (part.token) {
      case 'title': return values.title;
      case 'sku': return values.sku;
      case 'project': return values.project;
      case 'seq': return String(values.seq).padStart(part.digits ?? values.seqDigits, '0');
      case 'position':
        return values.position === undefined ? '' : String(values.position).padStart(part.digits ?? 0, '0');
      case 'look': return values.look ?? '';
      case 'width': return values.width === undefined ? '' : String(values.width);
      case 'height': return values.height === undefined ? '' : String(values.height);
    }
  }).join('');
}

/**
 * The subfolder template: the same grammar, one level deep, with only values every photo of an export shares a
 * meaning for. `{seq}`, `{position}`, `{width}` and `{height}` would scatter photos one per folder, so they are refused.
 */
export const FOLDER_TEMPLATE_TOKENS = Object.freeze(['sku', 'project', 'look', 'title'] as const satisfies readonly NameTemplateToken[]);

export type FolderTemplateError =
  | NameTemplateError
  | { readonly kind: 'folder-token'; readonly token: string }
  | { readonly kind: 'nested' };

export type FolderTemplateParse =
  | { readonly ok: true; readonly parts: readonly NameTemplatePart[] }
  | { readonly ok: false; readonly error: FolderTemplateError };

export function parseFolderTemplate(text: string): FolderTemplateParse {
  const parsed = parseNameTemplate(text);
  if (!parsed.ok) return parsed;
  for (const part of parsed.parts) {
    if (part.kind === 'text' && /[/\\]/u.test(part.text)) return { ok: false, error: { kind: 'nested' } };
    if (part.kind === 'token' && !(FOLDER_TEMPLATE_TOKENS as readonly NameTemplateToken[]).includes(part.token)) {
      return { ok: false, error: { kind: 'folder-token', token: `{${part.token}}` } };
    }
  }
  return parsed;
}
