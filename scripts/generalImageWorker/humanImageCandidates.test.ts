import { parseGeneralImageImageVariantOutcome } from '@/lib/automation/generalImage/imageVariantProtocol';
import { expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import type { GeneralImageImageVariantsRequest } from '@/lib/automation/generalImage/imageVariantTypes';
import { generateHumanImageCandidates } from './humanImageCandidates';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { ImageServiceFailure } from './imageServiceFailure';
import { attachAdapterSettlementEvidence, createPaidImageCallRunner } from './paidImageCall';
import { createImageProviderFallback } from './imageProviderFallback';

it.each([1, 3])('retains the safe pricing reason for %i human options without the provider message', async count => {
  const failure = new ImageServiceFailure('input', 'notSent', 'PRIVATE PROVIDER BODY', undefined, 'token-count-rejected');
  const imageEdit = vi.fn(async () => { throw failure; });
  const imageEditMany = vi.fn(async () => { throw failure; });
  const ledger = createInMemoryImageReservationLedger();
  await ledger.ensureAssignment('asgn', 5_000_000);
  const paidCall = createPaidImageCallRunner(() => ledger);
  const reservationIds = await paidCall.reserveMany({ assignmentId: 'asgn', taskId: 'task', count, reservedMicrosPerCall: 500_000 });
  if (!reservationIds) throw new Error('Expected reservation to succeed');
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' };
  const request: GeneralImageImageVariantsRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, requestId: 'request', humanSelection: true,
    source, mask: null, variants: Array.from({ length: count }, () => ({ prompt: 'Add a lemon', explanation: 'Add the object' })),
    imageService: { provider: 'fixture', model: 'fixture', executionRevision: 'fixture', maxCostMicrosPerCall: 500_000 },
    maxCostMicrosPerCall: 500_000, reviewCeilingMicros: 0, selectorCeilingMicros: 0,
  };
  const outcomes = await generateHumanImageCandidates(request, {
    signal: new AbortController().signal, imageEdit, ...(count === 3 ? { imageEditMany } : {}),
    paidCall, reservationIds,
    acquireImage: async () => () => undefined, verifyCurrent: async () => true,
  }, { batchId: 'batch', variantId: ordinal => `variant-${ordinal}`, current: () => true, register: async (_ordinal, result) => result, failed: vi.fn() });
  expect(outcomes).toHaveLength(count);
  for (const outcome of outcomes) expect(outcome).toMatchObject({ kind: 'failed', receipt: { dispatch: 'notSent', retainedMicros: 0 }, failure: { reason: 'token-count-rejected' } });
  expect(JSON.stringify(outcomes)).not.toContain('PRIVATE');
  expect(count === 3 ? imageEditMany : imageEdit).toHaveBeenCalledOnce();
});

it('keeps a billing refusal bound to the reserved ceiling while settling the lower estimate', async () => {
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' };
  const imageService = { provider: 'gemini', model: 'image', executionRevision: 'gemini-v1', maxCostMicrosPerCall: 500_000 };
  const failure = attachAdapterSettlementEvidence(new ImageServiceFailure('billing', 'sent'), {
    quoteMicros: 100_000, failedWithoutImage: true, failedNoImageEstimateMicros: 50_000,
  });
  const fallback = createImageProviderFallback(['gemini'], () => ({
    status: async () => imageService,
    imageEdit: async () => { throw failure; },
  }));
  const ledger = createInMemoryImageReservationLedger();
  await ledger.ensureAssignment('asgn', 500_000);
  const paidCall = createPaidImageCallRunner(() => ledger);
  const reservationIds = await paidCall.reserveMany({ assignmentId: 'asgn', taskId: 'task', count: 1, reservedMicrosPerCall: 500_000 });
  if (!reservationIds) throw new Error('Expected reservation to succeed');
  const request: GeneralImageImageVariantsRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, requestId: 'request', humanSelection: true,
    source, mask: null, variants: [{ prompt: 'Add a lemon', explanation: 'Add the object' }],
    imageService, maxCostMicrosPerCall: 500_000, reviewCeilingMicros: 0, selectorCeilingMicros: 0,
  };
  const [outcome] = await generateHumanImageCandidates(request, {
    signal: new AbortController().signal, paidCall, reservationIds, imageEdit: fallback.service.imageEdit,
    acquireImage: async () => () => undefined, verifyCurrent: async () => true,
  }, { batchId: 'batch', variantId: () => 'variant', current: () => true, register: vi.fn(), failed: vi.fn() });
  expect(parseGeneralImageImageVariantOutcome(outcome)).toMatchObject({
    kind: 'failed', receipt: { dispatch: 'sent', reservedMicros: 500_000 },
    failure: { imageProviderRefusal: { provider: 'gemini', reason: 'billing' } },
  });
  expect(ledger.assignmentSnapshot('asgn')).toMatchObject({ settledMicros: 50_000, heldMicros: 0 });
});

it.each(['null', 'throw', 'provider'] as const)('settles actual spending even when registration fails with %s', async mode => {
 const spend = {chargedMicros:600000,reservedMicros:500000,costStatus:'actual' as const,usage:{textInputTokens:1,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:10000}};
 const source={id:'source',name:'Photo',role:'source' as const,width:1,height:1,rgbaBase64:'ChQe/w=='};
 const request:GeneralImageImageVariantsRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,requestId:'request',humanSelection:true,source,mask:null,variants:[{prompt:'Tint',explanation:'Tint'}],imageService:{provider:'fixture',model:'fixture',executionRevision:'fixture',maxCostMicrosPerCall:500000},maxCostMicrosPerCall:500000,reviewCeilingMicros:0,selectorCeilingMicros:0};
 const ledger = createInMemoryImageReservationLedger();
 await ledger.ensureAssignment('asgn', 5_000_000);
 const paidCall = createPaidImageCallRunner(() => ledger);
 const reservationIds = await paidCall.reserveMany({ assignmentId: 'asgn', taskId: 'task', count: 1, reservedMicrosPerCall: 500_000 });
 if (!reservationIds) throw new Error('Expected reservation to succeed');
 const register=vi.fn(async()=>{expect(ledger.assignmentSnapshot('asgn')?.settledMicros).toBe(600_000);if(mode==='throw')throw new Error('Registration failed');return null;});
 const outcomes=await generateHumanImageCandidates(request,{signal:new AbortController().signal,paidCall,reservationIds,imageEdit:async()=>{if(mode==='provider')throw new ImageServiceFailure('invalid','sent','Unusable pixels',undefined,undefined,spend);return{...spend,pixels:{width:1,height:1,rgbaBase64:source.rgbaBase64},summary:'Tint',measurements:{}};},acquireImage:async()=>()=>{},verifyCurrent:async()=>true},{batchId:'batch',variantId:()=> 'variant',current:()=>true,register,failed:vi.fn()});
 expect(ledger.assignmentSnapshot('asgn')).toMatchObject({ settledMicros: 600_000, heldMicros: 0 });
 expect(outcomes[0]).toMatchObject({kind:'failed',receipt:{retainedMicros:600000,actual:spend}});
 expect(parseGeneralImageImageVariantOutcome(outcomes[0])).toEqual(outcomes[0]);
});
