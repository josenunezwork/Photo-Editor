import type { EditorCommandParameterParseResult, EditorCommandParamSpec, EditorCommandParamValue } from '@/lib/automation/recipe/editorCommands';

export const OWN_PROPERTY = Object.prototype.hasOwnProperty;
const CANONICAL_HEX_COLOR = /^#[0-9a-f]{6}$/;
/** Control characters, broken halves of letters, and the marks that turn the reading direction: with those a name can show another address than it holds. */
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u;
function ownDataValue(source: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  return descriptor && OWN_PROPERTY.call(descriptor, 'value') ? descriptor.value : undefined;
}

/** Own enumerable data properties only — never a getter, never inherited input. */
function ownDataRecord(source: unknown): Record<string, unknown> | null {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    return null;
  }

  const prototype = Object.getPrototypeOf(source);

  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  if (Object.getOwnPropertySymbols(source).length !== 0) {
    return null;
  }

  for (const key of Object.keys(source)) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);

    if (!descriptor || !descriptor.enumerable || !OWN_PROPERTY.call(descriptor, 'value')) {
      return null;
    }
  }

  return source as Record<string, unknown>;
}

/**
 * Validate a caller-supplied record against a command's declared specs.
 *
 * Every declared parameter is required unless it is optional or has a `default`, which stands in for it. Every value is checked exactly:
 * an out-of-range number is `params-out-of-bounds`, never a clamp. Clamping is
 * the dialog's job — at an automation boundary it is a silent lie about what
 * ran.
 */
export function parseEditorCommandParameters(
  specs: readonly EditorCommandParamSpec[],
  source: unknown,
): EditorCommandParameterParseResult {
  const candidate = ownDataRecord(source);

  if (!candidate) {
    return { code: 'params-not-an-object', ok: false };
  }

  const declared = new Set(specs.map((spec) => spec.name));

  for (const key of Object.keys(candidate)) {
    if (!declared.has(key)) {
      return { code: 'params-unknown-key', ok: false };
    }
  }

  const parsed: Record<string, EditorCommandParamValue> = Object.create(null) as Record<string, EditorCommandParamValue>;

  for (const spec of specs) {
    if (!OWN_PROPERTY.call(candidate, spec.name)) {
      if (spec.default !== undefined) parsed[spec.name] = spec.default;
      if (spec.default !== undefined || spec.optional) continue;
      return { code: 'params-missing', ok: false };
    }

    const raw = ownDataValue(candidate, spec.name);

    if (spec.kind === 'boolean') {
      if (typeof raw !== 'boolean') {
        return { code: 'params-invalid', ok: false };
      }

      parsed[spec.name] = raw;
      continue;
    }

    if (spec.kind === 'color') {
      if (typeof raw !== 'string' || !CANONICAL_HEX_COLOR.test(raw)) {
        return { code: 'params-invalid', ok: false };
      }

      parsed[spec.name] = raw;
      continue;
    }

    if (spec.kind === 'enum') {
      if (typeof raw !== 'string' || !spec.options.includes(raw)) {
        return { code: 'params-invalid', ok: false };
      }

      parsed[spec.name] = raw;
      continue;
    }

    if (spec.kind === 'text') {
      if (typeof raw !== 'string' || HIDDEN_CHARACTERS.test(spec.multiline ? raw.replaceAll('\n', '') : raw)) {
        return { code: 'params-invalid', ok: false };
      }
      if (raw.length > spec.maxLength || raw.trim().length < spec.minLength) {
        return { code: 'params-out-of-bounds', ok: false };
      }

      parsed[spec.name] = raw;
      continue;
    }

    if (typeof raw !== 'number' || !Number.isFinite(raw) || (spec.integer && !Number.isSafeInteger(raw))) {
      return { code: 'params-invalid', ok: false };
    }
    if (raw < spec.min || raw > spec.max) {
      return { code: 'params-out-of-bounds', ok: false };
    }

    parsed[spec.name] = raw;
  }

  return { ok: true, value: Object.freeze(parsed) };
}
