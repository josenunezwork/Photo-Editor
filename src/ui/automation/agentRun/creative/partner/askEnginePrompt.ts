import { ASK_COPY } from './askCopy';
import { isCompositeIntegrationRequestV1 } from '@/lib/automation/agent/creativePartner/compositeRequest';
import { imageEngineFallbackKind } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { isRetouchRemoveRequest, readRetouchRemoveTarget } from '@/lib/command/spotHealRequest';

export interface AskEnginePromptInput {
  readonly canConnect: boolean;
  readonly requestText: string;
  readonly hasDraft: boolean;
  readonly hasTools: boolean;
  readonly onDeviceCannot: boolean;
  readonly skippedParts?: readonly string[];
  readonly alreadyPrompted: boolean;
}

export type AskEnginePromptDecision =
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'full';
      readonly words: string;
      readonly message: string;
    }>
  | Readonly<{
      kind: 'one-line';
      readonly words: string;
      readonly linkLabel: string;
      readonly forCompoundRemainder: boolean;
    }>;

const NON_GENERATION_NOUNS = /^(?:contrast|brightness|exposure|warmth|temperature|tint|saturation|vibrance|clarity|sharpness|grain|vignette|highlights|shadows|light|color|colour|tone|mood)\b/i;

/**
 * True when the text asks for something only image generation can do:
 * adding, removing, or replacing an object, or extending the photo.
 */
export function isGenerationOnlyRequest(text: string): boolean {
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (!normalized) return false;
  if (imageEngineFallbackKind(normalized)) return true;
  if (isCompositeIntegrationRequestV1(normalized)) return true;
  if (/\b(?:outpaint|inpaint|uncrop)\b/i.test(normalized)) return true;
  if (/\b(?:extend|expand|widen)\s+(?:the\s+)?(?:photo|image|picture|canvas|frame|background|sky|scene|edges?|sides?|left|right|top|bottom)\b/i.test(normalized)) return true;
  if (/\breplace\b.+\bwith\b/i.test(normalized)) return true;
  if (/\b(?:add|put|place|insert)\s+(?:a|an|the|some|two|three|\d+\s+)?([a-z0-9-]+)/i.test(normalized)) {
    const match = /\b(?:add|put|place|insert)\s+(?:a|an|the|some|two|three|\d+\s+)?(.+)/i.exec(normalized);
    if (match?.[1] && !NON_GENERATION_NOUNS.test(match[1].trim())) return true;
  }
  if (/\b(?:remove|erase|delete)\s+(?:a|an|the|some|this|that|all)?\s*([a-z0-9-]+)/i.test(normalized)) {
    const match = /\b(?:remove|erase|delete)\s+(?:a|an|the|some|this|that|all)?\s*(.+)/i.exec(normalized);
    if (match?.[1] && !NON_GENERATION_NOUNS.test(match[1].trim())) return true;
  }
  return false;
}

/**
 * Decides whether and how to offer connecting the optional image engine for a reply.
 * A partial alternative such as Canvas Size can accompany engine setup; ordinary tool offers stay quiet.
 * Collapses to a one-line link after the first prompt in a conversation or for the
 * remaining generation part of a compound draft.
 */
export function decideAskEnginePrompt(input: AskEnginePromptInput): AskEnginePromptDecision {
  const requestText = input.requestText.trim();
  // The engine keeps the photo's size, so it cannot extend one; Ask's on-device extension is the whole answer.
  if (imageEngineFallbackKind(requestText) === 'extension') return { kind: 'none' };
  if (input.hasTools && readRetouchRemoveTarget(requestText)?.toolsOnly) return { kind: 'none' };
  if (!input.canConnect || !requestText || input.hasTools && (input.hasDraft || imageEngineFallbackKind(requestText) === null && !isRetouchRemoveRequest(requestText))) return { kind: 'none' };

  if (input.hasDraft) {
    const skippedGeneration = input.skippedParts?.find(part => isGenerationOnlyRequest(part) && imageEngineFallbackKind(part) !== 'extension')?.trim();
    if (!skippedGeneration) return { kind: 'none' };
    return {
      kind: 'one-line',
      words: skippedGeneration,
      linkLabel: ASK_COPY.engineOneLineLink(skippedGeneration),
      forCompoundRemainder: true,
    };
  }

  const generationRequest = isGenerationOnlyRequest(requestText);
  if (!input.onDeviceCannot && !generationRequest) return { kind: 'none' };

  if (input.alreadyPrompted && imageEngineFallbackKind(requestText) === null) {
    return {
      kind: 'one-line',
      words: requestText,
      linkLabel: ASK_COPY.engineOneLineLink(requestText),
      forCompoundRemainder: false,
    };
  }

  return {
    kind: 'full',
    words: requestText,
    message: ASK_COPY.enginePromptForRequest(requestText),
  };
}
