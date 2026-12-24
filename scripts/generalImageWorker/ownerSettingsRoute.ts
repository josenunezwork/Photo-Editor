import { parseGeneralImageWorkerSpendCapsRequest } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';
import { QUALITY_CHOICE_PATH } from '@/lib/automation/generalImage/qualityChoiceProtocol';
import { answerQualityChoice } from '../quality/projectChoice';
import type { ImageReservationLedger } from './imageReservationLedger';

type Reply = { readonly status: number; readonly body: unknown };

/** The paired routes for what the person decided: the engine's spending limits, and how a project's photos are finished. */
export function isOwnerSettingsRoute(method: string | undefined, path: string): boolean {
  return path === '/v1/spend/caps' ? method === 'GET' || method === 'POST' : QUALITY_CHOICE_ON && method === 'POST' && path === `/v1/${QUALITY_CHOICE_PATH}`;
}

/** Null: the caller went away while its question was read, and nothing changed. */
export async function answerOwnerSettings(method: string | undefined, path: string, ledger: ImageReservationLedger, read: (mostBytes: number) => Promise<unknown>, live: () => boolean): Promise<Reply | null> {
  if (path !== '/v1/spend/caps') {
    const asked = await read(1024);
    return live() ? answerQualityChoice(asked) : null;
  }
  if (method !== 'POST') return ledger.health() === 'ready' ? { status: 200, body: ledger.spendCaps() } : { status: 409, body: { code: 'spend-caps-unavailable' } };
  const sent = parseGeneralImageWorkerSpendCapsRequest(await read(512));
  if (!sent) return { status: 400, body: { code: 'invalid-request' } };
  if (!live()) return null;
  const refusal = await ledger.setSpendCaps(sent.caps, sent.confirmation);
  return refusal ? { status: 409, body: refusal } : { status: 200, body: sent.caps };
}
