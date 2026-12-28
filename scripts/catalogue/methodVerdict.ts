import { smallPhotosAnswerFits } from '@/lib/automation/generalImage/methodRunAnswers';
import { heldForSize } from '@/lib/automation/generalImage/methodSmallPhoto';
import type { Size } from '@/lib/marketplace/types';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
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

const range = (values: readonly number[], text: (value: number) => string) => {
  const low = text(Math.min(...values)), high = text(Math.max(...values));
  return low === high ? low : `${low} to ${high}`;
};

/**
 * One line for the whole run about the photos whose product is too small for the Look: which answer is missing, or what the
 * answer did. Null when the run has no such photo. `command` is what else the person typed: the line names a change to that
 * command, so it may only name one that the command accepts.
 */
export function smallPhotosNote(
  rows: readonly MethodRunRow[], { answers, allowSmaller, baseline }: Pick<MethodRunOptions, 'answers' | 'allowSmaller' | 'baseline'>,
  command: { readonly makesAgain?: boolean; readonly savesMarks?: boolean } = {},
): string | null {
  const held = rows.filter(row => heldForSize({ status: row.status, receipt: row })).length;
  const made = rows.flatMap(row => row.smallPhoto ?? []);
  const [photos, them] = held === 1 ? ['1 photo is', 'it'] : [`${held} photos are`, 'them'];
  const given = answers?.smallPhotos;
  const next = smallPhotosAnswerFits('finish', baseline) ? 'finish' : 'keep-size';
  const replaced = given ? `--small-photos ${given}` : allowSmaller ? '--allow-smaller' : null;
  const change = `${replaced ? `Replace ${replaced} with` : 'Add'} --small-photos ${next}${command.makesAgain ? '' : ' --resume'} to finish ${them} at the size the Look asks for, `
    + `with the product ${next === 'finish' ? 'smaller in the frame' : 'at the size it has in the photo'}.`
    + (command.savesMarks ? ' Leave out --save-brand-marks: its file is there now and is never replaced.' : '');
  if (!given || given === 'ask') {
    return held ? `${photos} held only because the product is too small for the Look. ${change} ${next === 'finish' ? 'The other answers are larger and keep-size.' : 'The other answer is larger.'}` : null;
  }
  const lines = [
    ...(made.length ? [`${made.length} small photo${made.length === 1 ? '' : 's'} finished: the product is at ${range(made.map(item => item.scale), scale => scale.toFixed(2))} times its size and fills `
      + `${range(made.map(item => 1 - 2 * item.margin), fill => `${Math.round(fill * 100)}%`)} of the frame.`] : []),
    ...(held ? [`${photos} still held as too small.${given === next ? '' : ` ${change}`}`] : []),
  ];
  return lines.join(' ') || null;
}

/** One line about photos that passed without the shadow the Look asks to keep. Null when every shadow is there. */
export function shadowsLeftOutNote(rows: readonly MethodRunRow[]): string | null {
  const count = rows.filter(row => row.status === 'written' && (row.execution as { shadowLeftOut?: true } | undefined)?.shadowLeftOut).length;
  return count ? `${count === 1 ? '1 photo was' : `${count} photos were`} finished without a shadow: the one in the photo could not be kept cleanly. A look made with --shadow add gives every product a light, soft one.` : null;
}

/** A Look that takes logos away holds every photo when the set shares none. One line says so, as no single photo can. */
export function noSharedLogoNote(rows: readonly MethodRunRow[], brandMarks: unknown): string | null {
  const learned = brandMarks as { readonly mode?: string; readonly templates?: number } | 'off';
  const held = rows.filter(row => row.status === 'needs-check' && row.failures.includes('logo-uncertain')).length;
  if (!held || learned === 'off' || learned?.templates !== 0) return null;
  return `The look takes a shared logo away, but no logo was found that these photos share, so ${held === 1 ? '1 photo is' : `${held} photos are`} held. If they carry no old logo, use a look made without --remove-logo and --replace-logo, `
    + 'and a new output folder. If they do, learn it from a larger folder with --save-brand-marks and give it here with --brand-marks.';
}
