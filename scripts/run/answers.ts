import { isRecord } from '@/lib/guards';
import { runAnswer, type RunAnswer, type RunFinding, type RunOutcomeGroup, type RunOutput, type RunPhoto, type RunSize } from '@/lib/run/contract';
import type { TriagePhoto } from '../catalogue/batchTriage';
import type { Finding } from '../catalogue/consistency';
import type { MethodRunRow } from '../catalogue/methodRun';
import type { PhotoVerdict } from '../catalogue/photoDamage';
import type { AnsweredImage } from '../marketplaceBatch/holds';

export type PhotoAnswer = RunAnswer & Pick<RunPhoto, 'size' | 'cleared' | 'from' | 'question'>;
type Reasons = readonly (string | RunFinding | null | undefined)[];

function answered(group: RunOutcomeGroup, word: string, reasons: Reasons, detail?: string | null): RunAnswer {
  const given = reasons.filter(entry => (typeof entry === 'string' ? entry : entry?.reason ?? '').trim() !== '') as (string | RunFinding)[];
  const { detail: said, ...answer } = runAnswer(group, word, given) ?? runAnswer('answer', 'held', given)!;
  const text = detail ?? said;
  return text ? { ...answer, detail: text } : answer;
}

const failedAnswer = (reasons: Reasons, detail: string | null): RunAnswer => answered('batchJournal', 'failed', reasons, detail);

const sized = (size: RunSize | null | undefined): Pick<RunPhoto, 'size'> => size && size.width > 0 && size.height > 0 ? { size: { width: size.width, height: size.height } } : {};

const failure = (error: string): string => error.replace(/^(?:Error: )+/u, '').replace(/^The photo could not be used: /u, '');

export function marketplaceReasons(image: AnsweredImage, held: boolean, maskExpected: boolean): (string | RunFinding)[] {
  if (image.error !== null) return [failure(image.error)];
  if (held) return image.damage?.length ? image.damage.map(({ kind, box, measure }) => ({ reason: kind, box, value: measure.value, limit: measure.limit })) : [image.reason ?? 'needs-a-look'];
  const open = (level: 'fail' | 'warn') => image.outputs.flatMap(output => output.verdict.rules).filter(rule => rule.verdict === level).map(rule => rule.rule);
  const rules = [...open('fail'), ...open('warn')];
  const deciding = [...rules.filter(rule => rule !== 'enlargement'), ...rules.filter(rule => rule === 'enlargement')];
  return [...maskExpected && image.segmentation?.route !== 'mask-dir' ? ['mask-unusable'] : [], ...deciding, ...image.outputs.length ? [] : ['no-output']];
}
export function marketplaceAnswer(image: AnsweredImage, held: boolean, maskExpected: boolean): { answer: PhotoAnswer; outputs: Omit<RunOutput, 'sha256'>[] } {
  const reasons = marketplaceReasons(image, held, maskExpected);
  return {
    answer: { ...image.error !== null ? failedAnswer(reasons, image.error) : answered('answer', image.verdict ?? 'held', reasons, image.reason ?? image.note), ...sized(image.source) },
    outputs: image.outputs.map(({ path, profileId, metrics }) => ({ path, width: metrics.width, height: metrics.height, role: profileId })),
  };
}

export const consistencyReasons = (error: string | null, viewReason: string | undefined, flags: readonly Finding[]): (string | undefined)[] =>
  error !== null ? [failure(error)] : [viewReason, ...flags.map(flag => flag.metric)];
export const consistencyAnswer = (status: TriagePhoto['status'], reasons: readonly (string | undefined)[], detail: readonly string[], size?: RunSize | null): PhotoAnswer =>
  ({ ...answered('triage', status, reasons, detail.join('; ')), ...sized(size) });

export const fixAnswer = (verdict: PhotoVerdict, reasons: Reasons, detail: string | null, failed: boolean, photo: { readonly size?: RunSize; readonly cleared?: RunPhoto['cleared'] } = {}): PhotoAnswer => ({
  ...failed ? failedAnswer(reasons.map(reason => typeof reason === 'string' ? failure(reason) : reason), detail) : answered('answer', verdict, reasons, detail),
  ...sized(photo.size), ...(photo.cleared?.length ? { cleared: photo.cleared } : {}),
});

export const oneShapeReasons = (reason: string | null): string[] => reason === null ? [] : failure(reason).split('; ');
export const oneShapeAnswer = (verdict: PhotoVerdict, reason: string | null, failed: boolean): RunAnswer =>
  failed ? failedAnswer(oneShapeReasons(reason), reason) : answered('answer', verdict, oneShapeReasons(reason), reason);

function methodFacts(execution: unknown): { readonly size?: RunSize; readonly enlargement?: { readonly value: number; readonly limit?: number } } {
  if (!isRecord(execution)) return {};
  const { source, requiredEnlargement: value, enlargementLimit: limit } = execution;
  return {
    ...(isRecord(source) && typeof source.width === 'number' && typeof source.height === 'number' ? sized({ width: source.width, height: source.height }) : {}),
    ...(typeof value === 'number' ? { enlargement: { value, ...(typeof limit === 'number' ? { limit } : {}) } } : {}),
  };
}

export function methodAnswer(row: MethodRunRow, look: string | undefined): PhotoAnswer {
  const reasons = row.failures.flatMap(text => text.startsWith('capability-') || text.startsWith('worker-lost') ? [text] : text.split('; '));
  const judged = row.status === 'written' || isRecord(row.execution) && JSON.stringify(row.execution.failures) === JSON.stringify(row.failures);
  const { size, enlargement } = methodFacts(row.execution);
  const smaller = row.standsSmaller;
  const given = smaller?.pastLook && smaller.why === 'stands-smaller' ? [...reasons, 'enlarged'] : reasons;
  const measured = given.map(reason => smaller && reason === 'stands-smaller' ? { reason, value: smaller.fills, limit: smaller.asked } : enlargement && reason.startsWith('source-enlargement-required') ? { reason, ...enlargement } : reason);
  return { ...judged ? answered('answer', row.verdict ?? 'held', [...measured, row.holdReason, look], row.reason) : failedAnswer(reasons, row.reason ?? null), ...sized(size) };
}
