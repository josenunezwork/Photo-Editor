import { Buffer } from 'node:buffer';

/** Shared retry constants and validation-feedback wording for local CLI planner/critic adapters. */

/** Abort a silent CLI turn after this many ms with zero output activity; distinct from the overall turn timeout so slow streaming models are never cut short. */
export const CLI_PLANNER_INACTIVITY_TIMEOUT_MS = 120_000;

/** Formats the exact structural or capability refusal reason for a single in-turn retry prompt. */
export function formatInvalidProposalRetryMessage(role: 'planner' | 'critic', rawDetail: string | null | undefined): string {
  const detail = rawDetail?.trim() || 'The proposal did not match the output schema or request capabilities.';
  return `Your previous response was rejected by schema/contract validation: ${detail}. Return exactly one valid ${role} JSON object matching the output schema and allowed capabilities for this request.`;
}

/** Formats a short in-session format correction when a model turn emits prose or malformed JSON instead of one raw JSON object. */
export function formatInvalidJsonRetryMessage(role: 'planner' | 'critic', compactSchemaReminder?: string): string {
  const lead = `Your previous reply could not be parsed as one raw JSON object. Return ONLY one raw JSON object {"proposal": ...} for this ${role} turn with no prose, no markdown fences, and no tool calls.`;
  return compactSchemaReminder ? `${lead}\n${compactSchemaReminder}` : lead;
}

/** Byte cap on the schema-derived reminder appended to a JSON-format retry. */
export const CLI_PLANNER_SCHEMA_REMINDER_MAX_BYTES = 200;

function schemaKinds(choice: unknown): readonly string[] {
  if (typeof choice !== 'object' || choice === null) return [];
  const properties = (choice as { properties?: unknown }).properties;
  const kind = typeof properties === 'object' && properties !== null ? (properties as { kind?: unknown }).kind : undefined;
  if (typeof kind !== 'object' || kind === null) return [];
  const { const: single, enum: options } = kind as { const?: unknown; enum?: unknown };
  const values = typeof single === 'string' ? [single] : Array.isArray(options) ? options : [];
  return values.filter((value): value is string => typeof value === 'string');
}

/**
 * Names the top-level keys a reply needs (the schema's `required` list) and, while it fits, the `kind` values each
 * required object key admits, read from the request's own JSON Schema text; at most 200 UTF-8 bytes, or undefined when
 * the schema names no required key.
 */
export function formatSchemaTopLevelReminder(schemaText: string): string | undefined {
  let schema: unknown;
  try { schema = JSON.parse(schemaText); } catch { return undefined; }
  if (typeof schema !== 'object' || schema === null) return undefined;
  const { required, properties } = schema as { required?: unknown; properties?: unknown };
  const keys = Array.isArray(required) ? required.filter((key): key is string => typeof key === 'string') : [];
  if (keys.length === 0) return undefined;
  const fits = (text: string) => Buffer.byteLength(text) <= CLI_PLANNER_SCHEMA_REMINDER_MAX_BYTES;
  let reminder = `Required top-level keys: ${keys.map(key => JSON.stringify(key)).join(', ')}.`;
  if (!fits(reminder)) return undefined;
  for (const key of keys) {
    const property = typeof properties === 'object' && properties !== null ? (properties as Record<string, unknown>)[key] : undefined;
    const choices = typeof property === 'object' && property !== null
      ? ((property as { anyOf?: unknown; oneOf?: unknown }).anyOf ?? (property as { oneOf?: unknown }).oneOf ?? [property])
      : [];
    const kinds = [...new Set((Array.isArray(choices) ? choices : []).flatMap(schemaKinds))];
    if (kinds.length === 0) continue;
    let line = ` ${key}.kind: ${JSON.stringify(kinds[0])}`;
    if (!fits(reminder + line + '.')) break;
    for (const kind of kinds.slice(1)) {
      const next = `${line}|${JSON.stringify(kind)}`;
      if (!fits(reminder + next + '.')) break;
      line = next;
    }
    reminder += `${line}.`;
  }
  return reminder;
}
