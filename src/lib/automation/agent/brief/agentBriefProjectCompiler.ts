import type {
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
} from '@/lib/library/types';

import { inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';

/** Half of the visible 2,000-character goal composer stays free for the operator. */
export const MAX_PROJECT_BRIEF_GOAL_BLOCK_CHARS = 1_000;

const FORBIDDEN_AUTHORITY_TEXT = /\b(?:reference|ref)[ _-]?(?:id|[a-f0-9]{6,})\b|\b(?:token|consent|approval|authority|credential|provider|api[ _-]?key|secret)\b/iu;
const LOCATOR_FILE_OR_OPAQUE_ID = /(?:\b[a-z][a-z0-9+.-]{1,31}:(?=\S)|(?:^|[\s"'([{])(?:~[\\/]|[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/[^\s]+|\\\\[^\\\s]+\\[^\s]+|[A-Za-z0-9][A-Za-z0-9._-]*(?:[\\/][A-Za-z0-9._-]+)+)|\b[A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z][A-Za-z0-9_-]{1,15}\b|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|\b[0-7][0-9A-HJKMNP-TV-Z]{25}\b|\b(?:[A-Za-z][A-Za-z0-9_-]{0,32}[_-][A-Za-z0-9_-]{16,}|[a-f0-9]{32,64}|[A-Za-z0-9_-]{48,})\b)/iu;

export type LibraryProjectBriefGoalFailureV1 =
  | 'empty'
  | 'project-name'
  | 'objective'
  | 'keep'
  | 'constraints'
  | 'success-checks'
  | 'settled'
  | 'block-too-long';

export type LibraryProjectBriefGoalInspectionV1 =
  | Readonly<{ readonly ok: true; readonly text: string }>
  | Readonly<{ readonly ok: false; readonly code: LibraryProjectBriefGoalFailureV1 }>;

/** Normalize presentation whitespace; reject unsafe text instead of redacting it. */
function safeText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/gu, ' ').trim().replace(/\.\.\./gu, '…');
  if (normalized.length === 0) return '';
  return normalized.length <= 512
    && inspectPortableStringSafety(normalized, 512).safe
    && !FORBIDDEN_AUTHORITY_TEXT.test(normalized)
    && !LOCATOR_FILE_OR_OPAQUE_ID.test(normalized)
    ? normalized
    : null;
}

function safeList(values: unknown): string | null {
  if (!Array.isArray(values)) return null;
  const normalized: string[] = [];
  for (const value of values) {
    const item = safeText(value);
    if (item === null) return null;
    if (item.length > 0) normalized.push(item);
  }
  return normalized.join('; ');
}

function failure(code: LibraryProjectBriefGoalFailureV1): LibraryProjectBriefGoalInspectionV1 {
  return Object.freeze({ ok: false, code });
}

/**
 * Compile the visible, human-authored standing brief into ordinary goal text.
 * The result is all-or-nothing: no unsafe or over-cap prefix is ever returned.
 */
export function inspectLibraryProjectBriefGoalBlockV1(
  projectName: string,
  brief: LibraryProjectBriefV1,
  decisions: readonly LibraryProjectDecisionV1[] = [],
): LibraryProjectBriefGoalInspectionV1 {
  const name = safeText(projectName);
  if (!name) return failure('project-name');

  const objective = safeText(brief?.objective);
  const keep = safeList(brief?.keep);
  const constraints = safeList(brief?.avoid);
  const success = safeList(brief?.successChecks);
  if (objective === null) return failure('objective');
  if (keep === null) return failure('keep');
  if (constraints === null) return failure('constraints');
  if (success === null) return failure('success-checks');

  const settledValues = Array.isArray(decisions)
    ? decisions
      .filter((decision) => decision?.verdict === 'kept')
      .slice(-3)
      .map((decision) => decision.note)
    : [];
  const settled = safeList(settledValues);
  if (settled === null) return failure('settled');
  if (!objective && !keep && !constraints && !success && !settled) {
    return failure('empty');
  }

  const lines: string[] = [];
  const appendLine = (label: string, value: string): boolean => {
    if (!value) return true;
    const line = `${label}: ${value}`;
    const nextLength = lines.join('\n').length + (lines.length > 0 ? 1 : 0) + line.length;
    if (nextLength > MAX_PROJECT_BRIEF_GOAL_BLOCK_CHARS) return false;
    lines.push(line);
    return true;
  };

  for (const [label, value] of [
    ['Project brief', name],
    ['Objective', objective],
    ['Keep', keep],
    ['Constraints', constraints],
    ['Success checks', success],
    ['Settled', settled],
  ] as const) {
    if (!appendLine(label, value)) return failure('block-too-long');
  }

  return Object.freeze({ ok: true, text: lines.join('\n') });
}

export function compileLibraryProjectBriefGoalBlockV1(
  projectName: string,
  brief: LibraryProjectBriefV1,
  decisions: readonly LibraryProjectDecisionV1[] = [],
): string | null {
  const result = inspectLibraryProjectBriefGoalBlockV1(projectName, brief, decisions);
  return result.ok ? result.text : null;
}
