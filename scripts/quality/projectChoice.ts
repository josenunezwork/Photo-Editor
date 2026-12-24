import { PAID_CUTOUT, type QualityPlace } from '@/lib/run/quality/choice';
import type { QualityChoiceAnswer } from '@/lib/run/quality/engine';
import { parseQualityChoiceRequest } from '@/lib/automation/generalImage/qualityChoiceProtocol';
import { qualityWordsDigest } from '@/lib/run/quality/words';
import { qualityChoiceDirectory, readQualityStanding, saveQualityChoice } from './choiceStore';

/**
 * No run of a project sends a photo yet, so no page asks. The lane that builds the sender sends through `openPaidDoor` with
 * the project's place, and sets this.
 */
const PROJECT_RUNS_CAN_SEND = false as boolean;

/** Reads a project's answer for the paired page, and saves the one its person just gave. */
export async function answerQualityChoice(value: unknown, options: { readonly directory?: string | null; readonly canSend?: boolean } = {}):
Promise<{ readonly status: 200; readonly body: QualityChoiceAnswer } | { readonly status: 400 | 409; readonly body: { readonly code: string } }> {
  const asked = parseQualityChoiceRequest(value);
  if (!asked) return { status: 400, body: { code: 'invalid-request' } };
  const directory = options.directory === undefined ? qualityChoiceDirectory() : options.directory, canSend = options.canSend ?? PROJECT_RUNS_CAN_SEND;
  const place: QualityPlace = { kind: 'project', ...asked.project };
  const [{ NANO_BANANA_3_OUTLINE_PRICING }, { GEMINI_OUTLINE_MODEL }] = await Promise.all([import('../catalogue/paidOutlineSpend'), import('../generalImageWorker/geminiOutlineRequest')]);
  const onePhotoMicros = NANO_BANANA_3_OUTLINE_PRICING.reserve(GEMINI_OUTLINE_MODEL) ?? 0;
  if (asked.save) {
    if (directory === null || !canSend) return { status: 409, body: { code: 'quality-choice-unavailable' } };
    // A page of another version showed other words, and a yes to those is no yes to these. A no needs no such check.
    if (asked.save.quality === 'best' && asked.save.words !== await qualityWordsDigest('project')) return { status: 409, body: { code: 'quality-words-changed' } };
    if (asked.save.quality === 'best' && asked.save.limitMicros < onePhotoMicros) return { status: 400, body: { code: 'invalid-request' } };
    await saveQualityChoice(directory, place, { quality: asked.save.quality, limitMicros: asked.save.limitMicros });
  }
  return { status: 200, body: { canSend, standing: await readQualityStanding(directory, place, PAID_CUTOUT), onePhotoMicros } };
}
