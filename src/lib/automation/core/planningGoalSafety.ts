/** Browser-safe, closed-result screening for text before planning dispatch. */
export const PLANNING_GOAL_MAX_LENGTH = 12_000;

export const PLANNING_GOAL_SAFETY_REASONS = [
  'credential-or-token',
  'opaque-payload',
  'unsafe-formatting',
] as const;

export type PlanningGoalSafetyReason = typeof PLANNING_GOAL_SAFETY_REASONS[number];

const SAFETY_COPY: Readonly<Record<PlanningGoalSafetyReason, string>> = {
  'credential-or-token': 'Planning goals cannot include credentials or access tokens.',
  'opaque-payload': 'Planning goals cannot include encoded or binary payloads.',
  'unsafe-formatting': 'Planning goals cannot include invisible or bidirectional formatting characters.',
};

export type PlanningGoalSafetyResult =
  | { safe: true }
  | { safe: false; reason: PlanningGoalSafetyReason; message: string };

export type PlainDataSnapshot = { ok: true; value: unknown } | { ok: false };
export const PORTABLE_STRING_SAFETY_MAX_CHARS = 32_768;

const PROVIDER_KEY = /(?:\bsk-[A-Za-z0-9_-]{12,}\b|\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b|\bAIza[0-9A-Za-z_-]{20,}\b|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9_]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bxox[baprs]-[A-Za-z0-9-]{20,}\b|\bxapp-[A-Za-z0-9-]{20,}\b)/i;
const BEARER_TOKEN = /\bBearer[\t\n\r \u00A0\u2028\u2029]+[A-Za-z0-9._~+/-]{16,}\b/i;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const PEM_PRIVATE_KEY = /-----BEGIN(?: [A-Z]+)? PRIVATE KEY-----/;
const EXPLICIT_SECRET_ASSIGNMENT = /\b(?:api[ _.-]?key|password|aws[ _.-]?secret[ _.-]?access[ _.-]?key|client[ _.-]?secret|access[ _.-]?token|secret)\b[\t\n\r \u00A0]*[:=][\t\n\r \u00A0]*(?:["'][^"']{16,}["']|[A-Za-z0-9._~+/-]{16,})/i;
const DATA_URL_PAYLOAD = /\bdata:(?:[a-z][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9!#$&^_.+-]{1,127})?(?:;[a-z][a-z0-9!#$&^_.+-]{0,31}(?:=[a-z0-9!#$&^_.%+-]{1,127})?)*(?:;base64)?,[^\t\n\r ]{1,4096}/i;
const BLOB_URL_PAYLOAD = /\bblob:(?:https?:\/\/|file:\/\/|null\/)/i;
const IMAGE_MAGIC_BASE64 = /(?:^|[^A-Za-z0-9+/_-])(?:iVBORw0KGgo|\/9j\/|R0lGOD(?:lh|dh)|UklGR)[A-Za-z0-9+/_=-]{16,}/;
const BASE64_CHUNK = /[A-Za-z0-9+/_=-](?:[A-Za-z0-9+/_=-]|[\t\n\r ]){31,}/g;
const FORMAT_OR_CONTROL = /[\p{Cf}\p{Cc}]/u;
const MAX_SNAPSHOT_DEPTH = 32;
const MAX_SNAPSHOT_NODES = 2_048;
const MAX_SNAPSHOT_PROPERTIES = 8_192;
const MAX_SNAPSHOT_STRING_CHARS = 2_000_000;

function blocked(reason: PlanningGoalSafetyReason): PlanningGoalSafetyResult {
  return { safe: false, reason, message: SAFETY_COPY[reason] };
}

function hasUnsafeFormatting(value: string): boolean {
  for (const character of value) {
    // Tabs and CR/LF are intentional creative-goal whitespace. ZWNJ/ZWJ are
    // legitimate shaping characters in several writing systems; every other
    // Unicode Cf (including bidi isolates/overrides) and every other control
    // character is rejected through Unicode properties rather than a fragile
    // hand-maintained range list.
    if (character === '\t' || character === '\n' || character === '\r' || character === '\u200C' || character === '\u200D') continue;
    if (FORMAT_OR_CONTROL.test(character)) return true;
  }
  return false;
}

function isUrlOrPathToken(value: string, index: number): boolean {
  const tokenStart = Math.max(value.lastIndexOf(' ', index), value.lastIndexOf('\t', index), value.lastIndexOf('\n', index), value.lastIndexOf('\r', index)) + 1;
  const following = value.slice(index).search(/[\t\n\r ]/);
  const token = value.slice(tokenStart, following < 0 ? value.length : index + following);
  return /^(?:https?:\/\/|\/|\.\.?(?:\/|\\)|[A-Za-z]:[\\/]|~[\\/])/.test(token)
    || /^[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~%+@=-]+)+$/.test(token);
}

function hasOpaquePayload(value: string): boolean {
  // First compact only ASCII layout whitespace: a PNG/JPEG/GIF/WebP signature
  // remains recognizable whether its base64 was wrapped every 1 or 16 chars.
  const compactWhitespace = value.replace(/[\t\n\r ]/g, '');
  if (/(?:iVBORw0KGgo|\/9j\/|R0lGOD(?:lh|dh)|UklGR)/.test(compactWhitespace)) return true;
  const exactBase64 = /\bbase64[\t\n\r ]*[:=][\t\n\r ]*([A-Za-z0-9+/_=-](?:[A-Za-z0-9+/_=-]|[\t\n\r ]){3,})/ig;
  for (const match of value.matchAll(exactBase64)) {
    const compact = match[1].replace(/[\t\n\r ]/g, '');
    if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact) && compact.length >= 4 && compact.length % 4 === 0) return true;
  }
  const labelled = /\b(?:base64|encoded|payload)[\t\n\r ]*[:=][\t\n\r ]*([A-Za-z0-9+/_=-](?:[A-Za-z0-9+/_=-]|[\t\n\r ]){15,})/ig;
  for (const match of value.matchAll(labelled)) {
    const compact = match[1].replace(/[\t\n\r ]/g, '');
    if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact) && compact.length % 4 !== 1) return true;
  }
  // Keep only very long uninterrupted base64 out of portable metadata, while
  // explicitly preserving ordinary bounded status strings, paths, and ids.
  for (const match of value.matchAll(/[A-Za-z0-9+/]{384,}={0,2}/g)) {
    if (match.index !== undefined && !isUrlOrPathToken(value, match.index)) return true;
  }
  for (const match of value.matchAll(BASE64_CHUNK)) {
    if (match.index === undefined || isUrlOrPathToken(value, match.index)) continue;
    const groups = match[0].trim().split(/[\t\n\r ]+/);
    const compact = groups.join('');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 === 1) continue;
    const magic = /^(?:iVBORw0KGgo|\/9j\/|R0lGOD(?:lh|dh)|UklGR)/.test(compact);
    // Wrapped base64 uses 4- or 64-character groups. This prevents ordinary
    // prose with many spaces from becoming a synthetic opaque string.
    const validWrapping = groups.length === 1 || groups.slice(0, -1).every((group) => group.length % 4 === 0);
    if (!validWrapping) continue;
    if (magic && compact.length >= 24) return true;
    if (groups.length === 1 && compact.length >= 384) return true;
    if (compact.length < 384) continue;
    // Multiple long four-aligned chunks are transport encoding evidence even
    // when low entropy or ASCII-space folding masks a binary-looking payload.
    if (groups.length > 1 && /[ \t\n\r]/.test(match[0]) && groups.slice(0, -1).every((group) => group.length % 4 === 0)) return true;
    const explicitPayloadLabel = /(?:base64|encoded|payload)[\t\n\r ]*[:=]?[\t\n\r ]*$/i.test(value.slice(Math.max(0, match.index - 80), match.index));
    // Do not treat digits alone as evidence: prose can mention years such as
    // 2024. Unlabelled wrapped alphanumeric text intentionally passes unless
    // it has image magic, padding, or base64/base64url symbols.
    const wrappedEvidence = /[=+/_-]/.test(compact) || explicitPayloadLabel;
    if (groups.length > 1 && !wrappedEvidence) continue;
    const counts = new Map<string, number>();
    for (const character of compact.replace(/=/g, '')) counts.set(character, (counts.get(character) ?? 0) + 1);
    const length = compact.replace(/=/g, '').length;
    const entropy = Array.from(counts.values()).reduce((total, count) => { const probability = count / length; return total - probability * Math.log2(probability); }, 0);
    if (entropy >= 3.2 && counts.size >= 12) return true;
  }
  return false;
}

/**
 * Copies only plain or null-prototype data graphs. Accessors, custom
 * prototypes, symbols, functions, and cyclic values fail closed, preventing
 * getters or later mutations from crossing a browser/loopback parser boundary.
 */
export function snapshotPlainData(value: unknown): PlainDataSnapshot {
  type Frame = { depth: number; source: object; target: Record<string, unknown> | unknown[] };
  let nodes = 0; let properties = 0; let stringChars = 0;
  const seen = new WeakSet<object>();
  const primitive = (entry: unknown): boolean => entry === null || ['boolean', 'number', 'string', 'undefined'].includes(typeof entry);
  try {
    if (primitive(value)) return { ok: true, value };
    if (typeof value !== 'object' || value === null) return { ok: false };
    const makeContainer = (source: object): Record<string, unknown> | unknown[] | null => {
      if (++nodes > MAX_SNAPSHOT_NODES || seen.has(source) || Object.getOwnPropertySymbols(source).length > 0) return null;
      seen.add(source);
      if (Array.isArray(source)) return Object.getPrototypeOf(source) === Array.prototype ? [] : null;
      const prototype = Object.getPrototypeOf(source);
      return prototype === Object.prototype || prototype === null ? Object.create(null) as Record<string, unknown> : null;
    };
    const root = makeContainer(value); if (!root) return { ok: false };
    const stack: Frame[] = [{ depth: 0, source: value, target: root }];
    while (stack.length > 0) {
      const frame = stack.pop()!;
      if (frame.depth > MAX_SNAPSHOT_DEPTH) return { ok: false };
      const descriptors = Object.getOwnPropertyDescriptors(frame.source);
      const keys = Object.keys(descriptors).filter((key) => key !== 'length');
      if (properties += keys.length, properties > MAX_SNAPSHOT_PROPERTIES) return { ok: false };
      if (Array.isArray(frame.source)) {
        const length = descriptors.length;
        if (!length || !('value' in length) || !Number.isSafeInteger(length.value) || keys.length !== length.value || keys.some((key, index) => key !== index.toString())) return { ok: false };
      }
      for (const key of keys) {
        const descriptor = descriptors[key]!;
        if (!descriptor.enumerable || !('value' in descriptor)) return { ok: false };
        const nested = descriptor.value;
        if (primitive(nested)) {
          if (typeof nested === 'string' && (stringChars += nested.length) > MAX_SNAPSHOT_STRING_CHARS) return { ok: false };
          frame.target[key as keyof typeof frame.target] = nested as never;
          continue;
        }
        if (typeof nested !== 'object') return { ok: false };
        const copy = makeContainer(nested); if (!copy) return { ok: false };
        frame.target[key as keyof typeof frame.target] = copy as never;
        stack.push({ depth: frame.depth + 1, source: nested, target: copy });
      }
    }
    return { ok: true, value: root };
  } catch { return { ok: false }; }
}

/** Tests every credential and token pattern without applying length or opaque-payload limits. */
export function hasPortableCredentialOrToken(value: string): boolean {
  return PROVIDER_KEY.test(value)
    || BEARER_TOKEN.test(value)
    || JWT.test(value)
    || PEM_PRIVATE_KEY.test(value)
    || EXPLICIT_SECRET_ASSIGNMENT.test(value);
}

/**
 * Bounded, provider-neutral string policy for detached portable metadata.
 * It returns fixed reasons only and never returns or echoes submitted text.
 */
export function inspectPortableStringSafety(value: unknown, maximum = PORTABLE_STRING_SAFETY_MAX_CHARS): PlanningGoalSafetyResult {
  if (typeof value !== 'string') return { safe: true };
  if (!Number.isSafeInteger(maximum) || maximum < 1 || value.length > maximum) return blocked('opaque-payload');
  if (hasUnsafeFormatting(value)) return blocked('unsafe-formatting');
  if (hasPortableCredentialOrToken(value)) return blocked('credential-or-token');
  if (DATA_URL_PAYLOAD.test(value) || BLOB_URL_PAYLOAD.test(value) || IMAGE_MAGIC_BASE64.test(value) || hasOpaquePayload(value)) return blocked('opaque-payload');
  return { safe: true };
}

/** Backward-compatible planning-goal entry point using the shared portable string policy. */
export function inspectPlanningGoalSafety(value: unknown): PlanningGoalSafetyResult {
  return inspectPortableStringSafety(value);
}
