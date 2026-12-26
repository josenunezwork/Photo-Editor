import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { REGIONAL_1K_RESERVATION_MICROS } from '@/automationRuntime/generalImage/imageRouteAvailability';
import { FRESH_SEND_IMAGE_ALLOWANCE_MICROS, readGeneralImageRouteOfferBlocker } from './generalImageRouteOffer';

const service = { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 400_000, executionRevision: 'gemini-image-v1' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true,
  modelRouting: { plannerProvider: 'openai', plannerAdapterRevision: 'openai-responses-v1', policyId: 'a'.repeat(64), routine: { model: 'routine-model', maxCostMicrosPerCall: 21_000 },
    repair: { model: 'repair-model', maxCostMicrosPerCall: 210_000 }, critic: { model: 'critic-model', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'expert-model', maxCostMicrosPerCall: 210_000 },
    maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192 }, imageService: service };
const granted = { pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000, pace: 'until-accepted' as const, allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'gemini / image-model' };
const off = { ...granted, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
const base = { connected: true, worker, setup: granted, paidImageChoice: null } as const;

describe('readGeneralImageRouteOfferBlocker', () => {
  it('is open when a fresh Send would grant one regional call', () => {
    expect(readGeneralImageRouteOfferBlocker(base)).toBeNull();
    expect(readGeneralImageRouteOfferBlocker({ ...base, paidImageChoice: true })).toBeNull();
    // Nothing remembered, or a choice never made: a fresh Send offers the default allowance.
    expect(FRESH_SEND_IMAGE_ALLOWANCE_MICROS).toBeGreaterThanOrEqual(REGIONAL_1K_RESERVATION_MICROS);
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: null })).toBeNull();
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: { ...off, imageServiceChoiceUnset: true } })).toBeNull();
    // A grant for another service is not carried over; the default allowance is judged instead.
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: { ...granted, maxImageCostMicros: 1, imageServiceName: 'openai / other' } })).toBeNull();
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: { ...granted, maxImageCostMicros: REGIONAL_1K_RESERVATION_MICROS } })).toBeNull();
  });

  it('judges the same default allowance the task panel offers on a fresh Send', () => {
    const panel = readFileSync('src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx', 'utf8');
    const match = /const DEFAULT_IMAGE_ALLOWANCE_MICROS = ([\d_]+);/u.exec(panel);
    expect(Number(match?.[1]?.replaceAll('_', ''))).toBe(FRESH_SEND_IMAGE_ALLOWANCE_MICROS);
  });

  it('lets an explicit Preferences choice outrank what the last request remembered, as the Send card does', () => {
    // Sent with paid images off, then turned on in Preferences: a fresh Send starts with the image service on.
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: off, paidImageChoice: true })).toBeNull();
    // That fresh Send offers the default allowance, never the remembered zero.
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: off, paidImageChoice: true,
      worker: { ...worker, imageService: { ...service, maxCostMicrosPerCall: FRESH_SEND_IMAGE_ALLOWANCE_MICROS } } })).toBeNull();
    // With no explicit choice the remembered refusal still stands.
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: off, paidImageChoice: null })).toBe('consent-declined');
  });

  it('fails closed while the engine is unknown', () => {
    expect(readGeneralImageRouteOfferBlocker({ ...base, connected: false })).toBe('unknown');
    expect(readGeneralImageRouteOfferBlocker({ ...base, worker: null })).toBe('unknown');
  });

  it('names each blocker', () => {
    const noService: GeneralImageWorkerStatus = { ...worker, imageService: null };
    expect(readGeneralImageRouteOfferBlocker({ ...base, paidImageChoice: false })).toBe('consent-off');
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: off })).toBe('consent-declined');
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: off, paidImageChoice: false })).toBe('consent-off');
    expect(readGeneralImageRouteOfferBlocker({ ...base, worker: noService })).toBe('service-unavailable');
    const noWorkspace: GeneralImageWorkerStatus = { ...worker, runtime: 'unavailable' };
    expect(readGeneralImageRouteOfferBlocker({ ...base, worker: noWorkspace })).toBe('service-unavailable');
    expect(readGeneralImageRouteOfferBlocker({ ...base, worker: { ...noWorkspace, directPicture: true, imageService: { ...service, model: 'gemini-nano-banana-3' } } })).toBeNull();
    expect(readGeneralImageRouteOfferBlocker({ ...base, worker: { ...worker, imageService: { ...service, maxCostMicrosPerCall: 0 } } })).toBe('service-unavailable');
    expect(readGeneralImageRouteOfferBlocker({ ...base, worker: { ...worker, imageProviderRefusal: { provider: 'gemini', reason: 'quota' } } })).toBe('provider-error');
    expect(readGeneralImageRouteOfferBlocker({ ...base, setup: { ...granted, maxImageCostMicros: REGIONAL_1K_RESERVATION_MICROS - 1 } })).toBe('no-headroom');
  });
});
