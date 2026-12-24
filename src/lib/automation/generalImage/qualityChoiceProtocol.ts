import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { QualityStanding } from '@/lib/run/quality/choice';
import type { QualityChoiceAnswer, QualityChoiceRequest } from '@/lib/run/quality/engine';

/** The engine's route for the quality choice, and the checks both ends make. Loads only with the engine client. */
export const QUALITY_CHOICE_PATH = 'quality-choice';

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
