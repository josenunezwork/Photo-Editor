import type { Size } from '@/lib/marketplace/types';
import type { MethodRunRow } from './methodRun';
import { METHOD_WORKER_LOST } from './methodWorkerRecovery';
import { METHOD_EXCEPTION_ACTION_TEXT, methodExceptionReport } from './report';

/** Reasons with no next step in the exception report; everything else reads as its check followed by that step. */
const PLAIN_REASONS: Readonly<Record<string, string>> = {
  'internal-method-error': 'The Look stopped with an error on this photo.',
  'execution-time-limit': 'The photo took longer than the Look allows.',
  'local-segmenter-unavailable': 'The local product-outline model was not available.',
  'local-object-model-unavailable': 'The local product-outline model was not available.',
  'source-could-not-be-decoded': 'The file could not be read as a photo.',
  'unsupported-input-format': 'The file is not a supported photo format.',
  'original-changed-during-run': 'The original changed while the photo was being made.',
};

/**
 * The plain answer for one photo. A held photo may still have a draft under `needs-check/`; it is held all the same,
 * because a check the Look requires did not pass.
 */
export function methodRowVerdict(row: MethodRunRow, target?: Size): { verdict: 'pass' | 'look' | 'held'; reason: string | null } {
  const exception = methodExceptionReport('', [row], target).exceptions[0];
  if (row.status === 'written' && !exception) return { verdict: 'pass', reason: null };
  const verdict = row.status === 'written' ? 'look' : 'held';
  const lost = row.failures.find(failure => failure.startsWith(METHOD_WORKER_LOST));
  if (lost) return { verdict, reason: lost.slice(METHOD_WORKER_LOST.length + 2) + '.' };
  const reason = exception?.reason ?? 'needs a check';
  const step = exception?.recommendedNextStep;
  // Some checks explain themselves after their name, such as a damaged file.
  const detail = row.failures.find(failure => failure.startsWith(reason + ': '))?.slice(reason.length + 2);
  return { verdict, reason: PLAIN_REASONS[reason] ?? (step ? `${reason}: ${METHOD_EXCEPTION_ACTION_TEXT[step]}` : detail || reason) };
}
