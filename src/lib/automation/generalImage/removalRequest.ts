const REMOVAL_VERB = '(?:remov(?:e|es|ed|ing|al)|eras(?:e|es|ed|ing)|delet(?:e|es|ed|ing)|eliminat(?:e|es|ed|ing))';
const REMOVAL_PHRASE = '(?:get(?:s|ting)?\\s+rid\\s+of|tak(?:e|es|ing)\\s+(?:[^.!?,;]+?\\s+)?(?:out|off))';
const CONTEXTUAL_VERB = '(?:clear(?:s|ed|ing)?|clean(?:s|ed|ing)?|strip(?:s|ped|ping)?)';
const REPAIR_VERB = '(?:fix(?:es|ed|ing)?|repair(?:s|ed|ing)?|heal(?:s|ed|ing)?|retouch(?:es|ed|ing)?|restor(?:e|es|ed|ing)|buff(?:s|ed|ing)?\\s+out|patch(?:es|ed|ing)?|smooth(?:s|ed|ing)?\\s+out|fill(?:s|ed|ing)?\\s+in|touch(?:es|ed|ing)?\\s+up|clean(?:s|ed|ing)?\\s+up|polish(?:es|ed|ing)?\\s+out|spot[- ]?(?:clean|heal|fix)(?:s|ed|ing)?)';
/** Localized physical damage. Global words such as lighting or colour are not defects. */
const DEFECT_NOUN = '(?:scratch(?:es)?|scuffs?|dents?|dings?|chips?|cracks?|gouges?|dust|specks?|stains?|creases?|scrapes?|smudges?|blemish(?:es)?|spots?|marks?|pitting|rust|wrinkles?|scars?|holes?|tears?|nicks?)';
const NEGATED = new RegExp(`\\b(?:do not|don't|never|avoid|without|leave|keep)\\s+(?:${REMOVAL_VERB}|${REPAIR_VERB}|${REMOVAL_PHRASE}|${CONTEXTUAL_VERB})\\b`, 'gi');
const AFFIRMATIVE = new RegExp(`\\b(?:${REMOVAL_VERB}|${REMOVAL_PHRASE})\\b`, 'i');
const REPAIR_DEFECT = new RegExp(`\\b${REPAIR_VERB}\\b[^.!?;]{0,60}?\\b${DEFECT_NOUN}\\b`, 'i');
const REQUEST_START = new RegExp(`(?:^|[.;,]|\\b(?:and|then)\\b)\\s*(?:(?:can|could|would) you\\s+)?(?:please\\s+)?${CONTEXTUAL_VERB}\\b`, 'i');

/** Recognizes removal actions. Words such as “clean” also describe the intended finish. */
export function isRemovalRequest(text: string): boolean {
  const positive = text.replace(NEGATED, '');
  return AFFIRMATIVE.test(positive) || REQUEST_START.test(positive) || REPAIR_DEFECT.test(positive);
}
