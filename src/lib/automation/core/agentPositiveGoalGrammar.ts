/** Exact goal guards shared by planning and execution; callers own normalization and guard selection. */
export function goalHasInterrogativeModal(normalizedGoal: string): boolean {
  return /(?:^|[.;:!?\u2026\u2013\u2014]\s*)(?:please\s+)?(?:should|would|could|can|may)\s+(?:i|we|you)\b/u.test(normalizedGoal)
    || /(?:^|[.;:!?\u2026\u2013\u2014]\s*)(?:is|are)\s+(?:it|this|that)\s+(?:okay|safe|possible)\s+to\b/u.test(normalizedGoal);
}

export function goalHasMetaInstruction(normalizedGoal: string): boolean {
  return /\b(?:explain|describe|document|tell|teach|demonstrate|example|tutorial|guide|hypothetical|manual|documentation|instructions?|learning|lesson|exercise|quote|pretend|simulate|simulation)\b/u.test(normalizedGoal)
    || /\bwhat\s+would\b/u.test(normalizedGoal)
    || /\bshow\s+(?:me\b|(?:an?\s+)?example\b|(?:the\s+)?(?:user\s+)?how\b)/u.test(normalizedGoal)
    || /\b(?:manual\s+says|user\s+can|instructions?\s+(?:say|to)|quote|pretend|simulate|learning\s+(?:how|to)|describe)\b/u.test(normalizedGoal);
}

export function goalHasDisallowedNegativeConstruction(normalizedGoal: string): boolean {
  return /\b(?:do\s+not|don['’]t|dont|never|avoid|without|no|not|cannot|can['’]t|cant|except|unless|if|or|refuse|refused|refusing|decline|declined|declining|prohibit|prohibited|prohibiting|forbid|forbade|forbidden|forbidding|reject|rejected|rejecting)\b/u.test(normalizedGoal);
}

export function phrasePattern(phrase: string): string {
  return phrase.trim().split(/\s+/u).map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('\\s+');
}

/**
 * A mutation verb is authority only at the start of a direct imperative
 * clause. Callers pass normalized text; the clause boundary excludes embedded
 * prose such as documentation and “the user can add …” while preserving
 * “Inspect …, then add …”.
 */
export function hasDirectCommandClause(normalizedGoal: string, verbs: readonly string[]): boolean {
  if (verbs.length === 0) return false;
  const alternatives = verbs.map((verb) => phrasePattern(verb)).join('|');
  return new RegExp(`(?:^|[.!?;\\n]+\\s*|\\bthen\\s+)(?:please\\s+)?(?:${alternatives})\\b`, 'u').test(normalizedGoal);
}
