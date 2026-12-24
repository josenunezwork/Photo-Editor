import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { QualityChoice, QualityStanding } from './choice';

/** What a project page and the image engine say to each other about the quality choice. The engine's computer keeps the answer. */
export const QUALITY_CHOICE_PATH = 'quality-choice';

export interface QualityChoiceRequest {
  readonly project: { readonly id: string; readonly created: string };
  /** An answer the person just gave. `words` is the digest of what the page showed them. */
  readonly save?: { readonly quality: QualityChoice['quality']; readonly limitMicros: number; readonly words: string };
}

export interface QualityChoiceAnswer {
  /** A run of a project can send photos through this engine. While false there is nothing to choose, and no page asks. */
  readonly canSend: boolean;
  readonly standing: QualityStanding;
  /** What one photo holds of the limit; a smaller limit could never send anything. */
  readonly onePhotoMicros: number;
}

const short = (value: unknown, most = 128): value is string => typeof value === 'string' && value.length > 0 && value.length <= most;
const micros = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

export function parseQualityChoiceRequest(value: unknown): QualityChoiceRequest | null {
  const row = readExactDataRecord(value, { required: ['project'], optional: ['save'] });
  const project = readExactDataRecord(row?.project, { required: ['id', 'created'] });
  if (!row || !project || !short(project.id) || !short(project.created)) return null;
  const place = { id: project.id, created: project.created };
  if (row.save === undefined) return { project: place };
  const save = readExactDataRecord(row.save, { required: ['quality', 'limitMicros', 'words'] });
  return save && (save.quality === 'best' || save.quality === 'this-mac') && micros(save.limitMicros) && short(save.words)
    ? { project: place, save: { quality: save.quality, limitMicros: save.limitMicros, words: save.words } } : null;
}

function parseStanding(value: unknown): QualityStanding | null {
  const row = readExactDataRecord(value, { required: ['standing'], optional: ['limitMicros', 'at'] });
  if (row?.standing === 'none' || row?.standing === 'unreadable') return { standing: row.standing };
  if (!short(row?.at) || !Number.isFinite(Date.parse(row.at))) return null;
  if (row.standing === 'this-mac') return { standing: 'this-mac', at: row.at };
  return row.standing === 'best' && micros(row.limitMicros) ? { standing: 'best', limitMicros: row.limitMicros, at: row.at } : null;
}

export function parseQualityChoiceAnswer(value: unknown): QualityChoiceAnswer | null {
  const row = readExactDataRecord(value, { required: ['canSend', 'standing', 'onePhotoMicros'] }), standing = parseStanding(row?.standing);
  return row && standing && typeof row.canSend === 'boolean' && micros(row.onePhotoMicros)
    ? { canSend: row.canSend, standing, onePhotoMicros: row.onePhotoMicros } : null;
}
