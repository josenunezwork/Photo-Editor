const REMOVAL_VERB = '(?:remov(?:e|es|ed|ing|al)|eras(?:e|es|ed|ing)|delet(?:e|es|ed|ing)|eliminat(?:e|es|ed|ing))';
const REMOVAL_PHRASE = '(?:get(?:s|ting)?\\s+rid\\s+of|tak(?:e|es|ing)\\s+(?:[^.!?,;]+?\\s+)?(?:out|off))';
const CONTEXTUAL_VERB = '(?:clear(?:s|ed|ing)?|clean(?:s|ed|ing)?|strip(?:s|ped|ping)?)';
const NEGATED = new RegExp(`\\b(?:do not|don't|never|avoid|without|leave|keep)\\s+(?:${REMOVAL_VERB}|${REMOVAL_PHRASE}|${CONTEXTUAL_VERB})\\b`, 'gi');
const AFFIRMATIVE = new RegExp(`\\b(?:${REMOVAL_VERB}|${REMOVAL_PHRASE})\\b`, 'i');
const REQUEST_START = new RegExp(`(?:^|[.;,]|\\b(?:and|then)\\b)\\s*(?:(?:can|could|would) you\\s+)?(?:please\\s+)?${CONTEXTUAL_VERB}\\b`, 'i');

/** Recognizes removal actions. Words such as “clean” also describe the intended finish. */
export function isRemovalRequest(text: string): boolean {
  const positive = text.replace(NEGATED, '');
  return AFFIRMATIVE.test(positive) || REQUEST_START.test(positive);
}
