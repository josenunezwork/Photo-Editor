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
 * Every declared parameter that is neither optional nor has a default is required and every value is checked exactly:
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
      // Capital letters name the same color, so nothing is bent.
      const color = typeof raw === 'string' ? raw.toLowerCase() : '';
      if (!CANONICAL_HEX_COLOR.test(color)) {
        return { code: 'params-invalid', ok: false };
      }

      parsed[spec.name] = color;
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

/** One value a command takes, as a program must give it. */
function describeParameter(spec: EditorCommandParamSpec): string {
  switch (spec.kind) {
    case 'number': return (spec.integer ? 'whole number ' : 'number ') + spec.min + ' to ' + spec.max + (spec.unit ? ' ' + spec.unit : '');
    case 'enum': return 'one of ' + spec.options.join(', ');
    case 'color': return 'color such as #1f3a5f';
    case 'text': return 'text of ' + spec.minLength + ' to ' + spec.maxLength + ' characters' + (spec.multiline ? '' : ', on one line');
    case 'boolean': return 'true or false';
  }
}

export function describeParameters(specs: readonly EditorCommandParamSpec[]): string {
  return specs.map((spec) => spec.name + ' (' + describeParameter(spec) + (spec.about ? '; ' + spec.about : '') + (spec.default !== undefined ? '; ' + spec.default + ' when left out' : spec.optional ? '; may be left out' : '') + ')').join(', ');
}

/** Which values the parser refused, all of them at once, so that a program mends its call in one go. */
export function describeRefusedParameters(specs: readonly EditorCommandParamSpec[], source: unknown): string {
  const candidate = ownDataRecord(source);
  if (!candidate) return 'The parameters must be one object with a field for each value.';
  const said = (value: unknown): string => { const text = String(JSON.stringify(value)); return text.length > 40 ? text.slice(0, 40) + '…' : text; };
  const unknown = Object.keys(candidate).filter((key) => !specs.some(({ name }) => name === key));
  const missing = specs.filter(({ default: otherwise, name, optional }) => !optional && otherwise === undefined && !OWN_PROPERTY.call(candidate, name));
  const wrong = specs.filter((spec) => OWN_PROPERTY.call(candidate, spec.name) && !parseEditorCommandParameters([spec], { [spec.name]: candidate[spec.name] }).ok);
  return [
    ...(unknown.length > 0 ? ['There is no value called ' + unknown.map(said).join(', ') + '.'] : []),
    ...(missing.length > 0 ? ['Missing: ' + missing.map(({ name }) => name).join(', ') + '.'] : []),
    ...wrong.map((spec) => said(candidate[spec.name]) + ' does not fit ' + spec.name + '.'),
  ].join(' ');
}
