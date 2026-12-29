import { runWorkerRaster } from './computePool';
import type { GeneralImageImageReceipt } from '@/lib/automation/generalImage/types';
import { createGeneralImageMethodReferenceWitnessFromCollection, digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION, type GeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { parseGeneralImageCollectionExecuteRequest } from '@/lib/automation/generalImage/collection/collectionExecuteProtocol';
import type { GeneralImageCollectionExecuteRequest } from '@/lib/automation/generalImage/collection/collectionExecuteTypes';
import { CollectionReferenceRegistry, type CollectionReferenceInputs } from './collectionReferenceRegistry';
import { digestGeneralImageCollectionReferenceSet, matchesGeneralImageCollectionReferenceInvocation, projectGeneralImageCollectionReferenceWitness } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, type GeneralImageCollectionReferenceRegistrationRequest, type GeneralImageCollectionReferenceRegistrationReceipt } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from '@/lib/automation/generalImage/protocol';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { isRecord } from '@/lib/guards';
import { digestGeneralImageCollectionSampleDecision } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import type { GeneralImageCollectionSampleBackend } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { digestGeneralImageCollectionSelectionPolicy, digestGeneralImageCollectionSelectionInput, projectGeneralImageCollectionSelectionModelRequest } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, type GeneralImageCollectionSelectionRequest, type GeneralImageCollectionSelectionState, type GeneralImageCollectionSelectionSettlement } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { collectionSelectionReason } from './collectionSelectionCopy';
import { boundCollectionSelectionModelResult, observedCollectionSelectionCost, verifyCollectionSelectionSheet } from './collectionSelection';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { CollectionRepairVariants } from './collectionRepair';
import { collectionAttemptBudget, supportsGeneralImageCollectionSampleTrialBudget } from '@/lib/automation/generalImage/collection/collectionRepairBudget';
import { deriveGeneralImageCollectionRepairNegative, digestGeneralImageCollectionRepairNegative, parseGeneralImageCollectionRepairProposal, summarizeGeneralImageCollectionRepairVariant, parseGeneralImageCollectionRepairVariantReceipt, verifyGeneralImageCollectionRepairProof, projectGeneralImageCollectionRepairModelRequest } from '@/lib/automation/generalImage/collection/collectionRepairProtocol';
import { GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA, type GeneralImageCollectionRepairNegative, type GeneralImageCollectionRepairVariantReceipt, type GeneralImageCollectionRepairTrace, type GeneralImageCollectionRepairProposeRequest, type GeneralImageCollectionRepairProposeResult, type GeneralImageCollectionRepairExecuteRequest, type GeneralImageCollectionRepairModelRequest, type GeneralImageCollectionRepairModelResult, type GeneralImageCollectionRepairDeclineReason } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import { measureGeneralImageRegion } from '@/lib/automation/generalImage/regionMeasurement';
import { summarizeGeneralImageMethodRegionPreparation, matchesGeneralImageMethodRegionPreparationCapability, matchesGeneralImageMethodPreparedReferenceCapability, parseGeneralImageMethodPreparedReferenceCapability, parseGeneralImageMethodRegionPreparationReceipt } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { digestGeneralImageCollectionReviewReceipt, digestGeneralImageCollectionVisualRequirements, verifyGeneralImageCollectionAdmission } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionAdmission, GeneralImageCollectionBudgets, GeneralImageCollectionContinue, GeneralImageCollectionExecutionBinding, GeneralImageCollectionImageMember, GeneralImageCollectionItemAdmission, GeneralImageCollectionItemReceipt, GeneralImageCollectionItemResultRequest, GeneralImageCollectionItemResultReceipt, GeneralImageCollectionManifest, GeneralImageCollectionParentRequest, GeneralImageCollectionReceipt, GeneralImageCollectionResume, GeneralImageCollectionRetireRequest, GeneralImageCollectionRetireReceipt, GeneralImageCollectionResultIdentity } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageServiceRequest, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GeneralImageChildCapacity } from './childCapacity';
import { methodRegionPreparationOverlay } from './methodRegionPreparation';
import { collectionJournalCapacityForMembers, type CollectionJournal, type CollectionJournalEvent } from './collectionJournal';

const unique=()=>`collection_${randomBytes(16).toString('hex')}`;
const live=(signal:AbortSignal)=>{if(signal.aborted)throw new DOMException('Cancelled.','AbortError');};
type AdmissionEvent=Extract<CollectionJournalEvent,{kind:'admission'}>;
type AttemptEvent=Extract<CollectionJournalEvent,{kind:'attempt'}>;
type TerminalEvent=Extract<CollectionJournalEvent,{kind:'terminal'}>;
interface AttemptLedger { imageSettled?: boolean; admission:AttemptEvent; model:number; image:number; terminal:TerminalEvent|null; retired:boolean }
type SelectionStartEvent=Extract<CollectionJournalEvent,{kind:'selection-start'}>;
type SelectionSettlementEvent=Extract<CollectionJournalEvent,{kind:'selection-settlement'}>;
type SelectionChoiceEvent=Extract<CollectionJournalEvent,{kind:'selection-choice'}>;
interface Ledger { imageBlocked:boolean; selectionStart:SelectionStartEvent|null; selectionDispatched:boolean; selectionSettlement:SelectionSettlementEvent|null; selectionChoice:SelectionChoiceEvent|null; admission:AdmissionEvent; revision:number; epoch:number; stopped:boolean; continued:boolean; attempts:Map<string,AttemptLedger> }
interface RepairState { phase:'original-negative'|'proposing-repair'|'deciding-repair'|'variant-issued'|'repair-executing'|'repair-reviewing'|'declined'; negative:GeneralImageCollectionRepairNegative; negativeDigest:string; repairId:string|null; variants:CollectionRepairVariants; variant:GeneralImageCollectionRepairVariantReceipt|null; declineReason?:GeneralImageCollectionRepairDeclineReason; declineReceipt?:GeneralImageCollectionRepairModelResult['receipt']|null }
interface ParentSelection { state:'pending'|'selecting'|'selected'|'blocked'; readonly selectionPolicyDigest:string; readonly inputDigest:string; readonly controller:AbortController; readonly expires:number; selectionId:string|null; blockedReason:Extract<GeneralImageCollectionSelectionState,{state:'blocked'}>['reason']|null }
export interface CollectionSelectionHandle { readonly session:Session; readonly selection:ParentSelection; readonly selectionId:string; readonly signal:AbortSignal; readonly expires:number; readonly routingPolicy:GeneralImageCollectionManifest['routingPolicy'] }
interface ParentReference { readonly registry:CollectionReferenceRegistry; readonly digest:string; readonly controller:AbortController; attempted:boolean; receipt:GeneralImageCollectionReferenceRegistrationReceipt|null }
export interface CollectionReferenceRegistrationHandle { readonly signal:AbortSignal; readonly session:Session; readonly reference:ParentReference }
interface Session { readonly dispatch:AbortController; preparedReferenceCapability:GeneralImageMethodPreparedReferenceCapability|null; reference:ParentReference|null; selection:ParentSelection|null; manifest:GeneralImageCollectionManifest; digest:string; admissionId:string; epoch:number; authorized:Set<string>; criteriaDigest:string; revoked:boolean; blocked:boolean }
export interface CollectionChild {
  readonly taskId:string; readonly member:GeneralImageCollectionImageMember; readonly binding:GeneralImageCollectionExecutionBinding;
  readonly session:Session; readonly deadlineAt:number; readonly releaseCapacity:()=>void; readonly isCanary:boolean;
  source:GeneralImageAsset|null; candidate:GeneralImagePixels|null; candidateDigest:string|null; candidatePngDigest:string|null;
  preparation:GeneralImageMethodRegionPreparationResult|null; state:'admitted'|'preparing'|'prepared'|'executing'|'reviewing'|'terminal';
  repair:RepairState|null; modelCalls:number; phaseModelCalls:number;
  terminal:boolean; executing:boolean; executed:boolean; uncertain:boolean; expertCalls:number; expertFollowupAllowed:boolean;
  accepted:boolean; conclusive:boolean; reviewReceiptId:string|null; settled:GeneralImageCollectionItemResultReceipt|null;
}
export interface CollectionReservation { readonly child:CollectionChild; readonly category:'model'|'image'; readonly amountMicros:number; readonly reservationId: string }

/** A durable collection ledger admits each collection's finite children. */
export class GeneralImageCollectionBroker {
  private readonly ledgers=new Map<string,Ledger>();
  private readonly sessions=new Map<string,Session>();
  private readonly children=new Map<string,CollectionChild>();
  private readonly tasks=new Set<string>();
  private readonly attemptedIds=new Set<string>();
  private readonly settledReceipts=new Map<string,GeneralImageCollectionItemResultReceipt>();
  private readonly retired=new Map<string,GeneralImageCollectionRetireReceipt>();
  private readonly referenceHandles=new WeakSet<CollectionReferenceRegistrationHandle>();
  private readonly referenceOperations=new Map<Promise<unknown>,Session>();
  private readonly selectionHandles=new WeakSet<CollectionSelectionHandle>();
  private readonly selectingHandles=new WeakSet<CollectionSelectionHandle>();
  private readonly selectionOperations=new Map<Promise<unknown>,Session>();
  private cursor=0;
  private gate:Promise<void>=Promise.resolve();
  private healthy=true;
  constructor(private readonly journal:CollectionJournal,private readonly capacity:GeneralImageChildCapacity) {this.refresh();}
  get ready():boolean{return this.healthy;}
  get full():boolean{return this.healthy&&this.journal.isFull?.()===true;}
  /** Sets this run admitted that nobody stopped: a paused or finished one counts too, since it can still be continued. */
  get openSets():number{return[...this.sessions.values()].filter(session=>!session.revoked).length;}
  private refresh():void {
    const events=this.journal.eventsSince(this.cursor);this.cursor+=events.length;
    for(const event of events) {
      if(event.kind==='admission'){this.ledgers.set(event.collectionId,{imageBlocked:false,selectionStart:null,selectionDispatched:false,selectionSettlement:null,selectionChoice:null,admission:event,revision:1,epoch:0,stopped:true,continued:false,attempts:new Map()});continue;}
      const ledger=this.ledgers.get(event.collectionId);if(!ledger)throw new Error('Collection ledger unavailable.');ledger.revision++;
      if(event.kind==='epoch'){ledger.epoch=event.executionEpoch;ledger.stopped=false;}
      else if(event.kind==='stop')ledger.stopped=true;
      else if(event.kind==='continue')ledger.continued=true;
      else if(event.kind==='selection-start')ledger.selectionStart=event;
      else if(event.kind==='selection-dispatch')ledger.selectionDispatched=true;
      else if(event.kind==='selection-settlement')ledger.selectionSettlement=event;
      else if(event.kind==='selection-choice')ledger.selectionChoice=event;
      else if(event.kind==='attempt'){ledger.attempts.set(event.memberId,{admission:event,model:0,image:0,terminal:null,retired:false});this.tasks.add(event.taskId);this.attemptedIds.add(event.attemptId);}
      else {const attempt=[...ledger.attempts.values()].find(item=>item.admission.attemptId===event.attemptId);if(!attempt)throw new Error('Collection attempt unavailable.');if(event.kind==='charge')attempt[event.category]+=event.amountMicros;else if(event.kind==='image-settlement'||event.kind==='image-overage'){attempt.image=event.receipt.chargedMicros;attempt.imageSettled=true;ledger.imageBlocked ||= event.receipt.chargedMicros>event.receipt.reservedMicros!;if(event.kind==='image-overage'&&attempt.terminal)attempt.terminal={...attempt.terminal,retainedImageMicros:Math.max(attempt.terminal.retainedImageMicros,event.receipt.chargedMicros)};}else if(event.kind==='terminal'){attempt.terminal=event;ledger.imageBlocked ||= event.retainedImageMicros>attempt.admission.heldImageMicros}else if(event.kind==='retire')attempt.retired=true;}
    }
  }
  private async exclusive<T>(fn:()=>Promise<T>):Promise<T>{const before=this.gate;let release!:()=>void;this.gate=new Promise(resolve=>{release=resolve;});await before;try{return await fn();}finally{release();}}
  private async record(event:CollectionJournalEvent):Promise<void>{try{await this.journal.record(event);this.refresh();}catch{this.healthy=false;for(const session of this.sessions.values()){session.revoked=true;session.selection?.controller.abort();session.reference?.controller.abort();session.reference?.registry.close();}throw new Error('Collection journal unavailable.');}}
  private retained(ledger:Ledger):GeneralImageCollectionBudgets {
    let modelMicros=ledger.selectionSettlement?.retainedMicros??ledger.selectionStart?.heldMicros??0,imageMicros=0;
    for(const attempt of ledger.attempts.values()){modelMicros+=attempt.terminal?.retainedModelMicros??Math.max(attempt.model,attempt.admission.heldModelMicros);imageMicros+=attempt.terminal?.retainedImageMicros??(attempt.imageSettled?attempt.image:Math.max(attempt.image,attempt.admission.heldImageMicros));}
    return{modelMicros,imageMicros,totalMicros:modelMicros+imageMicros};
  }
  private canary(ledger:Ledger):string|null{return ledger.admission.canaryMemberId??ledger.selectionChoice?.chosenMemberId??null;}
  private selectionState(session:Session,ledger:Ledger):GeneralImageCollectionSelectionState|null {
    const state=session.selection;if(!state)return null;
    const start=ledger.selectionStart,settlement=ledger.selectionSettlement,choice=ledger.selectionChoice;
    if(start&&settlement?.conclusive&&settlement.modelReceipt&&choice) {
      const evidence:GeneralImageCollectionSelectionSettlement={schema:GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA,collectionId:session.manifest.collectionId,manifestDigest:session.digest,ledgerId:ledger.admission.ledgerId,admissionId:start.admissionId,executionEpoch:start.executionEpoch,selectionId:start.selectionId,selectionPolicyDigest:start.selectionPolicyDigest,sheetDigest:start.sheetDigest,inputDigest:start.inputDigest,routingPolicyId:start.routingPolicyId,model:start.model,reservedMicros:start.heldMicros,retainedMicros:settlement.retainedMicros,chosenIndex:choice.chosenIndex,chosenMemberId:choice.chosenMemberId,selectionKind:choice.selectionKind,fallbackReason:choice.fallbackReason,decisionDigest:settlement.decisionDigest,reason:choice.reason,modelReceipt:structuredClone(settlement.modelReceipt)};
      return{state:'selected',settlement:evidence};
    }
    const accountedUncertain=settlement?.reason==='decision-uncertain'&&settlement.modelReceipt?.usage!==null&&settlement.modelReceipt!==null&&settlement.decisionDigest!==null;
    if(state.state==='blocked')return{state:'blocked',reason:settlement?.reason??state.blockedReason??'stopped',reservation:{selectionId:start?.selectionId??state.selectionId!,selectionPolicyDigest:state.selectionPolicyDigest,sheetDigest:session.manifest.canaryPolicy.kind==='sample-trial'?session.manifest.canaryPolicy.sheetDigest:'',inputDigest:state.inputDigest,reservedMicros:start?.heldMicros??0,retainedMicros:settlement?.retainedMicros??start?.heldMicros??0,dispatch:ledger.selectionDispatched?accountedUncertain?'dispatched':'unknown':'not-dispatched',modelReceipt:settlement?.modelReceipt?structuredClone(settlement.modelReceipt):null,decisionDigest:settlement?.decisionDigest??null}};
    return{state:'pending'};
  }
  private receipt(session:Session):GeneralImageCollectionReceipt {
    const ledger=this.ledgers.get(session.manifest.collectionId)!,selection=this.selectionState(session,ledger),pending=selection&&selection.state!=='selected';
    return{collectionId:session.manifest.collectionId,manifestDigest:session.digest,ledgerId:ledger.admission.ledgerId,admissionId:session.admissionId,executionEpoch:session.epoch,ledgerRevision:ledger.revision,retained:this.retained(ledger),authorizedMemberIds:pending?[]:[...session.authorized],canaryMemberId:pending?null:this.canary(ledger),continued:pending?false:ledger.continued,stopped:session.revoked||ledger.stopped||!!selection&&session.blocked,...(selection?{selection}:{})};
  }
  private parent(request:GeneralImageCollectionParentRequest):Session|null {const session=this.sessions.get(request.collectionId),ledger=this.ledgers.get(request.collectionId);return session && ledger && !session.revoked && !ledger.stopped && session.digest===request.manifestDigest && ledger.admission.ledgerId===request.ledgerId && session.admissionId===request.admissionId && session.epoch===request.executionEpoch ? session:null;}
  policy(request:GeneralImageCollectionParentRequest):GeneralImageCollectionManifest['routingPolicy']|null{const session=this.parent(request);return session&&(!session.selection||!session.blocked&&session.selection.state==='selected')?session.manifest.routingPolicy:null;}
  snapshotReceipt(request:GeneralImageCollectionParentRequest):GeneralImageCollectionReceipt|null{const session=this.sessions.get(request.collectionId),ledger=this.ledgers.get(request.collectionId);return session&&ledger&&session.digest===request.manifestDigest&&session.admissionId===request.admissionId&&session.epoch===request.executionEpoch&&ledger.admission.ledgerId===request.ledgerId?this.receipt(session):null;}
  async retireTask(taskId:string,signal:AbortSignal):Promise<void>{const child=this.children.get(taskId);if(child?.terminal)await this.retire({version:'general-image-v13',collectionBinding:child.binding,taskId},signal);}
  hasTask(taskId:string):boolean{return this.tasks.has(taskId);}
  child(taskId:string):CollectionChild|null {const child=this.children.get(taskId);return child&&!child.session.revoked?child:null;}
  binding(child:CollectionChild):GeneralImageCollectionExecutionBinding{return child.binding;}
  current(child:CollectionChild):boolean{return this.children.get(child.taskId)===child&&!child.session.revoked&&!child.session.blocked&&Date.now()<child.deadlineAt;}
  private validStatus(manifest:GeneralImageCollectionManifest,status:GeneralImageWorkerStatus):boolean {
    const definition=manifest.method.definition,preparedReference=definition.schema==='general-image-method-v4';
    return(!manifest.sharedReference||manifest.numericRepair===undefined&&(definition.schema==='general-image-method-v1'||preparedReference)&&definition.artifact.kind==='python'&&status.collectionReference?.ready===true&&status.collectionReference.version===GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA&&status.collectionReference.executionRevision===GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION)
      &&(!preparedReference||!!manifest.sharedReference&&matchesGeneralImageMethodPreparedReferenceCapability(definition,status.methodPreparedReference))
      &&status.providerReady&&status.model===manifest.routingPolicy.routine.model&&status.provider===manifest.routingPolicy.plannerProvider&&same(status.modelRouting,manifest.routingPolicy)&&(!manifest.imageService||same(status.imageService,manifest.imageService))&&(definition.schema!=='general-image-method-v3'||matchesGeneralImageMethodRegionPreparationCapability(definition,status.methodRegionPreparation));
  }
  async admit(request:GeneralImageCollectionAdmission,status:GeneralImageWorkerStatus,signal:AbortSignal):Promise<GeneralImageCollectionReceipt|null>{
    if(!await verifyGeneralImageCollectionAdmission(request)||!this.validStatus(request.manifest,status))return null;live(signal);
    const canary=request.manifest.members.find((member):member is GeneralImageCollectionImageMember=>member.kind==='image');if(!canary)return null;
    if(request.manifest.canaryPolicy.kind==='sample-trial'&&(!status.collectionSelection?.ready||status.collectionSelection.version!==GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA||!supportsGeneralImageCollectionSampleTrialBudget(request.manifest)))return null;
    const criteriaDigest=await digestGeneralImageCollectionVisualRequirements(request.manifest.visualRequirements),referenceSetDigest=request.manifest.sharedReference?await digestGeneralImageCollectionReferenceSet(request.manifest.sharedReference):null;live(signal);
    return await this.exclusive(async()=>{live(signal);if(!this.healthy||this.ledgers.has(request.manifest.collectionId))return null;await this.journal.reserveCapacity(request.manifest.collectionId,request.manifest.members.length);live(signal);const capacity=collectionJournalCapacityForMembers(request.manifest.members.length),ledgerId=unique();await this.record({eventId:unique(),kind:'admission',collectionId:request.manifest.collectionId,ledgerId,manifestDigest:request.manifestDigest,memberCount:request.manifest.members.length,...request.manifest.budgets,canaryMemberId:request.manifest.canaryPolicy.kind==='sample-trial'?null:canary.memberId,reservedEvents:capacity.events,reservedBytes:capacity.bytes,...(referenceSetDigest?{referenceSetDigest}:{})});live(signal);return await this.issueEpoch(request.manifest,request.manifestDigest,request.manifest.members.filter(member=>member.kind==='image').map(member=>member.memberId),criteriaDigest,signal,parseGeneralImageMethodPreparedReferenceCapability(status.methodPreparedReference));});
  }
  private async issueEpoch(manifest:GeneralImageCollectionManifest,digest:string,memberIds:readonly string[],criteriaDigest:string,signal:AbortSignal,preparedReferenceCapability:GeneralImageMethodPreparedReferenceCapability|null=null):Promise<GeneralImageCollectionReceipt>{
    const ledger=this.ledgers.get(manifest.collectionId)!,epoch=ledger.epoch+1,admissionId=unique();
    const authorizedMemberIdsDigest=await sha256Text(canonicalStableJson(memberIds,{maxDepth:2,maxNodes:1000,maxStringCodeUnits:50000,maxUtf8Bytes:60000}),{domain:'general-image-collection-epoch-members-v1'});live(signal);
    await this.record({eventId:unique(),kind:'epoch',collectionId:manifest.collectionId,executionEpoch:epoch,admissionId,authorizedMemberIdsDigest});
    if(signal.aborted){await this.record({eventId:unique(),kind:'stop',collectionId:manifest.collectionId,executionEpoch:epoch});live(signal);}
    const selection:ParentSelection|null=manifest.canaryPolicy.kind==='sample-trial'?{state:ledger.selectionChoice?'selected':'pending',selectionPolicyDigest:await digestGeneralImageCollectionSelectionPolicy(manifest.canaryPolicy),inputDigest:await digestGeneralImageCollectionSelectionInput(manifest),controller:new AbortController(),expires:Date.now()+GENERAL_IMAGE_LIMITS.taskTimeoutMs,selectionId:null,blockedReason:null}:null;
    if(signal.aborted){if(!ledger.stopped)await this.record({eventId:unique(),kind:'stop',collectionId:manifest.collectionId,executionEpoch:epoch});live(signal);}
    const session:Session={dispatch:new AbortController(),preparedReferenceCapability:preparedReferenceCapability?structuredClone(preparedReferenceCapability):null,reference:null,selection,manifest:structuredClone(manifest),digest,admissionId,epoch,authorized:new Set(selection&&selection.state!=='selected'?[]:memberIds),criteriaDigest,revoked:false,blocked:ledger.imageBlocked};const old=this.sessions.get(manifest.collectionId);old?.reference?.controller.abort();old?.reference?.registry.close();this.sessions.set(manifest.collectionId,session);
    if(manifest.sharedReference){const parent:GeneralImageCollectionParentRequest={version:'general-image-v13',collectionId:manifest.collectionId,manifestDigest:digest,ledgerId:ledger.admission.ledgerId,admissionId,executionEpoch:epoch},referenceSetDigest=ledger.admission.referenceSetDigest;if(!referenceSetDigest)throw new Error('Collection reference ledger mismatch.');session.reference={digest:referenceSetDigest,controller:new AbortController(),attempted:false,receipt:null,registry:new CollectionReferenceRegistry({parent,referencePolicy:manifest.sharedReference,referenceSetDigest,isCurrent:request=>this.parent(request)===session&&!session.blocked})};}
    return this.receipt(session);
  }
  /** Resume treats the supplied revision as a last-observed floor; latest durable attempts and charges stay authoritative. */
  async resume(request:GeneralImageCollectionResume,status:GeneralImageWorkerStatus,signal:AbortSignal):Promise<GeneralImageCollectionReceipt|null>{
    if(!await verifyGeneralImageCollectionAdmission({version:request.version,manifest:request.manifest,manifestDigest:request.manifestDigest})||!this.validStatus(request.manifest,status))return null;live(signal);const criteriaDigest=await digestGeneralImageCollectionVisualRequirements(request.manifest.visualRequirements);live(signal);
    return await this.exclusive(async()=>{live(signal);const ledger=this.ledgers.get(request.manifest.collectionId),old=this.sessions.get(request.manifest.collectionId);if(!ledger||ledger.imageBlocked||request.manifest.canaryPolicy.kind==='sample-trial'&&!ledger.selectionChoice||old&&!old.revoked||ledger.admission.manifestDigest!==request.manifestDigest||ledger.admission.ledgerId!==request.ledgerId||ledger.epoch!==request.expectedExecutionEpoch||request.expectedLedgerRevision<1||request.expectedLedgerRevision>ledger.revision||!ledger.stopped||request.memberIds.some(id=>ledger.attempts.has(id)||!request.manifest.members.some(member=>member.memberId===id&&member.kind==='image')))return null;return await this.issueEpoch(request.manifest,request.manifestDigest,request.memberIds,criteriaDigest,signal,parseGeneralImageMethodPreparedReferenceCapability(status.methodPreparedReference));});
  }
  /** The synchronous transition prevents duplicate selection while the shared model queue is occupied. */
  beginTrial(request:GeneralImageCollectionSelectionRequest):CollectionSelectionHandle|null {
    const session=this.parent(request),selection=session?.selection,ledger=this.ledgers.get(request.collectionId);
    if(!session||!selection||!ledger||session.blocked||selection.state!=='pending'||ledger.selectionStart||ledger.attempts.size||request.selectionPolicyDigest!==selection.selectionPolicyDigest||session.manifest.canaryPolicy.kind!=='sample-trial'||request.sheetDigest!==session.manifest.canaryPolicy.sheetDigest||Date.now()>=selection.expires)return null;
    selection.state='selecting';selection.selectionId=unique();
    const handle:CollectionSelectionHandle={session,selection,selectionId:selection.selectionId,signal:selection.controller.signal,expires:selection.expires,routingPolicy:session.manifest.routingPolicy};this.selectionHandles.add(handle);return handle;
  }
  selectTrial(handle:CollectionSelectionHandle,request:GeneralImageCollectionSelectionRequest,backend:Partial<GeneralImageCollectionSampleBackend>,signal:AbortSignal,currentPolicy:()=>Promise<boolean>):Promise<GeneralImageCollectionReceipt> {
    if(!this.selectionHandles.has(handle)||this.selectingHandles.has(handle))return Promise.reject(new Error('Collection selection unavailable.'));
    this.selectingHandles.add(handle);
    const operation=this.runTrial(handle,request,backend,signal,currentPolicy);this.selectionOperations.set(operation,handle.session);
    void operation.then(()=>this.selectionOperations.delete(operation),()=>this.selectionOperations.delete(operation));return operation;
  }
  /** Selection charges the original parent before dispatch and never creates an executable child grant. */
  private async runTrial(handle:CollectionSelectionHandle,request:GeneralImageCollectionSelectionRequest,backend:Partial<GeneralImageCollectionSampleBackend>,signal:AbortSignal,currentPolicy:()=>Promise<boolean>):Promise<GeneralImageCollectionReceipt> {
    const {session,selection,selectionId}=handle,manifest=session.manifest,policy=manifest.canaryPolicy,ledger=this.ledgers.get(manifest.collectionId)!;
    if(policy.kind!=='sample-trial')throw new Error('Collection sample policy unavailable.');
    const callSignal=AbortSignal.any([signal,handle.signal,AbortSignal.timeout(Math.max(1,handle.expires-Date.now()))]);
    const active=()=>this.selectionHandles.has(handle)&&selection.state==='selecting'&&!session.revoked&&!session.blocked&&!callSignal.aborted&&!ledger.stopped&&Date.now()<handle.expires;
    let dispatched=false,observed=policy.modelCeilingMicros,modelReceipt:SelectionSettlementEvent['modelReceipt']=null,decisionDigest:string|null=null;
    const accountedReceipt=(raw:unknown)=>{const receipt=parseGeneralImageModelReceipt(raw);return receipt?.usage&&receipt.taskId===selectionId&&receipt.intentEpoch===0&&receipt.policyId===policy.routingPolicyId&&receipt.route==='routine'&&receipt.model===policy.model&&receipt.reservedMicros===policy.modelCeilingMicros?receipt:null;};
    const retainObserved=(raw:unknown)=>{if(dispatched)observed=Math.max(observed,observedCollectionSelectionCost(raw,manifest,selectionId)??policy.modelCeilingMicros);};
    const start=async(heldMicros:number)=>{await this.record({eventId:unique(),kind:'selection-start',collectionId:manifest.collectionId,admissionId:session.admissionId,executionEpoch:session.epoch,selectionId,selectionPolicyDigest:selection.selectionPolicyDigest,sheetDigest:policy.sheetDigest,inputDigest:selection.inputDigest,routingPolicyId:policy.routingPolicyId,model:policy.model,heldMicros});};
    const block=async(reason:Extract<GeneralImageCollectionSelectionState,{state:'blocked'}>['reason'])=>{
      selection.state='blocked';selection.blockedReason=reason;session.blocked=true;session.reference?.controller.abort();session.reference?.registry.close();
      await this.exclusive(async()=>{
        if(!ledger.selectionStart&&!ledger.stopped)await start(0);
        if(ledger.selectionStart&&!ledger.selectionSettlement)await this.record({eventId:unique(),kind:'selection-settlement',collectionId:manifest.collectionId,selectionId,retainedMicros:dispatched?observed:0,conclusive:false,reason,modelReceipt,decisionDigest});
      });
      return this.receipt(session);
    };
    try {
      if(!active())return await block('stopped');
      if(this.parent(request)!==session||!await runWorkerRaster(callSignal, () => verifyCollectionSelectionSheet(request,manifest)))return await block('unavailable');
      if(!active())return await block('stopped');
      const projected=projectGeneralImageCollectionSelectionModelRequest(manifest,selectionId,request.sheetPngBase64);
      if(!projected||!backend.selectRepresentative)return await block('unavailable');
      if(!await currentPolicy()||!active())return await block(active()?'policy-changed':'stopped');
      const reserved=await this.exclusive(async()=>{
        const retained=this.retained(ledger);
        if(!active()||!this.healthy||!supportsGeneralImageCollectionSampleTrialBudget(manifest,retained))return false;
        await start(policy.modelCeilingMicros);if(!active())return false;
        // A failed dispatch write is uncertain and retains the complete durable parent hold.
        dispatched=true;await this.record({eventId:unique(),kind:'selection-dispatch',collectionId:manifest.collectionId,selectionId});return active();
      });
      if(!reserved||!active())return await block(active()?'unavailable':'stopped');
      const raw=await backend.selectRepresentative(projected,callSignal);retainObserved(isRecord(raw)?raw.receipt:null);
      modelReceipt=accountedReceipt(isRecord(raw)?raw.receipt:null);
      if(!active())return await block('stopped');
      const result=boundCollectionSelectionModelResult(raw,manifest,selectionId);
      if(!result||observed>policy.modelCeilingMicros)return await block('accounting-uncertain');
      modelReceipt=result.receipt;const decision=result.decision;
      decisionDigest=decision?await digestGeneralImageCollectionSampleDecision(decision):null;
      const choice:Pick<SelectionChoiceEvent,'selectionKind'|'fallbackReason'>|null=decision===null?{selectionKind:'first-eligible-fallback',fallbackReason:'schema-invalid'}:decision.kind==='chosen'?{selectionKind:'model-choice',fallbackReason:null}:decision.kind==='unsupported'?{selectionKind:'first-eligible-fallback',fallbackReason:'unsupported'}:null;
      if(!choice)return await block('decision-uncertain');
      const{selectionKind,fallbackReason}=choice;
      if(!await currentPolicy()||!active())return await block(active()?'policy-changed':'stopped');
      const chosenIndex=decision?.kind==='chosen'?decision.chosenIndex:0,chosenMemberId=policy.memberIds[chosenIndex];
      if(!chosenMemberId||!manifest.members.some(member=>member.kind==='image'&&member.memberId===chosenMemberId))return await block('accounting-uncertain');
      const reason=collectionSelectionReason(decision?.reason);
      const issued=await this.exclusive(async()=>{
        if(!active())return false;
        await this.record({eventId:unique(),kind:'selection-settlement',collectionId:manifest.collectionId,selectionId,retainedMicros:observed,conclusive:true,reason:null,modelReceipt,decisionDigest});
        if(!active())return false;
        await this.record({eventId:unique(),kind:'selection-choice',collectionId:manifest.collectionId,selectionId,chosenMemberId,chosenIndex,selectionKind,fallbackReason,reason});
        selection.state='selected';session.authorized=new Set(manifest.members.filter(member=>member.kind==='image').map(member=>member.memberId));return !session.revoked&&!callSignal.aborted&&Date.now()<handle.expires;
      });
      if(!issued)return await block('stopped');
      return this.receipt(session);
    }catch(error){
      if(error instanceof GeneralImageModelTurnError&&error.receipt){retainObserved(error.receipt);modelReceipt=accountedReceipt(error.receipt);}
      if(!this.healthy){selection.state='blocked';selection.blockedReason='accounting-uncertain';session.blocked=true;throw new Error('Collection selection journal unavailable.');}
      return await block(active()?observed>policy.modelCeilingMicros?'accounting-uncertain':'transport-uncertain':'stopped');
    }finally{this.selectionHandles.delete(handle);this.selectingHandles.delete(handle);}
  }
  /** The private one-use handle binds registration before local queue admission can yield. */
  beginReferenceRegistration(request:GeneralImageCollectionReferenceRegistrationRequest):CollectionReferenceRegistrationHandle|null {
    const session=this.parent(request),reference=session?.reference;
    if(!session||!reference||session.blocked||reference.attempted||!same(request.referencePolicy,session.manifest.sharedReference)||request.referenceSetDigest!==reference.digest)return null;
    reference.attempted=true;const handle={session,reference,signal:reference.controller.signal};this.referenceHandles.add(handle);return handle;
  }
  registerReference(handle:CollectionReferenceRegistrationHandle,request:GeneralImageCollectionReferenceRegistrationRequest,signal:AbortSignal):Promise<GeneralImageCollectionReferenceRegistrationReceipt|null> {
    if(!this.referenceHandles.has(handle))return Promise.resolve(null);this.referenceHandles.delete(handle);
    const operation=(async()=>{const{session,reference}=handle,linked=AbortSignal.any([signal,handle.signal]);try{if(this.parent(request)!==session||session.blocked||linked.aborted)return null;const receipt=await reference.registry.register(request,linked);if(!receipt||linked.aborted||this.parent(request)!==session||session.blocked){reference.registry.close();return null;}reference.receipt=receipt;return receipt;}finally{if(!reference.receipt)reference.registry.close();}})();
    this.referenceOperations.set(operation,handle.session);void operation.then(()=>this.referenceOperations.delete(operation),()=>this.referenceOperations.delete(operation));return operation;
  }
  private referenceInputs(child:CollectionChild):CollectionReferenceInputs|null {
    const reference=child.session.reference;return this.current(child)&&reference?.receipt&&child.source?reference.registry.read(reference.receipt,child.source):null;
  }
  /** Service grants and exact execution checks derive the same fixed asset list from registered inputs. */
  childAssets(child:CollectionChild):readonly GeneralImageAsset[]|null {
    if(!this.current(child)||!child.source)return null;
    return child.session.manifest.sharedReference?this.referenceInputs(child)?.assets??null:[child.source];
  }
  async admitItem(request:GeneralImageCollectionItemAdmission,signal:AbortSignal):Promise<{child:CollectionChild;receipt:GeneralImageCollectionItemReceipt}|null>{
    const session=this.parent(request);if(!session||session.blocked||session.reference&&!session.reference.receipt||session.selection&&session.selection.state!=='selected'||!session.authorized.has(request.memberId)||this.hasTask(request.taskId)||this.attemptedIds.has(request.attemptId))return null;
    const member=session.manifest.members.find((item):item is GeneralImageCollectionImageMember=>item.memberId===request.memberId&&item.kind==='image');
    if(session.reference&&(!session.reference.receipt||!session.reference.registry.read(session.reference.receipt,request.source,signal)))return null;
    if(!member||!same(member.source,request.sourceIdentity)||request.source.id!=='source'||request.source.role!=='source'||request.source.name!=='Source'||request.source.width!==member.source.width||request.source.height!==member.source.height||request.deadlineAt<=Date.now()||request.deadlineAt>Date.now()+GENERAL_IMAGE_LIMITS.taskTimeoutMs||await digestGeneralImagePixels(request.source)!==member.source.sourcePixelDigest)return null;live(signal);
    return await this.exclusive(async()=>{live(signal);const ledger=this.ledgers.get(request.collectionId)!;if(this.parent(request)!==session||session.blocked||session.reference&&(!session.reference.receipt||!session.reference.registry.isCurrent(session.reference.receipt))||this.tasks.has(request.taskId)||this.attemptedIds.has(request.attemptId)||request.deadlineAt<=Date.now()||ledger.attempts.has(member.memberId)||!ledger.continued&&member.memberId!==this.canary(ledger))return null;
      const isCanary=member.memberId===this.canary(ledger),held=collectionAttemptBudget(session.manifest,isCanary);
      const heldModelMicros=held.modelMicros,heldImageMicros=held.imageMicros,retained=this.retained(ledger),budgets=session.manifest.budgets;
      if(retained.modelMicros+heldModelMicros>budgets.modelMicros||retained.imageMicros+heldImageMicros>budgets.imageMicros||retained.totalMicros+heldModelMicros+heldImageMicros>budgets.totalMicros)return null;
      const releaseCapacity=this.capacity.acquire(request.taskId);if(!releaseCapacity)return null;
      try{await this.record({eventId:unique(),kind:'attempt',collectionId:request.collectionId,executionEpoch:session.epoch,memberId:member.memberId,index:member.index,attemptId:request.attemptId,taskId:request.taskId,sourcePixelDigest:member.source.sourcePixelDigest,originalSha256:member.source.originalSha256,invocationDigest:member.invocationDigest,deadlineAt:request.deadlineAt,heldModelMicros,heldImageMicros});live(signal);if(this.parent(request)!==session){releaseCapacity();return null;}
      const binding={collectionId:request.collectionId,manifestDigest:session.digest,admissionId:session.admissionId,executionEpoch:session.epoch,memberId:member.memberId,attemptId:request.attemptId,...(session.reference?{referenceSetDigest:session.reference.digest}:{})};
      const child:CollectionChild={taskId:request.taskId,member,binding,session,deadlineAt:request.deadlineAt,releaseCapacity,isCanary,source:session.reference?Object.freeze({...request.source}):request.source,candidate:null,candidateDigest:null,candidatePngDigest:null,preparation:null,repair:null,modelCalls:0,phaseModelCalls:0,state:'admitted',terminal:false,executing:false,executed:false,uncertain:false,expertCalls:0,expertFollowupAllowed:false,accepted:false,conclusive:false,reviewReceiptId:null,settled:null};this.children.set(request.taskId,child);
      return{child,receipt:{...binding,ledgerId:ledger.admission.ledgerId,ledgerRevision:ledger.revision,taskId:request.taskId,sourceIdentity:member.source,methodContentDigest:session.manifest.method.contentDigest,invocationDigest:member.invocationDigest,visualRequirementsDigest:session.criteriaDigest,budgets:{modelMicros:heldModelMicros,imageMicros:heldImageMicros,totalMicros:heldModelMicros+heldImageMicros},deadlineAt:child.deadlineAt,isCanary}};
      }catch(error){releaseCapacity();throw error;}
    });
  }
  private preparationRequestMatches(child:CollectionChild,request:GeneralImageMethodRegionPreparationRequest):boolean {
    return same(request.collectionBinding,child.binding)&&request.taskId===child.taskId&&request.intentEpoch===0&&request.protectionMask===null&&same(request.source,child.source)&&same(request.method,child.session.manifest.method)&&same(request.invocation,child.member.invocation)&&request.invocationDigest===child.member.invocationDigest;
  }
  /** The source-only SAM host receives this current registered asset out of band, never through mask requests. */
  preparationReference(child:CollectionChild,request:GeneralImageMethodRegionPreparationRequest):GeneralImageAsset|null {
    const inputs=this.referenceInputs(child),branch=request.referencePreparation;if(!inputs)return null;
    return this.current(child)&&!child.terminal&&(child.state==='admitted'||child.state==='preparing')&&child.session.manifest.method.definition.schema==='general-image-method-v4'&&this.preparationRequestMatches(child,request)&&branch?.kind==='collection-reference'&&branch.referenceSetDigest===inputs.referenceSetDigest?inputs.asset:null;
  }
  beginPreparation(child:CollectionChild,request:GeneralImageMethodRegionPreparationRequest):boolean {
    if(!this.current(child)||child.terminal||child.state!=='admitted'||!this.preparationRequestMatches(child,request))return false;
    if(child.session.manifest.method.definition.schema==='general-image-method-v4'?!this.preparationReference(child,request):request.referencePreparation!==undefined)return false;
    child.state='preparing';return true;
  }
  prepared(child:CollectionChild,result:GeneralImageMethodRegionPreparationResult):boolean {
    const definition=child.session.manifest.method.definition,receipt=result.receipt;
    if(!this.current(child)||child.terminal||child.state!=='preparing'||receipt.taskId!==child.taskId||receipt.originalInvocationDigest!==child.member.invocationDigest||receipt.methodContentDigest!==child.session.manifest.method.contentDigest||receipt.sourceDigest!==child.member.source.sourcePixelDigest)return false;
    if(definition.schema==='general-image-method-v4') {
      const policy=child.session.manifest.sharedReference,expected=policy?projectGeneralImageCollectionReferenceWitness(policy,definition.referenceSlots[0]!.name):null;
      if(!this.referenceInputs(child)||!expected||!parseGeneralImageMethodRegionPreparationReceipt(receipt,child.session.preparedReferenceCapability)||receipt.schema!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA||receipt.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION||receipt.supportOrigin!=='computed'||receipt.completedOperations<1||receipt.intentEpoch!==0||receipt.sourceSha256!==child.member.source.sourcePixelDigest||receipt.protectionDigest!==null||result.region.id!==receipt.targetRegionId||result.region.taskId!==child.taskId||result.region.intentEpoch!==0||result.region.sourceSha256!==child.member.source.sourcePixelDigest||!same(receipt.model,definition.regionPreparation.model)||!same(receipt.referenceWitness,expected)||!same(result.invocation,{...child.member.invocation,targetRegionId:receipt.targetRegionId}))return false;
    }else if(receipt.schema===GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA)return false;
    child.preparation=structuredClone(result);child.state='prepared';return true;
  }
  private exactMethod(child:CollectionChild,method:GeneralImageExperimentRequest['method']):boolean {
    const frozen=child.session.manifest.method;if(!method||method.contentDigest!==frozen.contentDigest||!same(method.definition,frozen.definition)||(method.serviceContextDigest??null)!==child.session.manifest.serviceContextDigest)return false;
    return frozen.definition.schema==='general-image-method-v3'||frozen.definition.schema==='general-image-method-v4'?child.state==='prepared'&&!!child.preparation&&same(method.preparation,child.preparation.receipt)&&method.invocationDigest===child.preparation.receipt.resolvedInvocationDigest&&same(method.invocation,child.preparation.invocation):child.state==='admitted'&&method.preparation===undefined&&method.invocationDigest===child.member.invocationDigest&&same(method.invocation,child.member.invocation);
  }
  get compactExecutionSchemas():readonly ['general-image-method-v1','general-image-method-v3'] {return['general-image-method-v1','general-image-method-v3'];}
  /** Derivation is inert; both transports consume the same allowExperiment gate in the common dispatcher. */
  deriveExperiment(request:GeneralImageCollectionExecuteRequest):GeneralImageExperimentRequest|null {
    const parsed=parseGeneralImageCollectionExecuteRequest(request),child=parsed?this.children.get(parsed.taskId):null;
    if(!parsed||!child||!same(parsed.collectionBinding,child.binding))return null;
    return this.originalExperiment(child);
  }
  private originalExperiment(child:CollectionChild):GeneralImageExperimentRequest|null {
    const manifest=child.session.manifest,definition=manifest.method.definition,preparation=child.preparation;
    if(!this.current(child)||child.terminal||child.executed||child.executing||child.repair||!child.source||definition.artifact.kind!=='python'||definition.schema!=='general-image-method-v1'&&definition.schema!=='general-image-method-v3')return null;
    if(definition.schema==='general-image-method-v3') {
      if(child.state!=='prepared'||!preparation||preparation.receipt.taskId!==child.taskId||preparation.receipt.intentEpoch!==0||preparation.receipt.methodContentDigest!==manifest.method.contentDigest||preparation.receipt.originalInvocationDigest!==child.member.invocationDigest||preparation.receipt.sourceDigest!==child.member.source.sourcePixelDigest||preparation.invocation.targetRegionId!==preparation.receipt.targetRegionId)return null;
    }else if(child.state!=='admitted'||preparation||child.member.invocation.targetRegionId!==undefined)return null;
    const assets=this.childAssets(child);if(!assets)return null;
    const request:GeneralImageExperimentRequest={version:'general-image-v13',taskId:child.taskId,intentEpoch:0,program:definition.artifact.program,assets,collectionBinding:child.binding,
      ...(preparation?{targetRegionId:preparation.receipt.targetRegionId}:{}),method:{definition,contentDigest:manifest.method.contentDigest,invocation:preparation?.invocation??child.member.invocation,invocationDigest:preparation?.receipt.resolvedInvocationDigest??child.member.invocationDigest,
        ...(manifest.serviceContextDigest?{serviceContextDigest:manifest.serviceContextDigest}:{}),...(preparation?{preparation:preparation.receipt}:{})}};
    return this.exactMethod(child,request.method)?structuredClone(request):null;
  }
  private originalExecutionAllowed(child:CollectionChild,request:GeneralImageExperimentRequest):boolean {
    return this.current(child)&&!child.terminal&&!child.executed&&!child.executing&&request.taskId===child.taskId&&same(request.collectionBinding,child.binding)&&request.intentEpoch===0&&child.session.manifest.method.definition.artifact.kind==='python'&&this.exactMethod(child,request.method)&&(child.session.manifest.method.definition.schema!=='general-image-method-v4'||request.targetRegionId===child.preparation?.receipt.targetRegionId);
  }
  async allowExperiment(child:CollectionChild,request:GeneralImageExperimentRequest):Promise<boolean>{
    if(!this.originalExecutionAllowed(child,request))return false;
    const assets=this.childAssets(child);if(!assets||!same(request.assets,assets))return false;
    const manifest=child.session.manifest,definition=manifest.method.definition,policy=manifest.sharedReference;
    if(policy){
      if(!request.method||definition.artifact.kind!=='python'||request.program!==definition.artifact.program||Buffer.byteLength(JSON.stringify(request))>GENERAL_IMAGE_MAX_WIRE_BYTES)return false;
      const{targetRegionId:_target,...baseInvocation}=request.method.invocation;
      if(!matchesGeneralImageCollectionReferenceInvocation(policy,definition,baseInvocation))return false;
      if(definition.schema==='general-image-method-v4'){
        const receipt=child.preparation?.receipt,reference=assets.find(asset=>asset.role==='reference');
        if(!reference||receipt?.proofRevision!==GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION)return false;
        const witness=await createGeneralImageMethodReferenceWitnessFromCollection(definition.referenceSlots[0]!.name,{assetId:policy.assetId,source:policy.source,canonicalPngDigest:policy.canonicalPngDigest,canonicalPngBytes:policy.canonicalPngBytes},reference);
        if(!witness||!same(witness,receipt.referenceWitness)||await digestGeneralImageMethodReferenceWitness(witness)!==receipt.referenceWitnessDigest||!child.preparation||await digestGeneralImagePixels(child.preparation.effectiveMask)!==receipt.effectiveMaskSha256)return false;
      }
    }
    // Witness verification can yield; the shared original gate closes only after the final current-state check.
    if(!this.originalExecutionAllowed(child,request)||!same(request.assets,this.childAssets(child)))return false;
    child.executing=true;child.state='executing';return true;
  }
  async allowImage(child:CollectionChild,request:GeneralImageServiceRequest):Promise<boolean>{if(!this.current(child)||child.terminal||child.executed||child.executing||!same(request.collectionBinding,child.binding)||request.intentEpoch!==0||child.session.manifest.method.definition.artifact.kind!=='image-service'||!this.exactMethod(child,request.method)||request.mask!==null||request.targetRegionId!==child.preparation?.receipt.targetRegionId||!same(request.source,child.source)||!same(request.imageService,child.session.manifest.imageService))return false;child.executing=true;child.state='executing';return true;}
  async candidate(child:CollectionChild,pixels:GeneralImagePixels):Promise<boolean>{
    if(!this.current(child)||child.terminal||!child.source||child.state!=='executing'&&child.repair?.phase!=='repair-executing')return false;
    const measurement=measureGeneralImageCandidate(child.source,pixels,child.preparation?.effectiveMask??null),before=decodeGeneralImagePixels(child.source),after=decodeGeneralImagePixels(pixels);
    if(!measurement||!before||!after||!measurement.changedPixels||child.preparation&&measurement.maxOutsideMaskDelta!==0||(child.preparation||child.session.manifest.method.definition.artifact.kind==='image-service')&&before.some((value,index)=>index%4===3&&value!==after[index]))return false;
    let visible=false;for(let i=0;i<before.length;i+=4)for(let c=0;c<3;c++)if((before[i+c]! * before[i+3]!)!==(after[i+c]! * after[i+3]!))visible=true;if(!visible)return false;
    const [digest,pngDigest]=await Promise.all([digestGeneralImagePixels(pixels),sha256Bytes(encodeRgba8Png({width:pixels.width,height:pixels.height,data:after}))]);if(!this.current(child)||child.repair?.phase==='repair-executing'&&digest===child.repair.negative.candidatePixelDigest)return false;
    if(child.repair?.phase==='repair-executing')child.repair.phase='repair-reviewing';
    child.candidate=pixels;child.candidateDigest=digest;child.candidatePngDigest=pngDigest;child.executed=true;child.executing=false;child.state='reviewing';return true;
  }
  async criticRequest(child:CollectionChild,request:GeneralImageModelRequest):Promise<GeneralImageModelRequest|null>{
    const manifest=child.session.manifest,source=child.source,candidate=child.candidate,prepared=child.preparation,binding=request.collectionBinding,sharedReference=manifest.sharedReference?this.referenceInputs(child):null;
    const expectedAssets=sharedReference?.assets.map(({id,name,role,width,height})=>({id,name,role,width,height}));
    if(manifest.sharedReference&&(!sharedReference||!same(request.assets,expectedAssets)||request.previews.filter(preview=>preview.role==='reference'&&preview.assetId===sharedReference.asset.id&&!preview.crop).length!==1||request.previews.filter(preview=>preview.role==='reference').length>1+GENERAL_IMAGE_LIMITS.maxInspections*GENERAL_IMAGE_LIMITS.maxInspectionViews))return null;
    if(!this.current(child)||child.terminal||child.state!=='reviewing'||child.repair&&child.repair.phase!=='repair-reviewing'||!source||!candidate||!child.candidateDigest||request.role!=='critic'||request.intentEpoch!==0||!binding||binding.candidatePixelDigest!==child.candidateDigest||!same({...binding,candidatePixelDigest:undefined},{...child.binding,candidatePixelDigest:undefined})||request.goal!==manifest.goal||!same(request.requirements,manifest.visualRequirements)||!request.shareEvidence||request.imageServicesAllowed||request.userDirections.length||request.feedback||request.journal.length||request.observations.length||request.previousProgram!==null||request.methods?.length||request.loadedMethod||request.methodLearning!==undefined||request.regionCapabilities?.length||request.browserRegionMeasurement||request.browserCompositionEvidence||request.step!==1||request.routingPolicyId!==manifest.routingPolicy.policyId||!manifest.sharedReference&&(request.assets.length!==1||request.assets[0]?.id!=='source'||request.assets[0]?.name!=='Source'))return null;
    const reference=prepared?(()=>{const{alpha8Base64:_alpha,...metadata}=prepared.region;return{...metadata,overlayPreviewId:prepared.region.id};})():null;
    if(request.regions?.length&&(!reference||request.regions.length!==1||!same(request.regions[0],reference)))return null;
    const overlay=prepared?methodRegionPreparationOverlay(source,prepared.effectiveMask):null;
    if(prepared&&!overlay)return null;
    const validPreview=(preview:GeneralImageModelRequest['previews'][number])=>preview.role==='source'&&preview.assetId==='source'||preview.role==='candidate'||preview.role==='reference'&&sharedReference&&preview.assetId===sharedReference.asset.id||preview.role==='region'&&reference&&overlay&&preview.assetId===reference.id&&request.regions?.length===1;
    if(request.previews.some(preview=>!validPreview(preview)))return null;
    if(child.isCanary&&(request.routing.route!=='expert-critic'||request.routing.reason!=='collection-canary'))return null;
    if(request.routing.route==='expert-critic'){if(!child.isCanary&&(!child.uncertain||request.routing.reason!=='uncertain-review')||child.expertCalls>=2||child.expertCalls===1&&(!child.expertFollowupAllowed||request.remainingInspections!==0))return null;child.expertCalls++;child.expertFollowupAllowed=false;}else if(request.routing.route!=='critic'||child.uncertain)return null;
    const previews=[];let sawSource=false,sawCandidate=false,sawRegion=false;
    for(const preview of request.previews){if(preview.role==='source')sawSource=true;else if(preview.role==='candidate')sawCandidate=true;else if(preview.role==='region')sawRegion=true;const pixels=preview.role==='source'?source:preview.role==='reference'?sharedReference!.asset:preview.role==='region'?overlay!:candidate;previews.push(preview.role==='reference'&&!preview.crop?sharedReference!.preview:preview.crop?await createGeneralImagePreviewCrop(pixels,preview.assetId,preview.role,preview.crop):await createGeneralImagePreview(pixels,preview.assetId,preview.role));if(!this.current(child)||child.terminal)return null;}
    if(!sawSource||!sawCandidate)return null;
    const browserMeasurement=measureGeneralImageCandidate(source,candidate,prepared?.effectiveMask??null);if(!browserMeasurement||!browserMeasurement.changedPixels)return null;
    if(!prepared)return{...request,previews,browserMeasurement};
    const browserRegionMeasurement=await measureGeneralImageRegion({source,candidate,region:prepared.region,protectionMask:null,taskId:child.taskId,intentEpoch:0});
    if(!browserRegionMeasurement||!reference||!overlay||await digestGeneralImagePixels(prepared.effectiveMask)!==prepared.receipt.effectiveMaskSha256||!this.current(child)||child.terminal)return null;
    if(!sawRegion)previews.push(await createGeneralImagePreview(overlay,reference.id,'region'));
    return this.current(child)&&!child.terminal?{...request,previews,browserMeasurement,regions:[reference],browserRegionMeasurement}:null;
  }
  async reviewed(child:CollectionChild,result:GeneralImageModelTurnResult):Promise<void>{
    if(!this.current(child)||child.terminal)return;
    if(result.proposal.kind==='inspect'){if(child.expertCalls===1)child.expertFollowupAllowed=true;else if(child.expertCalls>=2)this.finish(child);return;}
    if(result.proposal.kind!=='critique'){this.finish(child);return;}
    if(result.proposal.verdict==='uncertain'&&child.expertCalls===0){child.uncertain=true;return;}
    const summary=child.preparation?summarizeGeneralImageMethodRegionPreparation(child.preparation.receipt,child.session.preparedReferenceCapability):undefined;
    const reviewReceiptId=await digestGeneralImageCollectionReviewReceipt(result,{sourcePixelDigest:child.member.source.sourcePixelDigest,candidatePixelDigest:child.candidateDigest!,visualRequirementsDigest:child.session.criteriaDigest,...(child.session.reference?{referenceSetDigest:child.session.reference.digest}:{}),...(summary?{preparation:summary}:{})});
    if(!this.current(child)||child.terminal)return;
    child.reviewReceiptId=reviewReceiptId;child.conclusive=result.proposal.verdict!=='uncertain';
    child.accepted=result.proposal.verdict==='accept'&&(!child.isCanary||result.receipt.route==='expert-critic')&&result.proposal.metRequirementIds?.length===child.session.manifest.visualRequirements.length&&new Set(result.proposal.metRequirementIds).size===result.proposal.metRequirementIds.length&&child.session.manifest.visualRequirements.every(item=>result.proposal.kind==='critique'&&result.proposal.metRequirementIds?.includes(item.id))&&!(result.proposal.unmetRequirementIds?.length);
    if(!child.repair&&!child.isCanary&&child.session.manifest.numericRepair&&child.conclusive&&!child.accepted){
      const policy=child.session.manifest.routingPolicy,receipt=result.receipt;
      const bound=receipt.taskId===child.taskId&&receipt.intentEpoch===0&&receipt.policyId===policy.policyId&&(receipt.route==='critic'||receipt.route==='expert-critic')&&receipt.model===policy[receipt.route].model;
      const negative=bound?deriveGeneralImageCollectionRepairNegative(result,child.candidateDigest!,reviewReceiptId,child.session.manifest.visualRequirements):null;
      if(negative){const negativeDigest=await digestGeneralImageCollectionRepairNegative(negative);if(!this.current(child)||child.terminal)return;child.repair={phase:'original-negative',negative,negativeDigest,repairId:null,variants:new CollectionRepairVariants(),variant:null};await this.exclusive(async()=>{if(!this.current(child)||child.terminal)return;await this.record({eventId:unique(),kind:'original-negative',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,negativeDigest,candidatePixelDigest:negative.candidatePixelDigest,reviewReceiptId,verdict:negative.verdict});});if(!this.current(child))this.finish(child);return;}
    }
    this.finish(child);
  }
  private repairProof(variant:GeneralImageCollectionRepairVariantReceipt){return summarizeGeneralImageCollectionRepairVariant(variant);}
  private repairTrace(child:CollectionChild):GeneralImageCollectionRepairTrace|null{const repair=child.repair;if(!repair)return null;if(repair.variant)return{phase:repair.phase==='variant-issued'?'variant-issued':'repair-executed',variant:this.repairProof(repair.variant)};if(repair.phase==='declined')return{phase:'declined',negative:repair.negative,declineReason:repair.declineReason!,proposalReceipt:repair.declineReceipt??null};return{phase:'original-negative',negative:repair.negative};}
  async startRepair(request:GeneralImageCollectionRepairProposeRequest,signal:AbortSignal):Promise<{child:CollectionChild;model:GeneralImageCollectionRepairModelRequest}|null>{
    const child=this.children.get(request.taskId),repair=child?.repair;
    if(!child||!repair||repair.phase!=='original-negative'||!this.current(child)||child.terminal||!same(request.collectionBinding,child.binding)||request.originalCandidateDigest!==repair.negative.candidatePixelDigest||request.originalReviewReceiptId!==repair.negative.reviewReceiptId||!child.source||!child.candidate||!child.session.manifest.numericRepair)return null;
    repair.phase='proposing-repair';repair.repairId=unique();child.conclusive=false;
    await this.exclusive(async()=>{if(!this.current(child)||child.terminal)return;await this.record({eventId:unique(),kind:'repair-start',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,repairId:repair.repairId!,negativeDigest:repair.negativeDigest});});live(signal);if(!this.current(child)||child.terminal)return null;
    const manifest=child.session.manifest;
    const sourcePixels = child.source, rejectedPixels = child.candidate;
    const [source,rejectedResult]=await runWorkerRaster(signal, () => Promise.all([createGeneralImagePreview(sourcePixels,'source','source'),createGeneralImagePreview(rejectedPixels,'candidate','candidate')]));live(signal);if(!this.current(child)||child.terminal)return null;
    const model=projectGeneralImageCollectionRepairModelRequest(manifest,child.member.memberId,child.taskId,repair.negative,{source,rejectedResult},this.receipt(child.session));return model?{child,model}:null;
  }
  async repairDecision(child:CollectionChild,result:GeneralImageCollectionRepairModelResult,signal:AbortSignal):Promise<GeneralImageCollectionRepairProposeResult|null>{
    const repair=child.repair;if(!repair||repair.phase!=='proposing-repair'||!repair.repairId||!this.current(child)||child.terminal||!child.source)return null;live(signal);repair.phase='deciding-repair';
    const receipt=parseGeneralImageModelReceipt(result.receipt),policy=child.session.manifest.routingPolicy;
    if(!receipt?.usage||receipt.taskId!==child.taskId||receipt.intentEpoch!==0||receipt.policyId!==policy.policyId||receipt.route!=='routine'||receipt.model!==policy.routine.model||receipt.reservedMicros!==policy.routine.maxCostMicrosPerCall||receipt.usage.estimatedCostMicros>receipt.reservedMicros||receipt.usage.inputTokens>policy.maxInputTokens||receipt.usage.outputTokens>policy.maxOutputTokens)return await this.declineRepair(child,'unavailable',null,false,true);
    const proposal=parseGeneralImageCollectionRepairProposal(result.proposal,child.session.manifest.numericRepair!,child.session.manifest.method.definition,child.member.invocation);
    const changes=proposal?.kind==='adjust'?proposal.changes:null;
    const issued=changes?await repair.variants.issue(child.session.manifest.method,child.member.invocation,child.session.manifest.numericRepair!.numericParameters,changes,child.source):null;
    if(!this.current(child)||child.terminal){repair.variants.revoke();return null;}
    if(!issued)return await this.declineRepair(child,proposal?.kind==='decline'?proposal.reason:'invalid-proposal',result.receipt,true,true);
    const variant:GeneralImageCollectionRepairVariantReceipt={schema:GENERAL_IMAGE_COLLECTION_REPAIR_SCHEMA,collectionBinding:child.binding,taskId:child.taskId,variantId:issued.variantId,sourcePixelDigest:child.member.source.sourcePixelDigest,methodContentDigest:child.session.manifest.method.contentDigest,originalInvocationDigest:child.member.invocationDigest,variantInvocationDigest:issued.invocationDigest,negative:repair.negative,negativeDigest:repair.negativeDigest,changes:issued.changedParameters,proposalReceipt:result.receipt,deadlineAt:child.deadlineAt};
    if(!parseGeneralImageCollectionRepairVariantReceipt(variant))return await this.declineRepair(child,'invalid-proposal',result.receipt,true,true);
    const [proposalReceiptDigest,changedParametersDigest]=await Promise.all([sha256Text(canonicalStableJson(result.receipt,{maxDepth:5,maxNodes:100,maxStringCodeUnits:2000,maxUtf8Bytes:4096})),sha256Text(canonicalStableJson(issued.changedParameters,{maxDepth:4,maxNodes:20,maxStringCodeUnits:200,maxUtf8Bytes:1024}))]);
    if(!this.current(child)||child.terminal){repair.variants.revoke();return null;}
    await this.exclusive(async()=>{if(!this.current(child)||child.terminal)return;await this.record({eventId:unique(),kind:'repair-decision',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,repairId:repair.repairId!,outcome:'variant',proposalReceiptDigest,variantId:issued.variantId,variantInvocationDigest:issued.invocationDigest,changedParametersDigest});});
    if(!this.current(child)||child.terminal){repair.variants.revoke();return null;}repair.variant=variant;repair.phase='variant-issued';return{status:'variant-issued',variant:structuredClone(variant)};
  }
  async declineRepair(child:CollectionChild,reason:GeneralImageCollectionRepairDeclineReason,receipt:GeneralImageCollectionRepairModelResult['receipt']|null,conclusive:boolean,deciding=false):Promise<GeneralImageCollectionRepairProposeResult|null>{
    const repair=child.repair;if(!repair||(repair.phase!=='proposing-repair'&&!(deciding&&repair.phase==='deciding-repair'))||!repair.repairId)return null;repair.phase='deciding-repair';
    const proposalReceiptDigest=receipt?await sha256Text(canonicalStableJson(receipt,{maxDepth:5,maxNodes:100,maxStringCodeUnits:2000,maxUtf8Bytes:4096})):null;
    await this.exclusive(async()=>{if(!this.current(child)||child.terminal)return;await this.record({eventId:unique(),kind:'repair-decision',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,repairId:repair.repairId!,outcome:reason==='unavailable'?'unavailable':'declined',proposalReceiptDigest,variantId:null,variantInvocationDigest:null,changedParametersDigest:null});});
    if(!this.current(child)||child.terminal)return null;
    repair.phase='declined';repair.declineReason=reason;repair.declineReceipt=reason==='unavailable'?null:receipt;child.conclusive=conclusive&&this.current(child);this.finish(child);return{status:'declined',negative:repair.negative,reason,proposalReceipt:reason==='unavailable'?null:receipt};
  }
  async consumeRepair(request:GeneralImageCollectionRepairExecuteRequest,signal:AbortSignal):Promise<{child:CollectionChild;variant:GeneralImageCollectionRepairVariantReceipt;request:GeneralImageExperimentRequest}|null>{
    const child=this.children.get(request.taskId),repair=child?.repair;
    if(!child||!repair||repair.phase!=='variant-issued'||!repair.variant||!repair.repairId||!this.current(child)||child.terminal||!child.source||!same(child.binding,request.collectionBinding)||request.variantId!==repair.variant.variantId)return null;
    const variant=repair.variant;
    const execution=repair.variants.consume(request.variantId,child.session.manifest.method,child.source,child.binding,child.taskId);if(!execution)return null;
    repair.phase='repair-executing';child.phaseModelCalls=0;child.conclusive=false;child.accepted=false;child.reviewReceiptId=null;child.uncertain=false;child.expertCalls=0;child.expertFollowupAllowed=false;
    await this.exclusive(async()=>{if(!this.current(child)||child.terminal)return;await this.record({eventId:unique(),kind:'repair-execution',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,repairId:repair.repairId!,variantId:repair.variant!.variantId,variantInvocationDigest:repair.variant!.variantInvocationDigest});});live(signal);return this.current(child)&&!child.terminal?{child,variant:structuredClone(variant),request:execution}:null;
  }
  finish(child:CollectionChild):void{child.repair?.variants.revoke();child.terminal=true;child.executing=false;child.state='terminal';}
  private blockDispatch(session:Session):void {
    session.blocked=true;
    session.dispatch.abort();
  }
  block(child:CollectionChild):void{this.blockDispatch(child.session);this.finish(child);}
  async reserve(child:CollectionChild,category:'model'|'image',amountMicros:number,signal:AbortSignal):Promise<CollectionReservation|null>{
    return await this.exclusive(async()=>{live(signal);if(!this.current(child)||child.terminal||!Number.isSafeInteger(amountMicros)||amountMicros<1)return null;if(category==='model'&&child.session.manifest.numericRepair&&(child.modelCalls>=13||child.repair?.phase!=='proposing-repair'&&child.phaseModelCalls>=6))return null;const ledger=this.ledgers.get(child.binding.collectionId)!,attempt=ledger.attempts.get(child.member.memberId)!,limit=category==='model'?attempt.admission.heldModelMicros:attempt.admission.heldImageMicros;if(attempt[category]+amountMicros>limit)return null;const reservationId=unique();await this.record({eventId:unique(),kind:'charge',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,reservationId,category,amountMicros});if(category==='model'){child.modelCalls++;if(child.repair?.phase!=='proposing-repair')child.phaseModelCalls++;}return this.current(child)&&!signal.aborted?{child,category,amountMicros,reservationId}:null;});
  }
  async settleImage(reservation:CollectionReservation,receipt:GeneralImageImageReceipt):Promise<void>{
    if(reservation.category!=='image'||receipt.costStatus!=='actual'){await this.settle(reservation,receipt.chargedMicros);return;}
    if(receipt.reservedMicros!==reservation.amountMicros){await this.settle(reservation,receipt.chargedMicros);if(receipt.chargedMicros<=reservation.amountMicros)return;receipt={...receipt,reservedMicros:reservation.amountMicros};}
    await this.exclusive(async()=>{
      const child=reservation.child,ledger=this.ledgers.get(child.binding.collectionId)!,attempt=ledger.attempts.get(child.member.memberId)!;
      if(attempt.terminal||attempt.retired){
        // Terminal reservations stay retained; only a larger late charge can amend their accounting.
        if(receipt.chargedMicros>Math.max(reservation.amountMicros,attempt.image,attempt.terminal?.retainedImageMicros??0)){
          this.blockDispatch(child.session);
          await this.record({eventId:unique(),kind:'image-overage',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,reservationId:reservation.reservationId,receipt});
          if(child.settled){child.settled={...child.settled,ledgerRevision:ledger.revision,retained:this.retained(ledger)};this.settledReceipts.set(child.taskId,structuredClone(child.settled));}
        }
        return;
      }
      if(attempt.imageSettled)return;
      if(receipt.chargedMicros>reservation.amountMicros)this.blockDispatch(child.session);
      await this.record({eventId:unique(),kind:'image-settlement',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,reservationId:reservation.reservationId,receipt});
    });
    await this.settle(reservation,receipt.chargedMicros);
  }
  async settle(reservation:CollectionReservation,actualMicros:number):Promise<void>{
    if(!Number.isSafeInteger(actualMicros)||actualMicros<=reservation.amountMicros)return;
    await this.exclusive(async()=>{const child=reservation.child,ledger=this.ledgers.get(child.binding.collectionId)!,attempt=ledger.attempts.get(child.member.memberId)!;if(attempt.terminal)return;
      this.finish(child);child.conclusive=false;this.blockDispatch(child.session);
      const delta=reservation.category==='image'&&attempt.imageSettled?Math.max(0,actualMicros-attempt.image):actualMicros-reservation.amountMicros;
      await this.record({eventId:unique(),kind:'terminal',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,outcome:'unresolved',retainedModelMicros:Math.max(attempt.model+(reservation.category==='model'?delta:0),attempt.admission.heldModelMicros),retainedImageMicros:Math.max(attempt.image+(reservation.category==='image'?delta:0),attempt.admission.heldImageMicros),conclusive:false,candidatePixelDigest:null,reviewReceiptId:null});
      child.settled={collectionBinding:child.binding,ledgerId:ledger.admission.ledgerId,ledgerRevision:ledger.revision,taskId:child.taskId,outcome:'unresolved',dispatch:'unknown',retained:this.retained(ledger),conclusive:false,result:null,...(this.repairTrace(child)?{repair:this.repairTrace(child)!}:{})};this.settledReceipts.set(child.taskId,structuredClone(child.settled));
    });
  }
  private identity(child:CollectionChild):GeneralImageCollectionResultIdentity|null{
    if(!child.accepted||!child.candidateDigest||!child.candidatePngDigest||!child.reviewReceiptId)return null;
    const prepared=child.preparation;
    return{collectionId:child.binding.collectionId,memberId:child.member.memberId,attemptId:child.binding.attemptId,executionEpoch:child.binding.executionEpoch,manifestDigest:child.session.digest,sourceOriginalSha256:child.member.source.originalSha256,sourcePixelDigest:child.member.source.sourcePixelDigest,methodContentDigest:child.session.manifest.method.contentDigest,invocationDigest:child.member.invocationDigest,...(child.session.reference?{referenceSetDigest:child.session.reference.digest}:{}),...(child.session.manifest.serviceContextDigest?{serviceContextDigest:child.session.manifest.serviceContextDigest}:{}),...(child.repair?.variant?{repair:this.repairProof(child.repair.variant)}:{}),...(prepared?{resolvedInvocationDigest:prepared.receipt.resolvedInvocationDigest,preparation:summarizeGeneralImageMethodRegionPreparation(prepared.receipt,child.session.preparedReferenceCapability)}:{}),candidatePixelDigest:child.candidateDigest,candidatePngDigest:child.candidatePngDigest,visualRequirementsDigest:child.session.criteriaDigest,reviewReceiptId:child.reviewReceiptId};
  }
  /** The service task FIFO excludes execution while the journal closes an admitted, untouched child. */
  private async settleUnstarted(child:CollectionChild,request:GeneralImageCollectionItemResultRequest,signal:AbortSignal):Promise<GeneralImageCollectionItemResultReceipt|null>{
    return await this.exclusive(async()=>{
      live(signal);
      const ledger=this.ledgers.get(child.binding.collectionId),attempt=ledger?.attempts.get(child.member.memberId);
      if(!this.healthy||!this.current(child)||!same(child.binding,request.collectionBinding)||request.taskId!==child.taskId||request.outcome!=='unresolved'||request.result!==null||request.repair!==undefined
        ||child.state!=='admitted'||child.terminal||child.settled||child.executing||child.executed||child.uncertain||child.preparation||child.repair||child.candidate||child.candidateDigest||child.candidatePngDigest||child.reviewReceiptId||child.accepted||child.conclusive
        ||child.modelCalls!==0||child.phaseModelCalls!==0||child.expertCalls!==0||child.expertFollowupAllowed
        ||!ledger||ledger.stopped||ledger.epoch!==child.binding.executionEpoch||!attempt||attempt.admission.attemptId!==child.binding.attemptId||attempt.admission.taskId!==child.taskId||attempt.terminal||attempt.retired||attempt.model!==0||attempt.image!==0)return null;
      await this.record({eventId:unique(),kind:'terminal',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,outcome:'unresolved',retainedModelMicros:0,retainedImageMicros:0,conclusive:true,candidatePixelDigest:null,reviewReceiptId:null});
      this.finish(child);
      const receipt:GeneralImageCollectionItemResultReceipt={collectionBinding:child.binding,ledgerId:ledger.admission.ledgerId,ledgerRevision:ledger.revision,taskId:child.taskId,outcome:'unresolved',dispatch:'never-dispatched',retained:this.retained(ledger),conclusive:true,result:null};
      child.settled=receipt;this.settledReceipts.set(child.taskId,structuredClone(receipt));return receipt;
    });
  }
  async settleItem(request:GeneralImageCollectionItemResultRequest,signal:AbortSignal):Promise<GeneralImageCollectionItemResultReceipt|null>{
    const old=this.settledReceipts.get(request.taskId);if(old)return same(old.collectionBinding,request.collectionBinding)&&old.outcome===request.outcome&&same(old.result,request.result)?structuredClone(old):null;
    const child=this.children.get(request.taskId);
    if(child&&child.state==='admitted'&&request.outcome==='unresolved')return this.settleUnstarted(child,request,signal);
    if(child&&same(child.binding,request.collectionBinding)&&child.repair?.phase==='original-negative'&&request.outcome!=='ready')this.finish(child);if(!child||!same(child.binding,request.collectionBinding)||!child.terminal)return null;
    if(child.settled)return child.settled.outcome===request.outcome&&same(child.settled.result,request.result)?child.settled:null;
    const result=this.identity(child),ready=request.outcome==='ready';
    if(ready&&child.repair?.variant&&!await verifyGeneralImageCollectionRepairProof(this.repairProof(child.repair.variant),child.session.manifest,child.member.memberId,this.receipt(child.session)))return null;
    if(ready&&(!this.current(child)||!child.conclusive||!result||!same(request.result,result))||!ready&&request.result!==null)return null;
    return await this.exclusive(async()=>{live(signal);if(child.settled||ready&&!this.current(child))return null;const ledger=this.ledgers.get(child.binding.collectionId)!,attempt=ledger.attempts.get(child.member.memberId)!;
      const conclusive=child.conclusive&&child.reviewReceiptId!==null&&this.current(child);
      const retainedModelMicros=conclusive?attempt.model:Math.max(attempt.model,attempt.admission.heldModelMicros),retainedImageMicros=conclusive||attempt.imageSettled?attempt.image:Math.max(attempt.image,attempt.admission.heldImageMicros);
      await this.record({eventId:unique(),kind:'terminal',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,outcome:request.outcome,retainedModelMicros,retainedImageMicros,conclusive,candidatePixelDigest:ready?child.candidateDigest:null,reviewReceiptId:conclusive?child.reviewReceiptId:null});
      const receipt:GeneralImageCollectionItemResultReceipt={collectionBinding:child.binding,ledgerId:ledger.admission.ledgerId,ledgerRevision:ledger.revision,taskId:child.taskId,outcome:request.outcome,dispatch:conclusive?'dispatched':'unknown',retained:this.retained(ledger),conclusive,result:ready?result:null,...(!ready&&this.repairTrace(child)?{repair:this.repairTrace(child)!}:{})};child.settled=receipt;this.settledReceipts.set(child.taskId,structuredClone(receipt));return receipt;
    });
  }
  async continue(request:GeneralImageCollectionContinue,signal:AbortSignal):Promise<GeneralImageCollectionReceipt|null>{return await this.exclusive(async()=>{live(signal);const session=this.parent(request),ledger=this.ledgers.get(request.collectionId);if(!session||session.blocked||!ledger||ledger.continued||request.canaryMemberId!==this.canary(ledger))return null;const canary=ledger.attempts.get(request.canaryMemberId);if(!canary||canary.admission.attemptId!==request.canaryAttemptId||canary.terminal?.outcome!=='ready'||canary.terminal.candidatePixelDigest!==request.candidatePixelDigest||canary.terminal.reviewReceiptId!==request.reviewReceiptId)return null;await this.record({eventId:unique(),kind:'continue',collectionId:request.collectionId,canaryAttemptId:request.canaryAttemptId,candidatePixelDigest:request.candidatePixelDigest,reviewReceiptId:request.reviewReceiptId});return this.parent(request)===session?this.receipt(session):null;});}
  async stop(request:GeneralImageCollectionParentRequest,onRevoke:(ids:readonly string[])=>void=()=>{}):Promise<GeneralImageCollectionReceipt|null>{
    const session=this.parent(request);if(!session)return null;session.revoked=true;session.selection?.controller.abort();session.reference?.controller.abort();session.reference?.registry.close();const ids=[...this.children.values()].filter(child=>child.session===session).map(child=>child.taskId);for(const id of ids)this.finish(this.children.get(id)!);onRevoke(ids);
    await this.exclusive(async()=>{const ledger=this.ledgers.get(request.collectionId)!;if(!ledger.stopped)await this.record({eventId:unique(),kind:'stop',collectionId:request.collectionId,executionEpoch:session.epoch});});
    await Promise.allSettled([...this.selectionOperations,...this.referenceOperations].filter(([,owner])=>owner===session).map(([operation])=>operation));return this.receipt(session);
  }
  async retire(request:GeneralImageCollectionRetireRequest,signal:AbortSignal):Promise<GeneralImageCollectionRetireReceipt|null>{
    const old=this.retired.get(request.taskId);if(old)return same(old.collectionBinding,request.collectionBinding)?old:null;
    const child=this.children.get(request.taskId);if(!child||!same(child.binding,request.collectionBinding)||!child.terminal)return null;
    if(!child.settled){const settled=await this.settleItem({version:'general-image-v13',collectionBinding:child.binding,taskId:child.taskId,outcome:'unresolved',result:null,reason:null},signal);if(!settled)return null;}
    return await this.exclusive(async()=>{live(signal);if(this.children.get(child.taskId)!==child)return null;await this.record({eventId:unique(),kind:'retire',collectionId:child.binding.collectionId,attemptId:child.binding.attemptId,taskId:child.taskId});child.source=null;child.candidate=null;child.preparation=null;child.repair?.variants.revoke();child.repair=null;child.releaseCapacity();this.children.delete(child.taskId);const receipt:GeneralImageCollectionRetireReceipt={collectionBinding:child.binding,taskId:child.taskId,retired:true,ledgerRevision:this.ledgers.get(child.binding.collectionId)!.revision};this.retired.set(child.taskId,receipt);return receipt;});
  }
  revokeAll():void{for(const session of this.sessions.values()){session.revoked=true;session.selection?.controller.abort();session.reference?.controller.abort();session.reference?.registry.close();}for(const child of this.children.values())this.finish(child);}
  async close():Promise<void>{this.revokeAll();await Promise.allSettled([...this.selectionOperations.keys(),...this.referenceOperations.keys()]);for(const session of this.sessions.values()){session.revoked=true;session.selection?.controller.abort();session.reference?.controller.abort();session.reference?.registry.close();const ledger=this.ledgers.get(session.manifest.collectionId)!;if(!ledger.stopped)await this.record({eventId:unique(),kind:'stop',collectionId:session.manifest.collectionId,executionEpoch:session.epoch});}for(const child of this.children.values()){this.finish(child);await this.retire({version:'general-image-v13',collectionBinding:child.binding,taskId:child.taskId},new AbortController().signal);}}
}
