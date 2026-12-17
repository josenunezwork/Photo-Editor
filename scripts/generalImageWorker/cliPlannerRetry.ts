import { Buffer } from 'node:buffer';
import { formatGeneralImageProposalDiagnostic, proposalDiagnosticFromDetail } from '@/lib/automation/generalImage/proposalDiagnostic';

/** Shared retry constants and validation-feedback wording for local CLI planner/critic adapters. */

/** Abort a silent CLI turn after this many ms with zero output activity; distinct from the overall turn timeout so slow streaming models are never cut short. */
export const CLI_PLANNER_INACTIVITY_TIMEOUT_MS = 120_000;

/** What each closed contract path admits, longest prefix first; the text is fixed here, never read from the reply. */
const PATH_HINTS: readonly (readonly [string, string])[] = [
  ['proposal.intent.layerId', 'Each intent layerId must be the id of one of your pre or post layers, or "reframe" for the reframe.'],
  ['proposal.intent', 'Give at least one intent, each naming one of your layer ids or "reframe".'],
  ['proposal.reframe.kind', 'Use the reframe kind the request\'s reframe description names.'],
  ['proposal.reframe', 'Keep the reframe to the kinds, sizes and combinations the reframe description and schema allow.'],
  ['proposal.node.type', 'Use only the adjust op types the schema lists for this request.'],
  ['proposal.source', 'Use only the sources and ops the schema offers on this turn.'],
  ['proposal.queries', 'Use only the query kinds the schema offers on this turn.'],
  ['proposal.kind', 'Use a proposal kind the schema offers on this turn.'],
];

/** The root refusal for a pick or part the request does not offer (proposalDiagnostic maps only that to proposal: invalid-value). */
export const UNKNOWN_REFERENCE_HINT = 'Every pick or part you reference must be one of the numbered scene picks the request lists or one of your own query ids; do not invent ids.';

/**
 * Formats the exact structural or capability refusal reason for a single in-turn retry prompt. When the reason projects
 * to a contract path (the closed diagnostic, field names only), the message also names that path, what it admits, and
 * asks for the same plan with only that field corrected, so the one retry is spent on the failing field.
 */
export function formatInvalidProposalRetryMessage(role: 'planner' | 'critic', rawDetail: string | null | undefined): string {
  const detail = rawDetail?.trim() || 'The proposal did not match the output schema or request capabilities.';
  const base = `Your previous response was rejected by schema/contract validation: ${detail}. Return exactly one valid ${role} JSON object matching the output schema and allowed capabilities for this request.`;
  const diagnostic = rawDetail?.trim() ? proposalDiagnosticFromDetail(rawDetail.trim()) : null;
  if (diagnostic?.path === 'proposal' && diagnostic.reason === 'invalid-value') {
    // Only an unknown pick or part projects to the bare root with invalid-value; the hint is fixed text, never the reply's id.
    return `${base} ${UNKNOWN_REFERENCE_HINT} Return the same ${role === 'planner' ? 'plan' : 'answer'} with only that reference corrected; keep everything else as it was.`;
  }
  if (!diagnostic || diagnostic.path === 'proposal') return base;
  const hint = PATH_HINTS.find(([prefix]) => diagnostic.path === prefix || diagnostic.path.startsWith(`${prefix}.`) || diagnostic.path.startsWith(`${prefix}[`))?.[1];
  return `${base} The failing field is ${formatGeneralImageProposalDiagnostic(diagnostic)}.${hint ? ` ${hint}` : ''} Return the same ${role === 'planner' ? 'plan' : 'answer'} with only that field corrected; keep everything else as it was.`;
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
