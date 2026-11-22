export const GENERAL_IMAGE_GLASS_RELIGHT_FEATURE = 'general-image-glass-relight-v1';
export const GENERAL_IMAGE_GLASS_RELIGHT_HEADER = 'X-Gimpshop-Glass-Relight';

const THROUGH_GLASS = /\b(?:through|behind)\s+(?:(?:the|real|clear|locker|cabinet|display case|window)\s+)*glass\b/i;
const GLASS_CUBBY = /\b(?:locker|cabinet|cubby|display case|showcase)\b.{0,45}\b(?:glass|see-through|contents?|items?)\b/i;
const GLASS_SURFACE_REALISM = /\b(?:make|help make) (?:the |this |these )?(?:glass|glazing|window panes?)\b[^.!?;\n]{0,45}\b(?:lockers?|cabinets?|cubby|cubbies|display cases?|showcases?)\b[^.!?;\n]{0,45}\b(?:look|feel) (?:more )?(?:real(?:istic)?|natural|believable|photorealistic)\b/i;
const CONTENTS_REALISM = /\b(?:real(?:istic|ism)?|natural(?:ly)?|pasted|cutouts?|cut[- ]out|relight|ground(?:ed|ing)?|sitting|seated|lighting|shadows?|depth|interior|soften)\b/i;
const REQUEST_GLASS_EFFECT = /\b(?:add|create|paint|increase|give|introduce|show|make)\b.{0,25}\b(?:\w+\s+){0,2}(?:reflections?|sheen|frost|frosted|haze|streaks?)\b/i;
const WITH_GLASS_EFFECT = /\bwith\s+(?:(?:a|some)\s+)?(?:(?:subtle|faint|gentle|soft|light|visible|natural|clear)\s+)?(?:reflections?|sheen)\b/i;
const NEGATED_EFFECT = /\b(?:do not|don['’]t|never|without|avoid|no)\b/i;

export function isGeneralImageGlassContentsIntent(text: string): boolean {
  return GLASS_SURFACE_REALISM.test(text) || CONTENTS_REALISM.test(text) && (THROUGH_GLASS.test(text) || GLASS_CUBBY.test(text));
}

export function generalImageGlassEffectRequested(text: string): boolean {
  // An explicit instruction to retain clear glass should not enable effects
  // merely because it names the defects the person wants avoided.
  return text.split(/[.!?;\n]/).some(sentence => {
    const match = REQUEST_GLASS_EFFECT.exec(sentence) ?? WITH_GLASS_EFFECT.exec(sentence);
    return match !== null && !NEGATED_EFFECT.test(sentence.slice(0, match.index + match[0].length));
  });
}
