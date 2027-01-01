import { smallPhotosAnswerFits } from '@/lib/automation/generalImage/methodRunAnswers';
import { isLogoPlace, logoPlaceWords } from '@/lib/automation/generalImage/logoPlaceWords';
import { heldForSize } from '@/lib/automation/generalImage/methodSmallPhoto';
import type { Size } from '@/lib/marketplace/types';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import { METHOD_WORKER_LOST } from './methodWorkerRecovery';
import { METHOD_EXCEPTION_ACTION_TEXT, methodExceptionReport } from './report';

const PLAIN_REASONS: Readonly<Record<string, string>> = {
  'internal-method-error': 'The Look stopped with an error on this photo.',
  'execution-time-limit': 'The photo took longer than the Look allows.',
  'local-segmenter-unavailable': 'The local product-outline model was not available.',
  'local-object-model-unavailable': 'The local product-outline model was not available.',
  'source-could-not-be-decoded': 'The file could not be read as a photo.',
  'unsupported-input-format': 'The file is not a supported photo format.',
  'original-changed-during-run': 'The original changed while the photo was being made.',
};

/** Where the thing lies that holds a photo as a possible logo, in words. Null for every other photo, and in a receipt from before the place was kept. */
export function possibleLogoWords(row: MethodRunRow): string | null {
  const place = (row.execution as { readonly logoPlace?: unknown } | undefined)?.logoPlace;
  return row.status === 'needs-check' && row.failures[0] === 'logo-uncertain' && isLogoPlace(place) ? logoPlaceWords(place) : null;
}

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
  const logo = possibleLogoWords(row);
  if (logo) return { verdict, reason: logo };
  const reason = exception?.reason ?? 'needs a check';
  const step = exception?.recommendedNextStep;
  const detail = row.failures.find(failure => failure.startsWith(reason + ': '))?.slice(reason.length + 2);
  return { verdict, reason: PLAIN_REASONS[reason] ?? (step ? `${reason}: ${METHOD_EXCEPTION_ACTION_TEXT[step]}` : detail || reason) };
}

const range = (values: readonly number[], text: (value: number) => string) => {
  const low = text(Math.min(...values)), high = text(Math.max(...values));
  return low === high ? low : `${low} to ${high}`;
};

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

export function shadowsLeftOutNote(rows: readonly MethodRunRow[]): string | null {
  const count = rows.filter(row => row.status === 'written' && (row.execution as { shadowLeftOut?: true } | undefined)?.shadowLeftOut).length;
  return count ? `${count === 1 ? '1 photo was' : `${count} photos were`} finished without a shadow: the one in the photo could not be kept cleanly. A look made with --shadow add gives every product a light, soft one.` : null;
}

export function noSharedLogoNote(rows: readonly MethodRunRow[], brandMarks: unknown): string | null {
  const learned = brandMarks as { readonly mode?: string; readonly templates?: number } | 'off';
  if (learned === 'off' || learned?.templates === undefined) return null;
  const seen = (row: MethodRunRow) => (row.execution as { logoSeen?: string } | undefined)?.logoSeen;
  const photos = (count: number, one: string, many: string) => count === 1 ? `1 photo ${one}` : `${count} photos ${many}`;
  if (learned.templates > 0) {
    const other = rows.filter(row => row.status === 'written' && seen(row) && seen(row) !== 'none').map(row => row.source);
    return other.length ? `Look at ${other.slice(0, 10).join(', ')}${other.length > 10 ? ` and ${other.length - 10} more` : ''}: something like a logo is there that is not the one these photos share, and it was not taken off.` : null;
  }
  const clean = rows.filter(row => row.status === 'written' && seen(row) === 'none').length;
  const held = rows.filter(row => row.status === 'needs-check' && row.failures.includes('logo-uncertain')).length;
  return [
    ...(clean ? [`No logo found in ${photos(clean, 'that is', 'that are')} finished, so nothing was taken off. Print on the product itself counts as its own.`] : []),
    ...(held ? [`${photos(held, 'is', 'are')} held: something that may be a logo is there, and these photos share none that could be learned. `
      + 'Learn it from a larger folder with --save-brand-marks and give it here with --brand-marks. If it is no logo, use a look made without --remove-logo and --replace-logo, and a new output folder.'] : []),
  ].join(' ') || null;
}
