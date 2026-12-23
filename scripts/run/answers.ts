/** What each batch command's own answer for a photo is in `run-v1`. The words and codes themselves are in the contract's outcomes.ts. */
import { isRecord } from '@/lib/guards';
import { runAnswer, type RunAnswer, type RunOutcomeGroup, type RunOutput } from '@/lib/run/contract';
import type { TriagePhoto } from '../catalogue/batchTriage';
import type { Finding } from '../catalogue/consistency';
import type { MethodRunRow } from '../catalogue/methodRun';
import type { PhotoDamage, PhotoVerdict } from '../catalogue/photoDamage';
import type { AnsweredImage } from '../marketplaceBatch/holds';

/** `reasons` are the tool's own, deciding one first; `detail` is what it tells a person. Both stay readable in the line. */
function answered(group: RunOutcomeGroup, word: string, reasons: readonly (string | null | undefined)[], detail?: string | null): RunAnswer {
  const given = reasons.filter(reason => typeof reason === 'string' && reason.trim() !== '') as string[];
  const { detail: said, ...answer } = runAnswer(group, word, given) ?? runAnswer('answer', 'held', given)!;
  const text = detail ?? said;
  return text ? { ...answer, detail: text } : answer;
}

/** The tool says that it failed on this photo, so nothing was judged, whatever its error text is. */
const failedAnswer = (reasons: readonly (string | null | undefined)[], detail: string | null): RunAnswer => answered('batchJournal', 'failed', reasons, detail);

const failure = (error: string): string => error.replace(/^(?:Error: )+/u, '').replace(/^The photo could not be used: /u, '');

export function marketplaceReasons(image: AnsweredImage, held: boolean, maskExpected: boolean): string[] {
  if (image.error !== null) return [failure(image.error)];
  if (held) return image.damage?.length ? image.damage.map(item => item.kind) : [image.reason ?? 'needs-a-look'];
  const open = (level: 'fail' | 'warn') => image.outputs.flatMap(output => output.verdict.rules).filter(rule => rule.verdict === level).map(rule => rule.rule);
  const rules = [...open('fail'), ...open('warn')];
  // A photo made larger passes with a note, so a rule that asks for a look decides the code.
  const deciding = [...rules.filter(rule => rule !== 'enlargement'), ...rules.filter(rule => rule === 'enlargement')];
  return [...maskExpected && image.segmentation?.route !== 'mask-dir' ? ['mask-unusable'] : [], ...deciding, ...image.outputs.length ? [] : ['no-output']];
}
export function marketplaceAnswer(image: AnsweredImage, held: boolean, maskExpected: boolean): { answer: RunAnswer; outputs: Omit<RunOutput, 'sha256'>[] } {
  const reasons = marketplaceReasons(image, held, maskExpected);
  return {
    answer: image.error !== null ? failedAnswer(reasons, image.error) : answered('answer', image.verdict ?? 'held', reasons, image.reason ?? image.note),
    outputs: image.outputs.map(({ path, profileId, metrics }) => ({ path, width: metrics.width, height: metrics.height, role: profileId })),
  };
}

const metrics = (flags: readonly Finding[]) => flags.map(flag => flag.metric);
export const consistencyReasons = (error: string | null, viewReason: string | undefined, flags: readonly Finding[]): (string | undefined)[] =>
  error !== null ? [failure(error)] : [viewReason, ...metrics(flags)];
/** The report only measures: a photo with something to correct is one to look at, and none is held. */
export const consistencyAnswer = (status: TriagePhoto['status'], reasons: readonly (string | undefined)[], detail: readonly string[]): RunAnswer =>
  answered('triage', status, reasons, detail.join('; '));

export const fixReasons = (parts: { failure?: string; damage?: readonly PhotoDamage[]; withheld?: readonly string[]; view?: string; conflicts?: readonly string[]; flags: readonly Finding[] }): (string | undefined)[] =>
  parts.failure !== undefined ? [failure(parts.failure)]
    : [...(parts.damage ?? []).map(item => item.kind), ...parts.withheld ?? [], parts.view, ...parts.conflicts ?? [], ...metrics(parts.flags)];
export const fixAnswer = (verdict: PhotoVerdict, reasons: readonly (string | undefined)[], reason: string | null, failed: boolean): RunAnswer =>
  failed ? failedAnswer(reasons, reason) : answered('answer', verdict, reasons, reason);

/** Its reasons are plain sentences, joined with "; ". */
export const oneShapeReasons = (reason: string | null): string[] => reason === null ? [] : failure(reason).split('; ');
export const oneShapeAnswer = (verdict: PhotoVerdict, reason: string | null, failed: boolean): RunAnswer =>
  failed ? failedAnswer(oneShapeReasons(reason), reason) : answered('answer', verdict, oneShapeReasons(reason), reason);

export function methodAnswer(row: MethodRunRow, look: string | undefined): RunAnswer {
  const reasons = row.failures.flatMap(text => text.startsWith('capability-') || text.startsWith('worker-lost') ? [text] : text.split('; '));
  // A photo the Look judged carries the Look's own list of failures; an error leaves its message there instead.
  const judged = row.status === 'written' || isRecord(row.execution) && JSON.stringify(row.execution.failures) === JSON.stringify(row.failures);
  return judged ? answered('answer', row.verdict ?? 'held', [...reasons, row.holdReason, look], row.reason) : failedAnswer(reasons, row.reason ?? null);
}
