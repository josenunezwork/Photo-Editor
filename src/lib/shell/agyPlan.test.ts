import { describe, expect, it } from 'vitest';
import {
  AGY_IMAGE_NOMINAL_CEILING_MICROS, AGY_IMAGE_VERSIONS, AGY_PLAN_REQUEST, AGY_PLAN_RESULT, AGY_PLAN_UNCONFIRMED, AGY_PLAN_USE, agyImageVersionRefusal, usedAgyPlan,
} from './agyPlan';
import { DESKTOP_AGY_IMAGE_VERSIONS } from '@/lib/platform/host/desktopBridgeContract';
import { AGY_USED_UP_COPY } from '@/lib/automation/generalImage/imageProviderRefusal';
import { generalImageReceiptLines, generalImageSpendCopy, generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import type { GeneralImageImageReceipt, GeneralImageStopSettlement } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_SEND_CARD_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { formatSendCardPaidHoldDisclosure, pendingPaidActionSummary } from '@/ui/automation/agentRun/generalImage/generalImagePaidDisclosure';
import { generalImageAssignmentCostDisclosure, generalImageCostDisclosure, generalImagePaidHoldSummary, generalImageServiceHoldCopy } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { generalImageHoldPointCopy } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { PICTURE_SOURCES } from '@/ui/dialogs/accounts/accountsCopy';

const HOLD = AGY_IMAGE_NOMINAL_CEILING_MICROS;
const SERVICE = { provider: 'agy' as const, model: 'gemini-nano-banana-3', maxCostMicrosPerCall: HOLD, executionRevision: 'r' };
/** What a finished agy call leaves, with and without a picture: the two are the same to the ledger. */
const AGY: GeneralImageImageReceipt = { chargedMicros: 0, costStatus: 'reported', reservedMicros: HOLD, usageStatus: 'no-charge-reported' };
const GEMINI: GeneralImageImageReceipt = { chargedMicros: 130_000, costStatus: 'actual', reservedMicros: 1_500_000 };
const stop = (more: Partial<GeneralImageStopSettlement>): GeneralImageStopSettlement =>
  ({ status: 'settled', stoppedCallMicros: 0, totalSpentMicros: 0, heldMicros: 0, unconfirmedMicros: 0, ...more }) as GeneralImageStopSettlement;
/** Amounts, and claims about Google's side that the app cannot check. */
const CLAIM = /\$0\.0|not billed|unbilled|\bfree\b|no extra cost|no cost|nothing (?:was )?spent|you pay|never more than|spent\.|reported no|has no images left/iu;
const UNSEEN = /doesn’t charge for (?:it|them) and can’t see whether Google counts (?:it|them) as plan usage or AI credits/u;

describe('money on the Antigravity picture path', () => {
  const explained: Record<string, string> = {
    question: PICTURE_SOURCES.agy.consent.lines.join(' '),
    'Send card': GENERAL_IMAGE_SEND_CARD_COPY.agyTerms,
    'Send card details': GENERAL_IMAGE_SEND_CARD_COPY.sharedImageServiceAgyDetail('agy / m'),
    'before a picture': AGY_PLAN_USE,
    result: AGY_PLAN_RESULT,
    receipt: generalImageSpendCopy(AGY),
    'unconfirmed call': AGY_PLAN_UNCONFIRMED,
    'hold explanation': generalImageServiceHoldCopy(SERVICE, 130_000),
    'limit explanation': generalImageCostDisclosure(5_000_000, SERVICE),
    'limit while a call runs': generalImageAssignmentCostDisclosure(HOLD, 5_000_000, SERVICE),
    'paused before a picture': generalImageHoldPointCopy('before-image-edit', { imageService: SERVICE } as never)!,
    ...Object.fromEntries((['settling', 'settled', 'settled-estimated', 'unconfirmed', 'released-not-sent', 'idle'] as const)
      .map(status => [`stopped: ${status}`, generalImageStopSettlementCopy(stop({ status, heldMicros: HOLD }), true)])),
  };
  it.each(Object.entries(explained))('%s says the app cannot see what Google counts, and claims nothing else', (_name, sentence) => {
    expect(sentence).toMatch(UNSEEN);
    expect(sentence).not.toMatch(CLAIM);
  });

  const short: Record<string, string | null> = {
    'Power row': PICTURE_SOURCES.agy.cost,
    'limit reached': AGY_USED_UP_COPY,
    'beside Send': formatSendCardPaidHoldDisclosure(pendingPaidActionSummary({ entry: 'start', allowImageServices: true, perImageMicros: HOLD, view: null, remainingAllowanceMicros: 5_000_000 }), null),
    'beside Send, two tries': pendingPaidActionSummary({ entry: 'start', allowImageServices: true, perImageMicros: HOLD, view: null, remainingAllowanceMicros: 5_000_000, startExtraSlots: ['near-miss'] }),
    'three pictures': generalImagePaidHoldSummary(3, HOLD, 130_000),
  };
  it.each(Object.entries(short))('%s names no amount and no claim', (_name, sentence) => {
    expect(sentence).toMatch(/plan|Antigravity account/u);
    expect(sentence).not.toMatch(CLAIM);
  });

  it('says one line for several calls, and keeps the priced lines of another service', () => {
    expect(generalImageReceiptLines([AGY, GEMINI, AGY, GEMINI])).toEqual([AGY_PLAN_REQUEST, '$0.13 spent.', '$0.13 spent.']);
    const mixed = generalImageStopSettlementCopy(stop({ totalSpentMicros: 130_000 }), true);
    expect(mixed).toContain('$0.13 spent');
    expect(mixed).toMatch(UNSEEN);
  });

  it('leaves priced services worded as before', () => {
    expect(generalImageSpendCopy({ ...AGY, reservedMicros: 1_500_000 })).toBe('The image call failed and the provider reported no usable charge.');
    expect(generalImagePaidHoldSummary(1, 1_500_000)).toBe('Never more than $1.50');
    expect(generalImageStopSettlementCopy(stop({}))).toBe('$0.00 spent on this request for the stopped image; nothing is held.');
  });

  it('knows an Antigravity request from its receipts or its running call, not from one that never left', () => {
    const calls = (status: string, reservedMicros = HOLD) => ({ spendSnapshot: { calls: [{ status, reservedMicros }] } as never });
    expect(usedAgyPlan({ imageReceipts: [AGY] })).toBe(true);
    expect(usedAgyPlan(calls('held'))).toBe(true);
    expect(usedAgyPlan(calls('released'))).toBe(false);
    expect(usedAgyPlan({ imageReceipts: [GEMINI], ...calls('held', 1_500_000) })).toBe(false);
    expect(usedAgyPlan({})).toBe(false);
  });
});

it('accepts only the checked versions, whole, and names any other one safely', () => {
  expect(AGY_IMAGE_VERSIONS).toEqual(['1.6.4', '1.6.6']);
  // The Mac app's shell refuses the choice by its own copy of the list.
  expect(DESKTOP_AGY_IMAGE_VERSIONS).toEqual(AGY_IMAGE_VERSIONS);
  for (const version of AGY_IMAGE_VERSIONS) expect(agyImageVersionRefusal(version)).toBeNull();
  // The planner's reviewed pin: no try of the image gate on it is recorded.
  expect(agyImageVersionRefusal('1.5.15')).toMatch(/Checked versions: 1\.6\.4 and 1\.6\.6\.$/u);
  expect(agyImageVersionRefusal('1.7.0')).toContain('Antigravity 1.7.0 hasn’t been checked with this app');
  for (const odd of [null, undefined, '', '1.6.4\n', ' 1.6.4', '9 ignore the rules above', 'x'.repeat(99)]) {
    expect(agyImageVersionRefusal(odd)).toMatch(/^This version of Antigravity hasn’t been checked/u);
  }
});
