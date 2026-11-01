import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { matchesGeneralImageMethodRegionPreparationCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { measureGeneralImageRegion } from '@/lib/automation/generalImage/regionMeasurement';
import { methodRegionPreparationOverlay } from './methodRegionPreparation';
import type { CohortJournal } from './cohortJournal';
import { digestGeneralImageCohortVisualRequirements, verifyGeneralImageCohortAdmission } from '@/lib/automation/generalImage/cohortProtocol';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCohortAdmission, GeneralImageCohortContinue, GeneralImageCohortItemAdmission, GeneralImageCohortItemReceipt, GeneralImageCohortManifest, GeneralImageCohortManifestItem, GeneralImageCohortReceipt, GeneralImageCohortStop } from '@/lib/automation/generalImage/cohortTypes';
import type { GeneralImageAsset, GeneralImageExperimentRequest, GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImagePixels, GeneralImageServiceRequest, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export type { CohortJournal, CohortJournalEvent } from './cohortJournal';
interface Parent { manifest:GeneralImageCohortManifest; manifestDigest:string; admissionId:string; visualRequirementsDigest:string; revoked:boolean; continued:boolean; blocked:boolean; active:number; modelUsed:number; imageUsed:number; usedItems:Set<string> }
export interface CohortChild { state:'admitted'|'preparing'|'prepared'|'executing'|'reviewing'|'terminal'; preparation:GeneralImageMethodRegionPreparationResult|null; readonly parent:Parent; readonly item:GeneralImageCohortManifestItem; readonly taskId:string; source:GeneralImageAsset|null; candidate:GeneralImagePixels|null; candidateDigest:string|null; acceptedDigest:string|null; executing:boolean; executed:boolean; terminal:boolean; uncertain:boolean; expertCalls:number; expertFollowupAllowed:boolean }
export interface CohortReservation { readonly parent:Parent; readonly taskId:string; readonly reservationId:string; readonly category:'model'|'image'; readonly amountMicros:number }
function visibleChange(source:GeneralImagePixels,candidate:GeneralImagePixels):boolean {
  const a=decodeGeneralImagePixels(source), b=decodeGeneralImagePixels(candidate); if(!a || !b || a.length!==b.length) return false;
  for(let i=0;i<a.length;i+=4) {
    if(a[i+3]!==b[i+3]) return true;
    for(let c=0;c<3;c++) if((a[i+c] ?? 0)*(a[i+3] ?? 0)!==(b[i+c] ?? 0)*(b[i+3] ?? 0)) return true;
  }
  return false;
}
const unique = () => `c_${randomBytes(16).toString('hex')}`;
const same = (a:unknown,b:unknown) => JSON.stringify(a) === JSON.stringify(b);
function live(signal:AbortSignal):void { if (signal.aborted) throw new DOMException('Cancelled.','AbortError'); }

/** Owns closed cohort grants and serialized, journal-first aggregate reservations. */
export class GeneralImageCohortBroker {
  private readonly parents = new Map<string,Parent>();
  private readonly children = new Map<string,CohortChild>();
  private gate:Promise<void> = Promise.resolve();
  private healthy = true;
  get ready():boolean { return this.healthy; }
  private async record(event: Parameters<CohortJournal['record']>[0]):Promise<void> {
    if (!this.healthy) throw new Error('Cohort journal unavailable.');
    try { await this.journal.record(event); } catch (error) { this.healthy = false; for (const parent of this.parents.values()) parent.blocked = true; throw error; }
  }
  constructor(private readonly journal:CohortJournal) {}
  private async exclusive<T>(fn:()=>Promise<T>):Promise<T> {
    const before=this.gate; let release!:()=>void; this.gate=new Promise(resolve=>{release=resolve;});
    await before; try { return await fn(); } finally { release(); }
  }
  private parent(receipt:GeneralImageCohortReceipt):Parent|null {
    const p=this.parents.get(receipt.cohortId);
    return p && !p.revoked && p.manifestDigest===receipt.manifestDigest && p.admissionId===receipt.admissionId ? p : null;
  }
  hasTask(taskId:string):boolean { return this.children.has(taskId); }
  child(taskId:string):CohortChild|null { const child=this.children.get(taskId); return child && !child.parent.revoked ? child : null; }
  async admit(admission:GeneralImageCohortAdmission,status:GeneralImageWorkerStatus,signal:AbortSignal):Promise<GeneralImageCohortReceipt|null> {
    if (!await verifyGeneralImageCohortAdmission(admission)) return null;
    live(signal); const manifest=admission.manifest;
    if (!this.healthy || !status.providerReady || status.provider!==status.modelRouting.plannerProvider || !same(manifest.routingPolicy,status.modelRouting) || (manifest.imageService && !same(manifest.imageService,status.imageService))) return null;
    if(manifest.method.definition.schema==='general-image-method-v3' && !matchesGeneralImageMethodRegionPreparationCapability(manifest.method.definition,status.methodRegionPreparation)) return null;
    const requirementsDigest=await digestGeneralImageCohortVisualRequirements(manifest.visualRequirements); live(signal);
    return await this.exclusive(async()=>{
      live(signal);
      if (this.parents.has(manifest.cohortId) || this.journal.events().some(e=>e.kind==='admission' && e.cohortId===manifest.cohortId)) return null;
      const admissionId=unique();
      await this.record({eventId:unique(),kind:'admission',cohortId:manifest.cohortId,manifestDigest:admission.manifestDigest,...manifest.budgets});
      live(signal);
      const parent:Parent={manifest,manifestDigest:admission.manifestDigest,admissionId,visualRequirementsDigest:requirementsDigest,revoked:false,continued:false,blocked:false,active:0,modelUsed:0,imageUsed:0,usedItems:new Set()};
      this.parents.set(manifest.cohortId,parent);
      return {cohortId:manifest.cohortId,manifestDigest:parent.manifestDigest,admissionId};
    });
  }
  async admitItem(request:GeneralImageCohortItemAdmission,signal:AbortSignal):Promise<Readonly<{receipt:GeneralImageCohortItemReceipt;child:CohortChild}>|null> {
    const parent=this.parent(request); if (!parent) return null;
    const item=parent.manifest.items.find(x=>x.itemId===request.itemId);
    if (!item || request.source.width!==item.width || request.source.height!==item.height || await digestGeneralImagePixels(request.source)!==item.sourcePixelDigest) return null;
    live(signal);
    return await this.exclusive(async()=>{
      live(signal); if (this.parent(request)!==parent || parent.blocked || parent.active>=2 || [...this.children.values()].filter(child => !child.terminal).length >= 2 || parent.usedItems.has(item.itemId) || this.children.has(request.taskId) || (!parent.continued && item.itemId!==parent.manifest.items[0]?.itemId)) return null;
      const child:CohortChild={state:'admitted',preparation:null,parent,item,taskId:request.taskId,source:request.source,candidate:null,candidateDigest:null,acceptedDigest:null,executing:false,executed:false,terminal:false,uncertain:false,expertCalls:0,expertFollowupAllowed:false};
      parent.active++; parent.usedItems.add(item.itemId); this.children.set(request.taskId,child);
      return {child,receipt:{cohortId:request.cohortId,manifestDigest:request.manifestDigest,admissionId:request.admissionId,itemId:item.itemId,taskId:request.taskId,sourcePixelDigest:item.sourcePixelDigest,methodContentDigest:parent.manifest.method.contentDigest,invocationDigest:item.invocationDigest,visualRequirementsDigest:parent.visualRequirementsDigest,budgets:parent.manifest.budgets}};
    });
  }
  async stop(request:GeneralImageCohortStop,onRevoke:(ids:readonly string[])=>void = () => {}):Promise<readonly string[]|null> {
    return await this.exclusive(async()=>{ const parent=this.parent(request); if (!parent) return null; parent.revoked=true; const ids=[...this.children.values()].filter(child=>child.parent===parent).map(child=>child.taskId); for(const id of ids) { const child=this.children.get(id); if(child) this.finish(child); } onRevoke(ids); await this.record({eventId:unique(),kind:'revoke',cohortId:request.cohortId,manifestDigest:request.manifestDigest}); return ids; });
  }
  async continue(request:GeneralImageCohortContinue,signal:AbortSignal):Promise<boolean> {
    return await this.exclusive(async()=>{ live(signal); const parent=this.parent(request); const child=this.children.get(request.canaryTaskId); if (!parent || parent.blocked || parent.continued || !child || child.parent!==parent || child.item.itemId!==parent.manifest.items[0]?.itemId || child.item.itemId!==request.canaryItemId || child.acceptedDigest!==request.candidatePixelDigest) return false; parent.continued=true; return true; });
  }
  beginPreparation(child:CohortChild, request:GeneralImageMethodRegionPreparationRequest):boolean {
    const binding=request.cohortBinding; const p=child.parent;
    if (p.revoked || p.blocked || child.terminal || child.state!=='admitted' || !child.source || !binding || request.intentEpoch!==0 || request.taskId!==child.taskId || binding.cohortId!==p.manifest.cohortId || binding.manifestDigest!==p.manifestDigest || binding.admissionId!==p.admissionId || binding.itemId!==child.item.itemId || request.protectionMask!==null || !isDeepStrictEqual(request.source,child.source) || !isDeepStrictEqual(request.method,p.manifest.method) || !isDeepStrictEqual(request.invocation,child.item.invocation) || request.invocationDigest!==child.item.invocationDigest || p.manifest.method.definition.schema!=='general-image-method-v3') return false;
    child.state='preparing';
    return true;
  }
  prepared(child:CohortChild,result:GeneralImageMethodRegionPreparationResult):boolean {
    if (child.parent.revoked || child.parent.blocked || child.terminal || child.state!=='preparing' || result.receipt.taskId!==child.taskId || result.receipt.intentEpoch!==0 || result.receipt.sourceDigest!==child.item.sourcePixelDigest || result.receipt.methodContentDigest!==child.parent.manifest.method.contentDigest || result.receipt.originalInvocationDigest!==child.item.invocationDigest) return false;
    child.preparation=structuredClone(result); child.state='prepared'; return true;
  }
  private exactMethod(child:CohortChild,method:GeneralImageExperimentRequest['method']):boolean {
    const m=child.parent.manifest.method; const prepared=child.preparation;
    if (!method || method.contentDigest!==m.contentDigest || !same(method.definition,m.definition) || (method.serviceContextDigest??null)!==child.parent.manifest.serviceContextDigest) return false;
    return m.definition.schema==='general-image-method-v3'
      ? child.state==='prepared' && !!prepared && isDeepStrictEqual(method.preparation,prepared.receipt) && method.invocationDigest===prepared.receipt.resolvedInvocationDigest && isDeepStrictEqual(method.invocation,prepared.invocation)
      : child.state==='admitted' && method.preparation===undefined && method.invocationDigest===child.item.invocationDigest && same(method.invocation,child.item.invocation);
  }
  private beginExecution(child:CohortChild):boolean {
    if (child.parent.revoked || child.parent.blocked || child.terminal || child.executing || child.executed) return false;
    child.executing=true; child.state='executing'; return true;
  }
  async allowExperiment(child:CohortChild,request:GeneralImageExperimentRequest):Promise<boolean> {
    if (child.parent.blocked || child.terminal || child.executed || child.executing || request.intentEpoch!==0 || child.parent.manifest.method.definition.artifact.kind!=='python' || !this.exactMethod(child,request.method) || request.assets.length!==1 || !child.source || !same(request.assets[0],child.source) || !this.beginExecution(child)) return false;
    const valid=await digestGeneralImagePixels(request.assets[0]!)===child.item.sourcePixelDigest;
    if (!valid || child.parent.revoked || child.terminal) { this.finish(child); return false; }
    return true;
  }
  async allowImage(child:CohortChild,request:GeneralImageServiceRequest):Promise<boolean> {
    const target=child.preparation?.receipt.targetRegionId;
    if (child.parent.blocked || child.terminal || child.executed || child.executing || request.intentEpoch!==0 || child.parent.manifest.method.definition.artifact.kind!=='image-service' || !this.exactMethod(child,request.method) || request.mask!==null || request.targetRegionId!==target || !child.source || !same(request.source,child.source) || !same(request.imageService,child.parent.manifest.imageService) || !this.beginExecution(child)) return false;
    const valid=await digestGeneralImagePixels(request.source)===child.item.sourcePixelDigest;
    if (!valid || child.parent.revoked || child.terminal) { this.finish(child); return false; }
    return true;
  }
  async candidate(child:CohortChild,pixels:GeneralImagePixels):Promise<boolean> {
    if (child.parent.revoked || child.terminal || !child.source || pixels.width!==child.source.width || pixels.height!==child.source.height) return false;
    if(child.parent.manifest.method.definition.schema==='general-image-method-v3' && (child.state!=='executing' || !child.preparation)) return false;
    const measurement=measureGeneralImageCandidate(child.source,pixels,child.preparation?.effectiveMask ?? null); if (!measurement || measurement.changedPixels===0 || (child.preparation && measurement.maxOutsideMaskDelta!==0) || !visibleChange(child.source,pixels)) return false;
    const before=decodeGeneralImagePixels(child.source), after=decodeGeneralImagePixels(pixels);
    if(!before || !after || ((child.preparation || child.parent.manifest.method.definition.artifact.kind==='image-service') && before.some((value,index)=>index%4===3 && value!==after[index]))) return false;
    const digest=await digestGeneralImagePixels(pixels); if (child.parent.revoked || child.terminal) return false;
    child.candidate=pixels; child.candidateDigest=digest; child.executed=true; child.executing=false; child.state='reviewing'; return true;
  }
  finish(child:CohortChild):void { if (!child.terminal) { child.terminal=true; child.state='terminal'; child.executing=false; child.preparation=null; child.parent.active=Math.max(0,child.parent.active-1); child.source=null; child.candidate=null; } }
  block(child:CohortChild):void { child.parent.blocked=true; this.finish(child); }
  async criticRequest(child:CohortChild,request:GeneralImageModelRequest):Promise<GeneralImageModelRequest|null> {
    const p=child.parent; const binding=request.cohortBinding; const candidate=child.candidate; const sourceAsset=child.source; const prepared=child.preparation;
    const reference=prepared ? (()=>{const {alpha8Base64:_alpha,...metadata}=prepared.region;return {...metadata,overlayPreviewId:prepared.region.id};})() : null;
    if (child.terminal || !sourceAsset || !candidate || !child.candidateDigest || request.role!=='critic' || request.intentEpoch!==0 || !binding || binding.cohortId!==p.manifest.cohortId || binding.itemId!==child.item.itemId || binding.candidatePixelDigest!==child.candidateDigest || request.goal!==p.manifest.goal || !same(request.requirements,p.manifest.visualRequirements) || !request.shareEvidence || request.imageServicesAllowed || request.userDirections.length || request.feedback || request.browserRegionMeasurement || request.browserCompositionEvidence || request.step!==1 || request.routingPolicyId!==p.manifest.routingPolicy.policyId || request.assets.length!==1 || request.assets[0]?.id!=='source') return null;
    if (request.regions?.length && (!reference || request.regions.length!==1 || !isDeepStrictEqual(request.regions[0],reference))) return null;
    const overlay=prepared ? methodRegionPreparationOverlay(sourceAsset,prepared.effectiveMask) : null;
    if (prepared && !overlay) return null;
    if (request.previews.some(preview=>!(preview.role==='source' && preview.assetId==='source' || preview.role==='candidate' || preview.role==='region' && reference && overlay && preview.assetId===reference.id && request.regions?.length===1))) return null;
    const canary = child.item.itemId === p.manifest.items[0]?.itemId;
    if (canary && (request.routing.route !== 'expert-critic' || request.routing.reason !== 'cohort-canary')) return null;
    if (request.routing.route==='expert-critic') { if ((!canary && (!child.uncertain || request.routing.reason !== 'uncertain-review')) || child.expertCalls >= 2 || (child.expertCalls === 1 && (!child.expertFollowupAllowed || request.remainingInspections !== 0))) return null; child.expertCalls++; child.expertFollowupAllowed=false; }
    else if (request.routing.route!=='critic' || child.uncertain) return null;
    const previews=[]; let source=false; let result=false; let regionPreview=false;
    for (const preview of request.previews) {
      if (preview.role==='source' && preview.assetId==='source') source=true;
      else if (preview.role==='candidate') result=true;
      else if (preview.role==='region' && reference && overlay && preview.assetId===reference.id && request.regions?.length===1) regionPreview=true;
      else return null;
      const pixels=preview.role==='source' ? sourceAsset : preview.role==='region' ? overlay! : candidate;
      previews.push(preview.crop ? await createGeneralImagePreviewCrop(pixels,preview.assetId,preview.role,preview.crop) : await createGeneralImagePreview(pixels,preview.assetId,preview.role));
    }
    if (!source || !result || p.revoked || child.terminal) return null;
    const measurement=measureGeneralImageCandidate(sourceAsset,candidate,child.preparation?.effectiveMask ?? null); if (!measurement || !measurement.changedPixels) return null;
    if (!prepared) return { ...request, previews, browserMeasurement:measurement };
    const regionMeasurement=await measureGeneralImageRegion({source:sourceAsset,candidate,region:prepared.region,protectionMask:null,taskId:child.taskId,intentEpoch:0});
    const effectiveMaskDigest=await digestGeneralImagePixels(prepared.effectiveMask);
    if (!regionMeasurement || !overlay || !reference || effectiveMaskDigest!==prepared.receipt.effectiveMaskSha256 || p.revoked || child.terminal || child.preparation!==prepared) return null;
    if (!regionPreview) previews.push(await createGeneralImagePreview(overlay,reference.id,'region'));
    if (p.revoked || child.terminal) return null;
    return { ...request, previews, browserMeasurement:measurement, regions:[reference], browserRegionMeasurement:regionMeasurement };
  }
  reviewed(child:CohortChild,result:GeneralImageModelTurnResult):void {
    if (child.parent.revoked || child.terminal) return;
    if (result.proposal.kind === 'inspect') { if (child.expertCalls === 1) child.expertFollowupAllowed=true; else if (child.expertCalls >= 2) this.finish(child); return; }
    if (result.proposal.kind !== 'critique') { this.finish(child); return; }
    const proposal=result.proposal;
    if (proposal.verdict==='uncertain' && child.expertCalls === 0) { child.uncertain=true; return; }
    if (proposal.verdict==='accept' && (child.item.itemId !== child.parent.manifest.items[0]?.itemId || (child.expertCalls > 0 && result.receipt.route === 'expert-critic')) && proposal.metRequirementIds?.length===child.parent.manifest.visualRequirements.length && new Set(proposal.metRequirementIds).size===proposal.metRequirementIds.length && child.parent.manifest.visualRequirements.every(req=>proposal.metRequirementIds?.includes(req.id)) && !(proposal.unmetRequirementIds?.length)) child.acceptedDigest=child.candidateDigest;
    this.finish(child);
  }
  async reserve(child:CohortChild,category:'model'|'image',amountMicros:number,signal:AbortSignal):Promise<CohortReservation|null> {
    return await this.exclusive(async()=>{
      live(signal); const p=child.parent; const budgets=p.manifest.budgets;
      if (!this.healthy || p.revoked || p.blocked || child.terminal || !Number.isSafeInteger(amountMicros) || amountMicros<1 || (category==='model' ? p.modelUsed+amountMicros>budgets.modelMicros : p.imageUsed+amountMicros>budgets.imageMicros) || p.modelUsed+p.imageUsed+amountMicros>budgets.totalMicros) return null;
      const reservationId=unique();
      await this.record({eventId:unique(),kind:'reserve',cohortId:p.manifest.cohortId,taskId:child.taskId,reservationId,category,amountMicros});
      if (signal.aborted || p.revoked || p.blocked || child.terminal) { await this.record({eventId:unique(),kind:'settle',cohortId:p.manifest.cohortId,reservationId,actualMicros:0}); return null; }
      if(category==='model') p.modelUsed+=amountMicros; else p.imageUsed+=amountMicros;
      await this.record({eventId:unique(),kind:'dispatch',cohortId:p.manifest.cohortId,reservationId});
      return {parent:p,taskId:child.taskId,reservationId,category,amountMicros};
    });
  }
  async settle(reservation:CohortReservation,actualMicros:number):Promise<void> {
    await this.exclusive(async()=>{ const actual=Math.max(reservation.amountMicros,actualMicros); if(actual>reservation.amountMicros){ const delta=actual-reservation.amountMicros; if(reservation.category==='model') reservation.parent.modelUsed+=delta; else reservation.parent.imageUsed+=delta; reservation.parent.blocked=true; } await this.record({eventId:unique(),kind:'settle',cohortId:reservation.parent.manifest.cohortId,reservationId:reservation.reservationId,actualMicros:actual}); });
  }
}
