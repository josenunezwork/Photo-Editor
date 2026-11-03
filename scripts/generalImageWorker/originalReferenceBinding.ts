/** Per-call ORIGINAL disclosure binds an actual host grant and consumed working input, never wire markers. */
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageOriginalReferenceAdmission } from '@/lib/automation/generalImage/originalReferenceProtocol';
import type { GeneralImageOriginalReferenceAdmission } from '@/lib/automation/generalImage/originalReferenceTypes';
import type { GeneralImageAsset, GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { prepareGeminiSelectedReference, GEMINI_SELECTED_REFERENCE_ROLE, GEMINI_SELECTED_REFERENCE_SHARING, type PreparedGeminiSelectedReference } from './geminiSelectedReferenceContext';
import { getWorkingImageExecutionIdentity, type WorkingImageExecutionWitness } from './workingInputRegistry';
export interface OriginalReferenceCall { readonly callId:string }
interface RecordEntry { readonly request:GeneralImageServiceRequest; readonly requestDigest:string; readonly recipientDigest:string; readonly grantIdentity:object; readonly current:()=>boolean; prepared:PreparedGeminiSelectedReference|null; sent:boolean; outboundDigest:string|null; outboundBytes:number|null }
const calls=new WeakMap<OriginalReferenceCall,RecordEntry>();
const digest=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
function pixelDigest(pixels:GeneralImageAsset):string|null {const bytes=decodeGeneralImagePixels(pixels);if(!bytes)return null;try{return digest(bytes);}finally{bytes.fill(0);}}
export interface OriginalReferenceHostOptions {
  readonly taskId:string; readonly original:GeneralImageAsset; readonly admission:GeneralImageOriginalReferenceAdmission;
  readonly grantIdentity:object; readonly expiresAt:number; readonly isCurrent:()=>boolean;
}
export interface OriginalReferenceHost {
  prepare(request:GeneralImageServiceRequest,execution:WorkingImageExecutionWitness,signal:AbortSignal):OriginalReferenceCall|null;
  release(call:OriginalReferenceCall):void;
}
/** The service constructs this only from its immutable admitted task source and explicit sharing coverage. */
export function createOriginalReferenceHost(options:OriginalReferenceHostOptions):OriginalReferenceHost {
  const admission=parseGeneralImageOriginalReferenceAdmission(options.admission),original=Object.freeze({...options.original});
  if(!admission||original.role!=='source'||original.id!==admission.sourceAssetId||original.width!==admission.width||original.height!==admission.height||pixelDigest(original)!==admission.sourceSha256||!Number.isSafeInteger(options.expiresAt)||options.expiresAt<=Date.now())throw Error('Original reference sharing is not admitted.');
  const owned=new Set<OriginalReferenceCall>();
  let issued=false;
  const live=()=>Date.now()<options.expiresAt&&options.isCurrent();
  return Object.freeze({
    prepare(request:GeneralImageServiceRequest,execution:WorkingImageExecutionWitness,signal:AbortSignal):OriginalReferenceCall|null {
      const identity=getWorkingImageExecutionIdentity(execution);
      if(issued||signal.aborted||!live()||!identity||request.taskId!==options.taskId||identity.taskId!==options.taskId||request.intentEpoch!==identity.intentEpoch||identity.sourceSha256!==admission.sourceSha256||request.reference?.source!=='ORIGINAL'||request.method||request.collectionBinding||request.targetRegionId!==undefined||!same(request.imageService,admission.imageService)||request.maxCostMicros!==admission.imageService.maxCostMicrosPerCall||pixelDigest(request.source)!==identity.targetPixelDigest||(request.mask?pixelDigest(request.mask):null)!==identity.effectiveMaskSha256)return null;
      const current=()=>!signal.aborted&&live()&&getWorkingImageExecutionIdentity(execution)===identity;
      issued=true;
      const prepared=prepareGeminiSelectedReference({sharing:GEMINI_SELECTED_REFERENCE_SHARING,taskId:request.taskId,intentEpoch:request.intentEpoch,targetPixelSha256:identity.targetPixelDigest,targetWidth:request.source.width,targetHeight:request.source.height,maskPixelSha256:identity.effectiveMaskSha256,reference:{assetId:original.id,role:GEMINI_SELECTED_REFERENCE_ROLE,purpose:'Compare immutable ORIGINAL scene identity and detail while editing the independently admitted working target.',width:original.width,height:original.height,rgbaBase64:original.rgbaBase64,pixelSha256:admission.sourceSha256}});
      if(!current())return null;
      const call=Object.freeze({callId:randomBytes(16).toString('hex')});
      calls.set(call,{request,requestDigest:digest(JSON.stringify(request)),recipientDigest:admission.recipientDigest,grantIdentity:options.grantIdentity,current,prepared,sent:false,outboundDigest:null,outboundBytes:null});owned.add(call);return call;
    },
    release(call:OriginalReferenceCall):void {if(!owned.delete(call))return;const entry=calls.get(call);if(entry)entry.prepared=null;calls.delete(call);},
  });
}
function admitted(call:OriginalReferenceCall,request:GeneralImageServiceRequest,recipientDigest:string,signal:AbortSignal):RecordEntry|null {
  const entry=calls.get(call);
  return entry&&!entry.sent&&entry.prepared&&!signal.aborted&&entry.request===request&&entry.requestDigest===digest(JSON.stringify(request))&&entry.recipientDigest===recipientDigest&&entry.current()?entry:null;
}
export function resolveOriginalReferenceCall(call:OriginalReferenceCall,request:GeneralImageServiceRequest,recipientDigest:string,signal:AbortSignal):PreparedGeminiSelectedReference|null {
  return admitted(call,request,recipientDigest,signal)?.prepared??null;
}
/** Exact outbound bytes consume the call synchronously immediately before the adapter's fetch. */
export function consumeOriginalReferenceSend(call:OriginalReferenceCall,request:GeneralImageServiceRequest,recipientDigest:string,body:string,maxBytes:number,signal:AbortSignal):boolean {
  const entry=admitted(call,request,recipientDigest,signal),bytes=Buffer.byteLength(body,'utf8');
  if(!entry||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>48*1024*1024||bytes<1||bytes>maxBytes)return false;
  entry.outboundDigest=digest(body);entry.outboundBytes=bytes;entry.sent=true;return true;
}
