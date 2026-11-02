import { isExactDataRecord } from '@/lib/automation/guards';
import { applyTextSplices, deriveCanonicalTextSplice } from '@/lib/text/textSplice';
import { normalizeTextRuns, paragraphStyleAt, resolveParagraphStyle, resolveRunStyle, textParagraphCount, type TextContent } from '@/model/Layer';
import { AGENT_RECIPE_ACTION_LIMITS_V1 } from './agentRecipeActionLimits';

/** Content-only proposals bind an observed handle; formatting stays native and local. */
export interface AgentTextContentUpdateV1 {
  readonly layer: string;
  readonly content: string;
}

const UNSAFE_TEXT = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;

export function parseAgentTextContentUpdateV1(value: unknown): AgentTextContentUpdateV1 | null {
  try {
    if (!isExactDataRecord(value) || Object.keys(value).length !== 2
      || typeof value.layer !== 'string' || !/^layer-[1-9][0-9]{0,2}$/u.test(value.layer)
      || typeof value.content !== 'string' || !value.content.trim()
      || value.content.length > AGENT_RECIPE_ACTION_LIMITS_V1.maxTextCharacters
      || value.content !== value.content.normalize('NFKC') || UNSAFE_TEXT.test(value.content)) return null;
    return Object.freeze({ layer: value.layer, content: value.content });
  } catch { return null; }
}

function sameFields(left: object, right: object, ignored?: string): boolean {
  return Object.entries(left).every(([key, value]) => key === ignored || Object.is(value, (right as Record<string, unknown>)[key]));
}

function uniformStyle(text: TextContent): ReturnType<typeof resolveRunStyle> | null {
  const runs = normalizeTextRuns(text.content, text.runs) ?? [];
  const boundaries = new Set([0, ...runs.flatMap(run => [run.start, run.end])]);
  let style: ReturnType<typeof resolveRunStyle> | null = null;
  for (const offset of boundaries) {
    if (offset >= text.content.length) continue;
    const current = resolveRunStyle(text, runs.find(run => run.start <= offset && offset < run.end)?.style);
    // Resolved numeric fontWeight owns painting; an inherited bold flag cannot override it.
    if (style && !sameFields(style, current, 'bold')) return null;
    style = current;
  }
  return style ?? resolveRunStyle(text, undefined);
}

function uniformParagraph(text: TextContent): ReturnType<typeof resolveParagraphStyle> | null {
  const first = resolveParagraphStyle(text, paragraphStyleAt(text, 0));
  for (let index = 1; index < textParagraphCount(text.content); index += 1) {
    if (!sameFields(first, resolveParagraphStyle(text, paragraphStyleAt(text, index)))) return null;
  }
  return first;
}

export type AgentTextContentPlanV1 =
  | Readonly<{ ok: true; text: TextContent; unchanged: boolean }>
  | Readonly<{ ok: false; reason: 'ambiguous-formatting' | 'splice-invalid' }>;

/** Whole replacement has no inferred range authority; both effective styles must survive the splice. */
export function planAgentTextContentUpdateV1(current: TextContent, content: string): AgentTextContentPlanV1 {
  if (content === current.content) return { ok: true, text: current, unchanged: true };
  if (current.content.length > AGENT_RECIPE_ACTION_LIMITS_V1.maxTextCharacters
    || content.length > AGENT_RECIPE_ACTION_LIMITS_V1.maxTextCharacters) return { ok: false, reason: 'splice-invalid' };
  const style = uniformStyle(current);
  const paragraph = uniformParagraph(current);
  if (!style || !paragraph) return { ok: false, reason: 'ambiguous-formatting' };
  const applied = applyTextSplices(current, [deriveCanonicalTextSplice(current.content, content)]);
  if (!applied.ok || applied.text.content !== content) return { ok: false, reason: 'splice-invalid' };
  const nextStyle = uniformStyle(applied.text);
  const nextParagraph = uniformParagraph(applied.text);
  if (!nextStyle || !nextParagraph || !sameFields(style, nextStyle, 'bold') || !sameFields(paragraph, nextParagraph)) {
    return { ok: false, reason: 'ambiguous-formatting' };
  }
  return { ok: true, text: applied.text, unchanged: false };
}
