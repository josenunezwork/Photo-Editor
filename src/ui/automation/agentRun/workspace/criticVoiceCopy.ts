import type {
  AgentEditCriticCodeV1,
  AgentEditCriticFindingV1,
} from '@/lib/automation/agent/agentEditCritic';
import {
  AGENT_CRITIC_MAX_MAGNITUDE_BP_V1,
  type AgentCriticRuntimeAdapterV1,
} from '@/lib/automation/agent/review/agentCriticProjectionV1';

import {
  CRITIC_VOICE_COPY_V1,
  agentCriticVoiceSentenceV1,
  type CriticVoiceCopyV1,
} from './copy';

/*
 * CR8 § 3.1 — the pure formatter for one critic voice.
 *
 * It joins two things that must never merge: the closed label/stance table in
 * `copy.ts`, which is repository-authored UI copy, and the measured clause,
 * which only the evaluator may author. The clause is fetched from the
 * dynamically loaded evaluator through the caller's adapter and is never
 * retyped, reformatted, rounded, or abbreviated here — a percentage or a ΔE00
 * figure written a second time in UI code is a second source of truth for a
 * number, and CR8 adds none.
 *
 * Fail-closed, and `null` rather than a placeholder: an unknown code, a
 * magnitude that is not a bounded safe integer, a voice-table miss, or an
 * adapter that returns nothing all mean this voice does not render. A row that
 * cannot be described honestly is not shown at all — never shown with a guess.
 */

/** The closed voice for one shipped code, or null when the table has no row. */
export function criticVoiceForCodeV1(code: AgentEditCriticCodeV1): CriticVoiceCopyV1 | null {
  return Object.prototype.hasOwnProperty.call(CRITIC_VOICE_COPY_V1, code)
    ? CRITIC_VOICE_COPY_V1[code]
    : null;
}

function isBoundedMagnitudeBp(value: number): boolean {
  return Number.isSafeInteger(value)
    && value >= 0
    && value <= AGENT_CRITIC_MAX_MAGNITUDE_BP_V1;
}

/**
 * `<Label> — <the evaluator's measured clause> <stance>`, or null.
 *
 * The finding is the lookup key in full: its `code` selects the voice, its
 * `magnitudeBp` is validated here, and its `severity` travels to the evaluator
 * untouched. Severity is a data attribute for the caller's markup — it never
 * changes a word, a colour of label text, or the order of anything.
 */
export function formatCriticVoiceV1(
  finding: AgentEditCriticFindingV1,
  runtime: AgentCriticRuntimeAdapterV1,
): string | null {
  const voice = criticVoiceForCodeV1(finding.code);
  if (voice === null) return null;
  if (!isBoundedMagnitudeBp(finding.magnitudeBp)) return null;
  let clause: string;
  try {
    clause = runtime.describeFinding({
      code: finding.code,
      severity: finding.severity,
      magnitudeBp: finding.magnitudeBp,
    });
  } catch {
    return null;
  }
  if (typeof clause !== 'string' || clause.trim().length === 0) return null;
  return agentCriticVoiceSentenceV1(voice.label, clause, voice.stance);
}

/**
 * The generic "not measured" line for one critic, with no stance word.
 *
 * A missing measurement is not a reading, so it gets no personality: § 3.1
 * rule 1 keeps `unverifiable` out of the voice rows entirely, and this copy
 * belongs to expanded measurement detail. It also stays distinct from the
 * outcome badge's "Not verifiable", which is a different object about a
 * different claim (§ 1.10).
 */
export function formatCriticNotMeasuredV1(
  code: AgentEditCriticCodeV1,
  runtime: AgentCriticRuntimeAdapterV1,
): string | null {
  if (criticVoiceForCodeV1(code) === null) return null;
  let clause: string;
  try {
    clause = runtime.describeNotMeasured(code);
  } catch {
    return null;
  }
  return typeof clause === 'string' && clause.trim().length > 0 ? clause : null;
}
