/** Registered-output maps consume passive read witnesses and never enter candidate admission. */
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageExperimentRequest, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA as SCHEMA, type GeneralImageDiagnosticCandidateCapability, type GeneralImageDiagnosticCandidateRequest, type GeneralImageDiagnosticCandidateDescriptor, type GeneralImageDiagnosticCandidateResult, type GeneralImageDiagnosticCandidateTarget } from '@/lib/automation/generalImage/diagnosticCandidateTypes';
import { describeGeneralImageDiagnosticCandidate, digestGeneralImageDiagnosticCandidateRaster } from '@/lib/automation/generalImage/diagnosticCandidateProtocol';
import { getDiagnosticOutputReadIdentity, type ResolvedDiagnosticOutput, type DiagnosticOutputReadWitness, type DiagnosticOutputReadIdentity } from './workingInputRegistry';
import { DiagnosticMapBudget, type DiagnosticMapReservation } from './diagnosticBudget';
import { cropDiagnosticRaster, diagnosticPngPreview, extractDiagnosticCarrier } from './diagnosticRaster';
interface Options { readonly source:GeneralImageAsset; readonly mask:GeneralImageAsset|null; readonly witness:DiagnosticOutputReadWitness; readonly budget:DiagnosticMapBudget; readonly isCurrent:()=>boolean }
interface Slot { request:GeneralImageDiagnosticCandidateRequest|null; readonly reservation:DiagnosticMapReservation; readonly id:string; state:'reserved'|'running'|'ready'; bytes:Uint8Array|null; observed:Uint8Array|null; descriptor:GeneralImageDiagnosticCandidateDescriptor|null }
const refused=():GeneralImageDiagnosticCandidateResult=>({kind:'refused',diagnostic:{stage:'result',code:'invalid-result',exceptionClass:null,programLine:null}});
export function diagnosticCandidateCapability(ready:boolean):GeneralImageDiagnosticCandidateCapability{return {version:SCHEMA,ready,maxCropEdge:512,maxRetained:2};}
export function diagnosticCandidateTarget(identity:DiagnosticOutputReadIdentity):GeneralImageDiagnosticCandidateTarget {
  const {outputId,scopeDigest,observationRevision,observedPixelDigest,observedPngDigest,width,height}=identity;return {outputId,scopeDigest,observationRevision,observedPixelDigest,observedPngDigest,width,height};
}
export function diagnosticCandidateContext(request:GeneralImageModelRequest):boolean {
  return request.role==='planner'&&request.shareEvidence&&!request.loadedMethod&&!request.currentRegionInput&&!request.workingReview&&!request.continuationReview&&!request.collectionBinding&&!request.cohortBinding&&request.assets.filter(asset=>asset.role==='source').length===1&&!request.assets.some(asset=>asset.role==='reference');
}
export class DiagnosticCandidateRegistry {
  #options:Options|null;
  readonly identity:DiagnosticOutputReadIdentity;
  readonly #slots=new Map<object,Slot>();
  constructor(options:Options){const identity=getDiagnosticOutputReadIdentity(options.witness);if(!identity)throw Error('Diagnostic output expired.');this.identity=identity;this.#options=options;}
  active():boolean {const options=this.#options;return !!options&&options.isCurrent()&&getDiagnosticOutputReadIdentity(options.witness)===this.identity;}
  available():boolean{return this.active()&&this.#options!.budget.remaining>0;}
  descriptors():readonly GeneralImageDiagnosticCandidateDescriptor[]{return this.active()?[...this.#slots.values()].flatMap(slot=>slot.descriptor?[slot.descriptor]:[]):[];}
  retire():void {this.#options=null;for(const slot of this.#slots.values()){slot.bytes?.fill(0);slot.bytes=null;slot.observed?.fill(0);slot.observed=null;if(slot.state!=='running')slot.reservation.releaseAfterClear();}this.#slots.clear();}
  reserve(request:GeneralImageDiagnosticCandidateRequest,resolved:ResolvedDiagnosticOutput):object|null {
    const options=this.#options,identity=this.identity;
    if(!options||!this.available()||request.taskId!==identity.taskId||request.intentEpoch!==identity.intentEpoch||request.sourceDigest!==identity.sourceDigest||request.selection.outputId!==identity.outputId||request.selection.scopeDigest!==identity.scopeDigest||request.selection.observationRevision!==identity.observationRevision||getDiagnosticOutputReadIdentity(resolved.witness)!==identity||!same(request.selection.pixels,resolved.pixels)||!same(request.assets,[options.source,...(options.mask?[options.mask]:[])]))return null;
    const assets=[options.source,...(options.mask?[options.mask]:[]),request.selection.pixels];
    const reservation=options.budget.reserve({inputPixels:assets.reduce((sum,asset)=>sum+asset.width*asset.height,0),inputBytes:Buffer.byteLength(JSON.stringify(assets),'utf8'),mapPixels:2*request.rect.width*request.rect.height,previewBytes:4_500_000});
    if(!reservation)return null;
    const token=Object.freeze({});this.#slots.set(token,{request,reservation,id:`diagnostic-map-${randomBytes(16).toString('hex')}`,state:'reserved',bytes:null,observed:null,descriptor:null});return token;
  }
  async run(token:object,runner:{experiment:(request:GeneralImageExperimentRequest,signal:AbortSignal)=>Promise<unknown>},signal:AbortSignal):Promise<GeneralImageDiagnosticCandidateResult>{
    const slot=this.#slots.get(token),options=this.#options;
    if(!slot||slot.state!=='reserved'||!slot.request)return refused();
    const request=slot.request;
    if(!options||signal.aborted||!this.active()){this.#slots.delete(token);slot.reservation.releaseAfterClear();return refused();}
    slot.state='running';const current=()=>!signal.aborted&&this.active()&&this.#slots.get(token)===slot;
    let carrier:unknown=null,bytes:Uint8Array|null=null,observedCrop:Uint8Array|null=null;
    try {
      carrier=await runner.experiment({version:GENERAL_IMAGE_PROTOCOL,taskId:this.identity.taskId,intentEpoch:this.identity.intentEpoch,program:request.program,assets:[options.source,...(options.mask?[options.mask]:[]),{...request.selection.pixels,id:'OBSERVED',name:'Observed output',role:'reference'}]},signal);
      if(!current())return refused();
      const extracted=extractDiagnosticCarrier(carrier,options.source,request.rect);carrier=null;
      if('kind' in extracted)return extracted;
      bytes=extracted.bytes;for(let offset=3;offset<bytes.length;offset+=4)if(bytes[offset]!==255)return refused();
      const observedBytes=decodeGeneralImagePixels(request.selection.pixels);if(!observedBytes)return refused();
      try{observedCrop=cropDiagnosticRaster(observedBytes,options.source.width,request.rect);}finally{observedBytes.fill(0);}
      const raster=encodeGeneralImagePixels(request.rect.width,request.rect.height,bytes);if(!raster)return refused();
      const rasterDigest=await digestGeneralImageDiagnosticCandidateRaster(raster);if(!current())return refused();
      const {width:_width,height:_height,...target}=diagnosticCandidateTarget(this.identity);
      const record={version:SCHEMA,id:slot.id,taskId:this.identity.taskId,intentEpoch:this.identity.intentEpoch,sourceDigest:this.identity.sourceDigest,sourceWidth:options.source.width,sourceHeight:options.source.height,permissionDigest:this.identity.permissionDigest,basis:{...target,kind:'original-output' as const,basisId:this.identity.basisId},rect:request.rect,...raster,rasterDigest,label:request.label,encoding:request.encoding,report:extracted.report};
      slot.descriptor=describeGeneralImageDiagnosticCandidate(record);slot.bytes=bytes;slot.observed=observedCrop;bytes=null;observedCrop=null;slot.state='ready';return {kind:'diagnostic-candidate',record};
    }finally{carrier=null;bytes?.fill(0);observedCrop?.fill(0);slot.request=null;const assets=[options.source,...(options.mask?[options.mask]:[])];slot.reservation.settleInputAfterClear(assets.reduce((sum,asset)=>sum+asset.width*asset.height,0),Buffer.byteLength(JSON.stringify(assets),'utf8'));if(slot.state!=='ready'){this.#slots.delete(token);slot.reservation.releaseAfterClear();}}
  }
  verifyPlannerEvidence(request:GeneralImageModelRequest):boolean {
    const options=this.#options,descriptors=request.diagnosticCandidates??[];
    const views=request.previews.filter(view=>view.role==='diagnostic-map'||view.role==='diagnostic-output'||view.assetId.startsWith('diagnostic-map-')||view.assetId.startsWith('diagnostic-output-'));
    if(!options||!this.active()||!diagnosticCandidateContext(request)||request.taskId!==this.identity.taskId||request.intentEpoch!==this.identity.intentEpoch||descriptors.some(record=>!same(record,[...this.#slots.values()].find(slot=>slot.id===record.id)?.descriptor)))return false;
    const seen=new Set<object>();let source:Uint8Array|null=null;
    try {
      for(const view of views.filter(view=>view.role==='diagnostic-map')){
        const slot=[...this.#slots.values()].find(value=>value.id===view.assetId),record=slot?.descriptor;
        if(!slot?.bytes||!slot.observed||!record||!descriptors.some(value=>value.id===record.id))return false;
        source??=decodeGeneralImagePixels(options.source);if(!source)return false;
        const original=cropDiagnosticRaster(source,options.source.width,record.rect);
        try {
          const map=diagnosticPngPreview(slot.bytes,record.rect,record.id,'diagnostic-map',options.source.width,options.source.height,true);
          const paired=diagnosticPngPreview(original,record.rect,options.source.id,'source',options.source.width,options.source.height,true);
          const observedPreview=diagnosticPngPreview(slot.observed,record.rect,this.identity.basisId,'diagnostic-output',options.source.width,options.source.height,true);
          const actual=request.previews.find(value=>same(value,observedPreview));
          if(!same(view,map)||!actual||!request.previews.some(value=>same(value,paired)))return false;seen.add(view);seen.add(actual);
        }finally{original.fill(0);}
      }
      return views.every(view=>seen.has(view))&&this.active();
    }finally{source?.fill(0);}
  }
}
