import { isExactDataRecord } from '@/lib/automation/guards';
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
