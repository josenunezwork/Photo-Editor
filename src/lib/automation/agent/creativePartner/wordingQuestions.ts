import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/** What a request's words say on their own, whatever the draft holds. */

export function namesCreativeAssignmentSelectedAreaV1(text: string): boolean {
  return /\b(?:this (?:selected )?|selected )(?:area|region|selection)\b/iu.test(text);
}

export function namesCreativeAssignmentWholePhotoV1(text: string): boolean {
  return /\b(?:whole|entire)\s+(?:photo|image)\b|\b(?:globally|overall)\b/iu.test(text);
}

const EXPLORATION_RE = /^(?:(?:try|show(?: me)?|give me|do) )?(?:something (?:else|different|new)|(?:another|a different|different) (?:take|direction|look|vibe|option|idea|style|version)|surprise me)$/u;
export function isCreativeAssignmentExplorationRequestV1(wording: string): boolean {
  const cleaned = stripConversationalEdgesV1(wording.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' '));
  return EXPLORATION_RE.test(cleaned);
}

const INSPECTION_RE = /^(?:what (?:did (?:you|that) (?:change|do|adjust|edit)|(?:have you|was) (?:changed|done|adjusted|applied)|changed|(?:is|'s) (?:changed|different|applied|on (?:the |this )?(?:photo|draft|image))|edits (?:are (?:on|applied)|did you make))|(?:tell|show) me what (?:you )?(?:changed|did)|summary of changes)(?: so far| here| to (?:it|this|the photo))?$/u;

export function isCreativeAssignmentInspectionQuestionV1(wording: string): boolean {
  const cleaned = stripConversationalEdgesV1(wording.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' '));
  return INSPECTION_RE.test(cleaned);
}
