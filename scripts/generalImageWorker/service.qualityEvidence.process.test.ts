import { digestGeneralImageCohortManifest, cohortChildAllowance } from '@/lib/automation/generalImage/cohortProtocol';
import type { CohortJournal, CohortJournalEvent } from './cohortJournal';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceClient';
import { digestGeneralImageQualityViewSet, digestGeneralImageQualityPreview } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA as version, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePreview, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageCollectionManifest } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionManifest } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { CollectionJournal, CollectionJournalEvent } from './collectionJournal';
import { GeneralImageCollectionBroker } from './collectionBroker';
import { WorkingInputRegistry } from './workingInputRegistry';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type GeneralImageComputeRunner } from './service';

const origin='http://127.0.0.1:38481',token='a'.repeat(64),repairVersion='general-image-repair-input-v1';
const policy={policyId:'b'.repeat(64),plannerProvider:'openai' as const,plannerAdapterRevision:'openai-responses-v1' as const,routine:{model:'routine',maxCostMicrosPerCall:10},repair:{model:'repair',maxCostMicrosPerCall:20},critic:{model:'critic',maxCostMicrosPerCall:10},'expert-critic':{model:'expert',maxCostMicrosPerCall:20},maxRepairCallsPerTask:8,maxConcurrentModelCalls:4,maxInputTokens:64000,maxOutputTokens:8192};
const source={id:'source',name:'Source',role:'source' as const,...encodeGeneralImagePixels(3,1,Uint8Array.from([10,20,30,255,40,50,60,1,70,80,90,0]))!};
const candidate=encodeGeneralImagePixels(3,1,Uint8Array.from([100,20,30,255,40,50,60,1,70,80,90,0]))!;
const context:GeneralImageModelRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,role:'planner',routingPolicyId:policy.policyId,routing:{route:'routine',reason:'routine'},maxModelCostMicros:1000,planAllowed:true,goal:'Tint the first subject',assets:[source].map(({id,name,role,width,height})=>({id,name,role,width,height})),journal:[],previews:[],feedback:'',previousProgram:null,shareEvidence:true,remainingExperiments:8,remainingInspections:4,observations:[],userDirections:[],imageServicesAllowed:false,maxImageCostMicros:0,requirements:[{id:'req-1',text:'Tint the first subject',status:'open'}],step:1};
const finding:GeneralImageQualityFinding={requirementId:'req-1',viewIds:['source-full','candidate-full'],bbox:{x:0,y:0,width:1/3,height:1},category:'texture',sourceObservation:'The source is neutral.',candidateObservation:'The first subject is tinted.',origin:'intentional-or-valid',disposition:'nonissue',severity:'none',confidence:'high',suggestedIntervention:'none'};
let service:GeneralImageWorkerService|null=null;
afterEach(async()=>{await service?.close();service=null;vi.restoreAllMocks();});
function result(request:GeneralImageModelRequest,proposal:GeneralImageProposal):GeneralImageModelTurnResult{return{proposal,receipt:{taskId:request.taskId,intentEpoch:request.intentEpoch,policyId:policy.policyId,route:request.routing.route,model:policy[request.routing.route].model,reservedMicros:policy[request.routing.route].maxCostMicrosPerCall,usage:{inputTokens:10,outputTokens:1,cachedInputTokens:0,cacheWriteTokens:0,estimatedCostMicros:1}}};}
function critique(request:GeneralImageModelRequest):GeneralImageProposal{return{kind:'critique',verdict:'accept',summary:'Tint checked',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[],...(request.qualityEvidence?{qualityEvidence:{version,viewSetDigest:request.qualityEvidence.viewSetDigest,findings:[finding]}}:{})};}
async function fixture(){
 const events:CollectionJournalEvent[]=[],journal:CollectionJournal={status:'ready',events:()=>events,eventsSince:after=>events.slice(after),reserveCapacity:async()=>{},record:async event=>{events.push(event);},close:async()=>{}};
 const cohortEvents:CohortJournalEvent[]=[],cohortJournal:CohortJournal={status:'ready',events:()=>cohortEvents,record:async event=>{cohortEvents.push(event);},close:async()=>{}};
 const port=await new Promise<number>((resolve,reject)=>{const listener=createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const address=listener.address();if(!address||typeof address==='string')return reject(Error('Port unavailable.'));listener.close(()=>resolve(address.port));});});
 const backend:GeneralImageWorkerBackend={status:vi.fn<GeneralImageWorkerBackend['status']>(async()=>({version:GENERAL_IMAGE_PROTOCOL,workerId:'worker',runtime:'ready',provider:'openai',model:'routine',providerReady:true,modelRouting:policy,imageService:null})),propose:vi.fn<GeneralImageWorkerBackend['propose']>(async request=>result(request,request.role==='critic'?critique(request):{kind:'question',question:'Which tint?',options:[]})),imageEdit:vi.fn(async()=>{throw Error('No image service is needed.');})};
 const runner:GeneralImageComputeRunner={available:vi.fn(async()=>true),experiment:vi.fn<GeneralImageComputeRunner['experiment']>(async()=>({kind:'candidate',pixels:candidate,report:{summary:'Tinted subject',measurements:{}}})),cancel:vi.fn(async()=>{})};
 service=createGeneralImageWorkerService({backend,runner,cohortJournal,collectionJournal:journal,origin,token,port});await service.listen();
 const call=(path:string,body:unknown=null)=>fetch(`http://127.0.0.1:${port}/v1/${path}`,{method:body===null?'GET':'POST',headers:{Origin:origin,Authorization:`Bearer ${token}`,...(body===null?{}:{'Content-Type':'application/json'})},body:body===null?null:JSON.stringify(body)});
 return{call,backend,runner};
}
async function quality(request:GeneralImageModelRequest,previews?:readonly GeneralImagePreview[]):Promise<GeneralImageModelRequest>{
 const actual=previews??[await createGeneralImagePreview(source,'source','source'),await createGeneralImagePreview(candidate,'candidate','candidate')];
 const selection=actual.map((preview,previewIndex)=>({viewId:`${preview.role}-${preview.crop?'detail':'full'}`,previewIndex,kind:preview.crop?'native-detail' as const:'individual-full' as const}));
 const evidence=await createGeneralImageQualityReviewContext({taskId:request.taskId,intentEpoch:request.intentEpoch,reviewUnitId:'candidate',sourceSha256:await digestGeneralImagePixels(source),candidateSha256:await digestGeneralImagePixels(candidate),sourceWidth:3,sourceHeight:1},actual,selection);expect(evidence).not.toBeNull();return{...request,previews:actual,qualityEvidence:evidence!};
}
async function ordinary(bound=true){
 const f=await fixture();expect((await f.call('turn',context)).status).toBe(200);let output:GeneralImageWorkingOutputProof|undefined;
 if(bound){const response=await f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'task',intentEpoch:0,program:'def edit(images, context): pass',assets:[source]});expect(response.status).toBe(200);output=(await response.json()).workingOutput;expect(output).toBeDefined();}
 const request=await quality({...context,role:'critic',routing:{route:'critic',reason:'critic'},planAllowed:false,requirements:[{id:'req-1',text:context.goal}],...(output?{workingReview:{outputId:output.outputId,scopeDigest:output.scopeDigest,candidate}}:{})});return{...f,request,output};
}
async function finite(){
 const f=await fixture(),definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Tint',purpose:'Tint source',appliesWhen:'Source is available',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'}},invocation={parameters:[],referenceBindings:[]};
 const invocationDigest=await digestGeneralImageMethodInvocation(invocation),sourceIdentity={originalSha256:'1'.repeat(64),sourcePixelDigest:await digestGeneralImagePixels(source),width:3,height:1,encodedBytes:32,decodeRevision:'general-image-raster-decode-v1' as const};
 const manifest:GeneralImageCollectionManifest={schema:'general-image-collection-v1',collectionId:'collection-quality',members:[{memberId:'member',index:0,kind:'image',source:sourceIdentity,invocation,invocationDigest}],method:{methodId:'method',version:1,contentDigest:await digestGeneralImageMethodDefinition(definition),parentDigest:null,definition,provenance:{model:'fixture',route:'repair'}},goal:context.goal,visualRequirements:[{id:'req-1',text:context.goal}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:1000,imageMicros:0,totalMicros:1000},canaryPolicy:{kind:'first-eligible'}};
 const admission=await f.call('collection/admit',{version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCollectionManifest(manifest)});expect(admission.status).toBe(200);const receipt=await admission.json(),parent={version:GENERAL_IMAGE_PROTOCOL,collectionId:receipt.collectionId,manifestDigest:receipt.manifestDigest,ledgerId:receipt.ledgerId,admissionId:receipt.admissionId,executionEpoch:receipt.executionEpoch};
 const item=await f.call('collection/item',{...parent,memberId:'member',attemptId:'attempt',taskId:'finite-task',source,sourceIdentity,deadlineAt:Date.now()+599000});expect(item.status).toBe(200);const itemReceipt=await item.json();
 const binding={collectionId:parent.collectionId,manifestDigest:parent.manifestDigest,admissionId:parent.admissionId,executionEpoch:parent.executionEpoch,memberId:'member',attemptId:'attempt'};
 const computed=await f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'finite-task',intentEpoch:0,program:definition.artifact.kind==='python'?definition.artifact.program:'',assets:[source],collectionBinding:binding,method:{definition,contentDigest:manifest.method.contentDigest,invocation,invocationDigest}});expect(computed.status).toBe(200);
 const request=await quality({...context,maxModelCostMicros:itemReceipt.budgets.modelMicros,taskId:'finite-task',role:'critic',routing:{route:'expert-critic',reason:'collection-canary'},planAllowed:false,requirements:manifest.visualRequirements,collectionBinding:{...binding,candidatePixelDigest:await digestGeneralImagePixels(candidate)}});return{...f,request};
}
async function finiteCohort(){
 const f=await fixture(),definition:GeneralImageMethodDefinition={schema:'general-image-method-v1',name:'Tint',purpose:'Tint source',appliesWhen:'Source is available',excludes:'',guidance:'',parameters:[],referenceSlots:[],artifact:{kind:'python',program:'def edit(images, context): pass'}},invocation={parameters:[],referenceBindings:[]},contentDigest=await digestGeneralImageMethodDefinition(definition),invocationDigest=await digestGeneralImageMethodInvocation(invocation),method={methodId:'method',version:1,contentDigest,parentDigest:null,definition,provenance:{model:'fixture',route:'repair' as const}};
 const manifest={cohortId:'cohort-quality',items:[{itemId:'item',sourcePixelDigest:await digestGeneralImagePixels(source),width:3,height:1,invocation,invocationDigest}],method,goal:context.goal,visualRequirements:[{id:'req-1',text:context.goal}],sharePreviews:true,shareImageService:false,imageService:null,serviceContextDigest:null,routingPolicy:policy,budgets:{modelMicros:1000,imageMicros:0,totalMicros:1000}},admitted=await f.call('cohort/admit',{version:GENERAL_IMAGE_PROTOCOL,manifest,manifestDigest:await digestGeneralImageCohortManifest(manifest)});expect(admitted.status).toBe(200);const receipt=await admitted.json();
 expect((await f.call('cohort/item',{version:GENERAL_IMAGE_PROTOCOL,...receipt,itemId:'item',taskId:'cohort-task',source})).status).toBe(200);expect((await f.call('experiment',{version:GENERAL_IMAGE_PROTOCOL,taskId:'cohort-task',intentEpoch:0,program:definition.artifact.kind==='python'?definition.artifact.program:'',assets:[source],method:{definition,contentDigest,invocation,invocationDigest}})).status).toBe(200);
 const request=await quality({...context,taskId:'cohort-task',role:'critic',routing:{route:'expert-critic',reason:'cohort-canary'},maxModelCostMicros:cohortChildAllowance(manifest.budgets.modelMicros),planAllowed:false,requirements:manifest.visualRequirements,cohortBinding:{cohortId:manifest.cohortId,itemId:'item',candidatePixelDigest:await digestGeneralImagePixels(candidate)}});return{...f,request};
}
async function rebind(context:GeneralImageQualityReviewContext):Promise<GeneralImageQualityReviewContext>{return{...context,viewSetDigest:await digestGeneralImageQualityViewSet(context)};}

describe('localized quality evidence service admission',()=>{
 it('negotiates only canonical unique known feature lists and strips backend claims from legacy shapes',async()=>{
  const f=await fixture(),status=await f.backend.status(new AbortController().signal);vi.mocked(f.backend.status).mockResolvedValue({...status,qualityEvidence:{version,ready:false},repairInput:{version:repairVersion,ready:false}});
  const plain=await(await f.call('status')).json(),repair=await(await f.call(`status?features=${repairVersion}`)).json(),single=await(await f.call(`status?features=${version}`)).json(),both=await(await f.call(`status?features=${repairVersion},${version}`)).json();expect(plain).not.toHaveProperty('qualityEvidence');expect(plain).not.toHaveProperty('repairInput');expect(repair).not.toHaveProperty('qualityEvidence');expect(single).not.toHaveProperty('repairInput');expect(single.qualityEvidence).toEqual({version,ready:true});expect(both.qualityEvidence).toEqual(single.qualityEvidence);expect(both.repairInput).toEqual(repair.repairInput);
  for(const query of ['',`${version},${repairVersion}`,`${version},${version}`,`${repairVersion},unknown`,`${version}&extra=1`,`${version}&features=${repairVersion}`,`${version},`])expect(await(await f.call(`status?features=${query}`)).json()).toEqual(plain);
 });
 it.each([true,false])('retains valid diagnostic findings with worker-retained identity checks=%s',async bound=>{
  const f=await ordinary(bound),response=await f.call('turn',f.request);expect(response.status).toBe(200);const turn=await response.json();expect(turn.proposal.qualityEvidence).toEqual({version,viewSetDigest:f.request.qualityEvidence!.viewSetDigest,findings:[finding]});expect(!!turn.workingAcceptedReview).toBe(bound);expect(vi.mocked(f.backend.propose).mock.calls.at(-1)![0].qualityEvidence).toEqual(f.request.qualityEvidence);
 });
 it('permits payload-checked host-reported native identities without issuing worker lineage',async()=>{
  const f=await ordinary(false),reported='e'.repeat(64),request={...f.request,browserCompositionEvidence:{kind:'native-adjustment-step' as const,sourceSha256:f.request.qualityEvidence!.sourceSha256,candidateSha256:reported,editable:true as const},qualityEvidence:await rebind({...f.request.qualityEvidence!,candidateSha256:reported})};const response=await f.call('turn',request);expect(response.status).toBe(200);const turn=await response.json();expect(turn.proposal.qualityEvidence).toBeDefined();expect(turn).not.toHaveProperty('workingAcceptedReview');expect(turn).not.toHaveProperty('workingRepairReview');
 });
 it.each(['source','candidate','review-unit','preview-bytes','view-digest'] as const)('refuses forged private working evidence before paid review (%s)',async forged=>{
  const f=await ordinary(),calls=vi.mocked(f.backend.propose).mock.calls.length;let request=f.request;
  if(forged==='source'||forged==='candidate'||forged==='review-unit')request={...request,qualityEvidence:await rebind({...request.qualityEvidence!,...(forged==='source'?{sourceSha256:'e'.repeat(64)}:forged==='candidate'?{candidateSha256:'e'.repeat(64)}:{reviewUnitId:'invented'})})};
  if(forged==='preview-bytes')request=await quality(request,[request.previews[0]!,await createGeneralImagePreview(source,'candidate','candidate')]);
  if(forged==='view-digest')request={...request,qualityEvidence:{...request.qualityEvidence!,viewSetDigest:'e'.repeat(64)}};
  expect((await f.call('turn',request)).status).toBe(409);expect(f.backend.propose).toHaveBeenCalledTimes(calls);
 });
 it.each(['bytes','known-source','unit','witness'] as const)('rejects contradictory host-reported payloads without upgrading them to worker proof (%s)',async forged=>{
  const f=await ordinary(forged==='known-source'),calls=vi.mocked(f.backend.propose).mock.calls.length,{workingReview:_binding,...unbound}=f.request;let request:GeneralImageModelRequest=unbound;
  if(forged==='bytes')request={...request,previews:[request.previews[1]!,request.previews[0]!]};
  if(forged==='known-source')request={...request,qualityEvidence:await rebind({...request.qualityEvidence!,sourceSha256:'e'.repeat(64)})};
  if(forged==='unit')request={...request,qualityEvidence:await rebind({...request.qualityEvidence!,reviewUnitId:'invented'})};
  if(forged==='witness')request={...request,browserCompositionEvidence:{kind:'native-adjustment-step',sourceSha256:'e'.repeat(64),candidateSha256:'e'.repeat(64),editable:true}};
  expect([400,409]).toContain((await f.call('turn',request)).status);expect(f.backend.propose).toHaveBeenCalledTimes(calls);
 });
 it.each(['digest','requirement','view','missing','unsolicited'] as const)('refuses invalid or unsolicited localized result evidence (%s)',async invalid=>{
  const f=await ordinary(),request=invalid==='unsolicited'?(({qualityEvidence:_evidence,...legacy})=>legacy)(f.request):f.request;
  vi.mocked(f.backend.propose).mockImplementationOnce(async actual=>{const proposal=critique(actual);if(proposal.kind!=='critique')throw Error('Critique unavailable.');const evidence={version,viewSetDigest:invalid==='digest'?'e'.repeat(64):f.request.qualityEvidence!.viewSetDigest,findings:[{...finding,...(invalid==='requirement'?{requirementId:'unknown'}:{}),...(invalid==='view'?{viewIds:['source-full','missing']}:{})}]};const {qualityEvidence:_evidence,...without}=proposal;return result(actual,invalid==='missing'?without:{...proposal,qualityEvidence:evidence});});expect((await f.call('turn',request)).status).toBe(502);
 });
 it.each(['outside-finding','altered-descriptor'] as const)('binds crop descriptors and bounds findings to actual matched crops (%s)',async invalid=>{
  const f=await ordinary(),rect={x:1,y:0,width:1,height:1};let request=await quality(f.request,[...f.request.previews,await createGeneralImagePreviewCrop(source,'source','source',rect),await createGeneralImagePreviewCrop(candidate,'candidate','candidate',rect)]);
  if(invalid==='altered-descriptor')request={...request,qualityEvidence:await rebind({...request.qualityEvidence!,views:request.qualityEvidence!.views.map(view=>view.kind==='native-detail'?{...view,sourceRect:{...rect,x:0}}:view)})};
  else vi.mocked(f.backend.propose).mockImplementationOnce(async actual=>result(actual,{kind:'critique',verdict:'accept',summary:'Tint checked',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[],qualityEvidence:{version,viewSetDigest:request.qualityEvidence!.viewSetDigest,findings:[{...finding,viewIds:['source-detail','candidate-detail']}]}}));
  const calls=vi.mocked(f.backend.propose).mock.calls.length;expect((await f.call('turn',request)).status).toBe(invalid==='outside-finding'?502:409);expect(f.backend.propose).toHaveBeenCalledTimes(calls+Number(invalid==='outside-finding'));
 });
 it('refuses a rehashed host preview whose PNG header contradicts its declared dimensions',async()=>{
  const f=await ordinary(false),small=await createGeneralImagePreview(encodeGeneralImagePixels(1,1,Uint8Array.from([1,2,3,255]))!,'source','source'),previews=[{...f.request.previews[0]!,dataUrl:small.dataUrl},f.request.previews[1]!];const views=[{...f.request.qualityEvidence!.views[0]!,previewSha256:await digestGeneralImageQualityPreview(previews[0]!)},f.request.qualityEvidence!.views[1]!],request={...f.request,previews,qualityEvidence:await rebind({...f.request.qualityEvidence!,views})},calls=vi.mocked(f.backend.propose).mock.calls.length;expect((await f.call('turn',request)).status).toBe(409);expect(f.backend.propose).toHaveBeenCalledTimes(calls);
 });
 it('does not promote sheet-triage descriptors into accepted individual-image coverage',async()=>{
  const f=await ordinary(),qualityEvidence=await createGeneralImageQualityReviewContext(f.request.qualityEvidence!,f.request.previews,[{viewId:'source-full',previewIndex:0,kind:'sheet-triage'},{viewId:'candidate-full',previewIndex:1,kind:'sheet-triage'}]);expect(qualityEvidence).not.toBeNull();vi.mocked(f.backend.propose).mockImplementationOnce(async actual=>result(actual,{kind:'critique',verdict:'accept',summary:'Unsupported sheet acceptance',issues:[],metRequirementIds:['req-1'],unmetRequirementIds:[],qualityEvidence:{version,viewSetDigest:qualityEvidence!.viewSetDigest,findings:[]}}));expect((await f.call('turn',{...f.request,qualityEvidence})).status).toBe(502);
 });
 it.each(['valid','identity','submitted-preview','canonical-preview','stripped-context'] as const)('checks finite private pixels before and after broker reconstruction (%s)',async variant=>{
  const f=await finite();let request=f.request;
  if(variant==='identity')request={...request,qualityEvidence:await rebind({...request.qualityEvidence!,candidateSha256:'e'.repeat(64)})};
  if(variant==='submitted-preview')request=await quality(request,[request.previews[0]!,await createGeneralImagePreview(source,'candidate','candidate')]);
  if(variant==='canonical-preview'||variant==='stripped-context'){const original=GeneralImageCollectionBroker.prototype.criticRequest;vi.spyOn(GeneralImageCollectionBroker.prototype,'criticRequest').mockImplementation(async function(this:GeneralImageCollectionBroker,...args){const rewritten=await original.apply(this,args);if(!rewritten)return null;if(variant==='stripped-context'){const{qualityEvidence:_context,...legacy}=rewritten;return legacy;}return{...rewritten,previews:[rewritten.previews[0]!,await createGeneralImagePreview(source,'candidate','candidate')]};});}
  const response=await f.call('turn',request);expect(response.status,JSON.stringify(await response.clone().json())).toBe(variant==='valid'?200:409);expect(f.backend.propose).toHaveBeenCalledTimes(variant==='valid'?1:0);
 });
 it.each([false,true])('binds cohort quality to its privately retained candidate (tamper=%s)',async tamper=>{
  const f=await finiteCohort(),request=tamper?{...f.request,qualityEvidence:await rebind({...f.request.qualityEvidence!,candidateSha256:'e'.repeat(64)})}:f.request,response=await f.call('turn',request);expect(response.status,JSON.stringify(await response.clone().json())).toBe(tamper?409:200);expect(f.backend.propose).toHaveBeenCalledTimes(tamper?0:1);
 });
 it('refuses a canonical working-review rewrite that drops the negotiated context',async()=>{
  const f=await ordinary(),prepare=WorkingInputRegistry.prototype.prepareReview;vi.spyOn(WorkingInputRegistry.prototype,'prepareReview').mockImplementation(async function(this:WorkingInputRegistry,...args){const checked=await prepare.apply(this,args);if(!checked)return null;const {qualityEvidence:_context,...request}=checked.request;return{...checked,request};});const calls=vi.mocked(f.backend.propose).mock.calls.length;expect((await f.call('turn',f.request)).status).toBe(409);expect(f.backend.propose).toHaveBeenCalledTimes(calls);
 });
 it('Stop prevents late canonical quality admission and leaves the paid critic undispatched',async()=>{
  const f=await ordinary();let entered!:()=>void,release!:()=>void,revoked!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;}),stopped=new Promise<void>(resolve=>{revoked=resolve;});const prepare=WorkingInputRegistry.prototype.prepareReview,revoke=WorkingInputRegistry.prototype.revoke;vi.spyOn(WorkingInputRegistry.prototype,'prepareReview').mockImplementation(async function(this:WorkingInputRegistry,...args){const value=await prepare.apply(this,args);entered();await gate;return value;});vi.spyOn(WorkingInputRegistry.prototype,'revoke').mockImplementation(function(this:WorkingInputRegistry){revoke.call(this);revoked();});const calls=vi.mocked(f.backend.propose).mock.calls.length,pending=f.call('turn',f.request);await started;const cancel=f.call('cancel',{taskId:'task'});await stopped;release();expect((await pending).status).toBe(409);expect((await cancel).status).toBe(200);expect(f.backend.propose).toHaveBeenCalledTimes(calls);
 });
});
