import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION, type GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { createGeneralImageCollectionReferenceBindings, digestGeneralImageCollectionManifest, matchesGeneralImageCollectionSharedReferenceMethod, parseGeneralImageCollectionManifest } from './collectionManifestProtocol';
import { digestGeneralImageCollectionReferenceSet, matchesGeneralImageCollectionReferenceInvocation, projectGeneralImageCollectionReferenceWitness } from './collectionReferenceProtocol';
import { parseGeneralImageCollectionResultIdentity, verifyGeneralImageCollectionResultIdentity } from './collectionReceiptProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, type GeneralImageCollectionReferencePolicy } from './collectionReferenceTypes';
import type { GeneralImageCollectionManifest, GeneralImageCollectionResultIdentity } from './collectionTypes';
import { digestGeneralImageCollectionVisualRequirements } from './collectionProtocol';

const h=(letter:string)=>letter.repeat(64);
async function fixture(){
  const rgba=new Uint8Array([11,22,33,255]),png=encodeRgba8Png({width:1,height:1,data:rgba}),pngDigest=await sha256Bytes(png),pixelDigest=await sha256Bytes(rgba);
  const model={modelId:'sam3.1',checkpointSha256:h('c'),executionRevision:'sam-text-region-preparation-v1'};
  const definition:GeneralImageMethodDefinition={schema:'general-image-method-v4',name:'Prepared reference',purpose:'Place the selected reference inside source support',appliesWhen:'One source subject',excludes:'',guidance:'',parameters:[],referenceSlots:[{name:'logo',required:true}],artifact:{kind:'python',program:'def edit(images, context): pass'},regionPreparation:{kind:'sam-text',model,queryParts:[{kind:'literal',text:'subject'}],matches:'exactly-one',target:'inside'}};
  const reference:GeneralImageCollectionReferencePolicy={version:GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA,executionRevision:GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION,assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,source:{originalSha256:pngDigest,sourcePixelDigest:pixelDigest,width:1,height:1,encodedBytes:png.length,decodeRevision:'general-image-raster-decode-v1'},canonicalPngDigest:pngDigest,canonicalPngBytes:png.length,bindings:[{name:'logo',assetId:GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID}]};
  const invocation={parameters:[],referenceBindings:reference.bindings.map(binding=>({...binding}))},invocationDigest=await digestGeneralImageMethodInvocation(invocation),contentDigest=await digestGeneralImageMethodDefinition(definition);
  const routingPolicy={policyId:h('a'),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
  const manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'prepared-reference-collection',members:[{memberId:'member-0',index:0,kind:'image',source:{...reference.source},invocation,invocationDigest}],method:{methodId:'method-1',version:1,contentDigest,parentDigest:null,definition,provenance:{model:'fixture',route:'repair'}},goal:'Use the selected reference',visualRequirements:[{id:'req-1',text:'Reference follows source support'}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy,budgets:{modelMicros:1000,imageMicros:0,totalMicros:1000},canaryPolicy:{kind:'first-eligible'},sharedReference:reference};
  const referenceWitness=projectGeneralImageCollectionReferenceWitness(reference,'logo')!,referenceSetDigest=await digestGeneralImageCollectionReferenceSet(reference),resolvedInvocationDigest=await digestGeneralImageMethodInvocation({...invocation,targetRegionId:'region-1'});
  const preparation:GeneralImageMethodRegionPreparationSummary={methodContentDigest:contentDigest,originalInvocationDigest:invocationDigest,resolvedInvocationDigest,sourceDigest:pixelDigest,sourceSha256:pixelDigest,protectionDigest:null,effectiveMaskSha256:h('d'),model,completedOperations:1,proofRevision:GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION,logicalOperations:1,supportOrigin:'computed',originPreparationId:'preparation-1',supportKey:h('e'),referenceWitness,referenceWitnessDigest:await digestGeneralImageMethodReferenceWitness(referenceWitness)};
  const result:GeneralImageCollectionResultIdentity={collectionId:manifest.collectionId,memberId:'member-0',attemptId:'attempt-0',executionEpoch:1,manifestDigest:await digestGeneralImageCollectionManifest(manifest),sourceOriginalSha256:pngDigest,sourcePixelDigest:pixelDigest,methodContentDigest:contentDigest,invocationDigest,resolvedInvocationDigest,referenceSetDigest,preparation,candidatePixelDigest:h('f'),candidatePngDigest:h('1'),visualRequirementsDigest:await digestGeneralImageCollectionVisualRequirements(manifest.visualRequirements),reviewReceiptId:h('2')};
  const source={...encodeGeneralImagePixels(1,1,rgba)!,id:'source',name:'Source',role:'source' as const};return{manifest,definition,reference,invocation,preparation,result,source};
}
describe('inert prepared-reference collection records',()=>{
  it('reads V4 metadata and reference bindings without a current execution capability',async()=>{
    const f=await fixture();expect(parseGeneralImageCollectionManifest(JSON.parse(JSON.stringify(f.manifest)))).toEqual(f.manifest);expect(createGeneralImageCollectionReferenceBindings(f.definition)).toEqual(f.reference.bindings);expect(matchesGeneralImageCollectionSharedReferenceMethod(f.reference,f.definition)).toBe(true);expect(matchesGeneralImageCollectionReferenceInvocation(f.reference,f.definition,f.invocation)).toBe(true);
    expect(matchesGeneralImageCollectionReferenceInvocation(f.reference,f.definition,{...f.invocation,targetRegionId:'stored-handle'})).toBe(false);expect(parseGeneralImageCollectionManifest({...f.manifest,sharedReference:undefined})).toBeNull();
  });
  it('reads only the new reference-plus-preparation proof branch and verifies fixed-reference content',async()=>{
    const f=await fixture();expect(parseGeneralImageCollectionResultIdentity(JSON.parse(JSON.stringify(f.result)))).toEqual(f.result);expect(await verifyGeneralImageCollectionResultIdentity(f.result,f.manifest)).toBe(true);
    expect(await verifyGeneralImageCollectionResultIdentity({...f.result,referenceSetDigest:h('3')},f.manifest)).toBe(false);
    if(f.preparation.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION)throw Error('prepared reference');
    const substituted={...f.preparation,referenceWitness:{...f.preparation.referenceWitness,pixelDigest:h('4')}};
    expect(await verifyGeneralImageCollectionResultIdentity({...f.result,preparation:substituted},f.manifest)).toBe(false);expect(parseGeneralImageCollectionResultIdentity({...f.result,referenceSetDigest:undefined})).toBeNull();expect(parseGeneralImageCollectionResultIdentity({...f.result,preparation:undefined})).toBeNull();
    const oldProof={...f.preparation,proofRevision:'sam-support-reuse-v1',referenceWitness:undefined,referenceWitnessDigest:undefined};expect(parseGeneralImageCollectionResultIdentity({...f.result,preparation:oldProof})).toBeNull();
  });
  it('refuses optional, multiple, unbound or non-Python prepared references',async()=>{
    const f=await fixture();expect(createGeneralImageCollectionReferenceBindings({...f.definition,referenceSlots:[{name:'logo',required:false}]} as unknown as GeneralImageMethodDefinition)).toBeNull();expect(createGeneralImageCollectionReferenceBindings({...f.definition,referenceSlots:[{name:'logo',required:true},{name:'other',required:true}]} as unknown as GeneralImageMethodDefinition)).toBeNull();expect(matchesGeneralImageCollectionReferenceInvocation(f.reference,f.definition,{parameters:[],referenceBindings:[]})).toBe(false);
    expect(parseGeneralImageCollectionManifest({...f.manifest,numericRepair:{version:'general-image-collection-numeric-repair-v1',numericParameters:['amount']}})).toBeNull();
  });
});
