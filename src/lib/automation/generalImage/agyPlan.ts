import type { GeneralImageImageReceipt, GeneralImageSpendLedgerSnapshot } from './types';

/**
 * What the app says about money, and which builds it accepts, for pictures made through the person's own Antigravity.
 * The app never sees that account: it knows that it charges nothing itself, and not what Google counts. So no sentence
 * says "free", "not billed" or an amount.
 */
const UNSEEN = 'This app doesn’t charge for it and can’t see whether Google counts it as plan usage or AI credits.';
/** Before a picture: on the Power screen, the Send card and beside a hold. */
export const AGY_PLAN_USE = `Uses your Antigravity plan. ${UNSEEN}`;
/** Added to a finished picture's summary. */
export const AGY_PLAN_RESULT = `Made by Google with your Antigravity plan. ${UNSEEN}`;
/** After one or more calls, whether or not each gave a picture. */
export const AGY_PLAN_REQUEST = 'Picture requests here went through your Antigravity plan. This app doesn’t charge for them and can’t see whether Google counts them as plan usage or AI credits.';
export const AGY_PLAN_UNCONFIRMED = `Google has not confirmed a picture request sent through your Antigravity plan. ${UNSEEN}`;

/**
 * The wire and the ledger need a hold above zero, so an agy call holds one millionth of a dollar and settles at zero. No
 * amount of money is behind it, and no priced service holds this little, so the hold also marks the call as agy's.
 */
export const AGY_IMAGE_NOMINAL_CEILING_MICROS = 1;
export const isAgyPlanReceipt = (receipt: Pick<GeneralImageImageReceipt, 'reservedMicros' | 'chargedMicros'>): boolean =>
  receipt.reservedMicros === AGY_IMAGE_NOMINAL_CEILING_MICROS && receipt.chargedMicros === 0;

/** Whether this request has sent, or is sending, a picture request through the person's Antigravity. */
export function usedAgyPlan(view: Readonly<{ imageReceipts?: readonly GeneralImageImageReceipt[]; spendSnapshot?: GeneralImageSpendLedgerSnapshot | null }>): boolean {
  return (view.imageReceipts ?? []).some(isAgyPlanReceipt)
    || (view.spendSnapshot?.calls ?? []).some(call => call.status !== 'released' && call.reservedMicros === AGY_IMAGE_NOMINAL_CEILING_MICROS);
}

/**
 * The agy versions that may make pictures: 1.6.4, on which the image gate was tried (ADR 2084), and 1.5.15, the reviewed
 * pin, which must also be the pinned bytes. Whether agy honours the gate shows only inside a real turn, so a version is
 * added here by hand after such a try; every other one is refused before anything is sent.
 */
export const AGY_IMAGE_VERSIONS: readonly string[] = Object.freeze(['1.5.15', '1.6.4']);
/** Why this installed version makes no pictures, or null when it may. */
export function agyImageVersionRefusal(version: string | null | undefined): string | null {
  if (version && AGY_IMAGE_VERSIONS.includes(version)) return null;
  const name = version && /^\d[\w.+-]{0,31}$/.test(version) ? `Antigravity ${version}` : 'This version of Antigravity';
  return `${name} hasn’t been checked with this app, so it can’t make pictures here. Checked versions: ${AGY_IMAGE_VERSIONS.join(' and ')}.`;
}
