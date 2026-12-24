import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/generalImageLimits';
import type { GeneralImageSpendCallEntry, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GroupEngineCorrectionView, GroupEngineNothingLeft } from '@/lib/automation/project/groupEngine';
import type { AskSetEngineSpend } from '@/ui/automation/agentRun/creative/partner/askSetEngineAllowance';
import { askSetEngineConsentKey } from '@/ui/automation/agentRun/creative/partner/askSetEngineConsent';
import { ASK_SET_ENGINE_WORDS_LIMIT } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetEngineResult } from '@/ui/automation/agentRun/creative/partner/askSetTypes';
import type { GeneralImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { correctionOffer, leftForOnePhoto, nothingLeftFor } from './groupEngineFacts';

const COST: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'openai', sharePreviews: true, imageServiceEnabled: true, consentKey: 'key',
};
const HOLD = { modelMicros: 100_000, imageMicros: 200_000, totalMicros: 300_000 };
const spend = (overrides: Partial<AskSetEngineSpend> = {}): AskSetEngineSpend => ({
  assignmentId: 'set', allowanceMicros: 1_000_000, settledMicros: 200_000, heldMicros: 0, unconfirmedMicros: 0,
  remainingMicros: 800_000, remainingModelMicros: 400_000, remainingImageMicros: 400_000, photoHold: HOLD, calls: [], ...overrides,
});
const call = (taskId: string, chargedMicros: number, status: GeneralImageSpendCallEntry['status'] = 'settled'): GeneralImageSpendCallEntry =>
  ({ reservationId: `${taskId}-${chargedMicros.toString()}`, assignmentId: 'set', taskId, reservedMicros: 300_000, chargedMicros, heldAt: 1, status });
const result: AskSetEngineResult = { draft: 2, words: 'remove it', told: 'remove it', toCheck: null, correctUntil: 9, taskIds: ['first', 'first-again'], rounds: 2 };

describe('what one more send of one photo can cost', () => {
  it('is never more than what is left, nor than the limit', () => {
    expect(leftForOnePhoto(spend(), COST)).toBe(800_000);
    expect(leftForOnePhoto(spend(), { ...COST, spendingLimitMicros: 500_000 })).toBe(500_000);
    expect(leftForOnePhoto(null, COST)).toBe(1_000_000);
    expect(nothingLeftFor(spend(), COST)).toBeNull();
  });

  it('counts a record only while it is the one the next send adds to: limits confirmed since open another', () => {
    const used: Partial<AskSetEngineSpend> = { remainingMicros: 0, blocked: true };
    expect(leftForOnePhoto(spend({ ...used, consentKey: 'key' }), COST)).toBeNull();
    expect(leftForOnePhoto(spend({ ...used, consentKey: 'the limit before' }), COST)).toBe(1_000_000);
    expect(nothingLeftFor(spend({ ...used, consentKey: 'the limit before' }), COST)).toBeNull();
  });

  it('goes on counting what is left after another connection was confirmed on the same limits, with one photo held as that one holds it', () => {
    const setup = { sharePreviews: true, allowImageServices: true, maxModelCostMicros: 500_000, maxImageCostMicros: 500_000 } as GeneralImageSessionSetup;
    const status = (perModelCall: number) => ({ workerId: 'mac', provider: 'openai', model: 'm', modelRouting: { routine: { maxCostMicrosPerCall: perModelCall } },
      imageService: { maxCostMicrosPerCall: 200_000 } }) as GeneralImageWorkerStatus;
    const recorded = spend({ consentKey: askSetEngineConsentKey(setup, status(100_000)) });
    const confirmed = (now: Partial<GeneralImageSessionSetup>, perModelCall = 100_000) => ({ ...COST, consentKey: askSetEngineConsentKey({ ...setup, ...now }, status(perModelCall)) });
    expect(leftForOnePhoto(recorded, confirmed({ sharePreviews: false }))).toBe(800_000);
    // 400,000 are left for the model.
    expect(leftForOnePhoto(recorded, confirmed({}, 400_000))).toBe(800_000);
    expect(nothingLeftFor(recorded, confirmed({}, 400_001))).toBe('short');
    expect(nothingLeftFor({ ...recorded, blocked: true }, confirmed({ sharePreviews: false }))).toBe('blocked');
    // Another limit, or images paid for no longer, is another allowance.
    expect(leftForOnePhoto(recorded, confirmed({ maxModelCostMicros: 500_001 }))).toBe(1_000_000);
    expect(leftForOnePhoto(recorded, confirmed({ allowImageServices: false }))).toBe(1_000_000);
  });

  // The last column is what the card says about money. Without a limit or a connection it asks for those instead.
  it.each<[string, AskSetEngineSpend | null, AskSetEngineCostSummary | null, GroupEngineNothingLeft | null]>([
    ['the total', spend({ remainingMicros: 299_999 }), COST, 'short'],
    ['the engine’s share', spend({ remainingModelMicros: 99_999 }), COST, 'short'],
    ['the image service’s share', spend({ remainingImageMicros: 199_999 }), COST, 'short'],
    ['an unknown share', spend({ remainingModelMicros: undefined }), COST, 'short'],
    ['an allowance nothing more may be sent on', spend({ blocked: true }), COST, 'blocked'],
    ['nothing, with no hold recorded', spend({ remainingMicros: 0, photoHold: undefined }), COST, 'short'],
    ['no limit', spend(), { ...COST, spendingLimitMicros: null }, null],
    ['no connection', null, null, null],
  ])('there is no price, so nothing to press, when what is left does not cover one: %s', (_, left, cost, why) => {
    expect(leftForOnePhoto(left, cost)).toBeNull();
    expect(correctionOffer(result, left, cost)?.mostMicros).toBeNull();
    expect(nothingLeftFor(left, cost)).toBe(why);
  });

  it('is about what each round of this photo cost, counting only its own settled calls', () => {
    const calls = [call('first', 50_000), call('first-again', 30_000), call('first', 90_000, 'held'), call('another', 500_000)];
    expect(correctionOffer(result, spend({ calls }), COST)).toMatchObject({ send: 'open', aboutMicros: 40_000, mostMicros: 800_000 });
    expect(correctionOffer({ ...result, correctUntil: null, rounds: 1 }, spend({ calls }), COST)).toMatchObject({ send: 'closed', aboutMicros: 80_000 });
  });

  it('is the estimate for one photo while the record does not hold all its calls, and unsaid without either', () => {
    const calls = [call('first', 50_000)];
    expect(correctionOffer(result, spend(), COST)?.aboutMicros).toBe(40_000);
    expect(correctionOffer(result, spend({ calls, olderCount: 3, olderTotalMicros: 90_000 }), COST)?.aboutMicros).toBe(40_000);
    expect(correctionOffer(result, spend(), { ...COST, perPhotoCostMicros: null })?.aboutMicros).toBeNull();
  });

  it.each<[string, Partial<AskSetEngineResult>, string, GroupEngineCorrectionView['closedBy']]>([
    ['the words it was made with', {}, 'remove it', null],
    ['words added under them', {}, 'remove it\nkeep the shadow', null],
    ['words that only begin the same', {}, 'remove items', 'words'],
    ['one of its corrections taken back', { words: 'remove it\nno, blue', told: 'remove it\nno, blue' }, 'remove it', 'words'],
    ['a correction it holds that gave nothing new', { told: 'remove it\nno, blue' }, 'remove it', 'unchanged'],
    ['its time over', { correctUntil: null }, 'remove it', 'time'],
  ])('the open task is offered only while telling it more leaves it with exactly the words shown: %s', (_, made, words, closedBy) => {
    expect(correctionOffer({ ...result, ...made }, spend(), COST, words)).toMatchObject({ send: closedBy === null ? 'open' : 'closed', closedBy });
    expect(correctionOffer({ ...result, ...made }, spend(), COST, words, true)).toMatchObject({ send: 'closed', closedBy: 'photo' });
  });

  it('there is no offer before the photo’s task has finished a round', () => {
    expect(correctionOffer(undefined, spend(), COST)).toBeNull();
  });
});

it('the words the card takes are exactly as long as the engine takes', () => {
  expect(ASK_SET_ENGINE_WORDS_LIMIT).toBe(GENERAL_IMAGE_LIMITS.maxGoalCharacters);
});
