/** Original-only computed maps use a private legacy raster carrier, never candidate admission. */
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageExperimentDiagnostic, parseGeneralImageProgramReport } from '@/lib/automation/generalImage/protocol';
import { digestGeneralImageDiagnosticRaster, describeGeneralImageDiagnosticRaster } from '@/lib/automation/generalImage/diagnosticRasterProtocol';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA as SCHEMA, GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS as LIMIT, type GeneralImageDiagnosticRasterCapability, type GeneralImageDiagnosticRasterRequest, type GeneralImageDiagnosticRasterDescriptor, type GeneralImageDiagnosticRasterResult } from '@/lib/automation/generalImage/diagnosticRasterTypes';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePreview, type GeneralImageInspectionRect, type GeneralImageExperimentRequest, type GeneralImageProgramReport } from '@/lib/automation/generalImage/types';

interface Options { readonly taskId:string; readonly intentEpoch:number; readonly source:GeneralImageAsset; readonly mask:GeneralImageAsset|null; readonly expiresAt:number; readonly isCurrent:()=>boolean }
export interface DiagnosticRasterOperation { readonly nonce:string }
interface Slot { readonly token:DiagnosticRasterOperation; readonly id:string; readonly request:GeneralImageDiagnosticRasterRequest; state:'reserved'|'running'|'ready'; bytes:Uint8Array|null; descriptor:GeneralImageDiagnosticRasterDescriptor|null }
const refusal=():GeneralImageDiagnosticRasterResult=>({kind:'refused',diagnostic:{stage:'result',code:'invalid-result',exceptionClass:null,programLine:null}});
function pixelDigest(asset:GeneralImageAsset):string {
  const bytes=decodeGeneralImagePixels(asset);if(!bytes)throw new Error('Invalid diagnostic source.');
  try{return createHash('sha256').update(bytes).digest('hex');}finally{bytes.fill(0);}
}
function crop(bytes:Uint8Array,width:number,rect:GeneralImageInspectionRect):Uint8Array {
  const output=new Uint8Array(rect.width*rect.height*4);
  for(let y=0;y<rect.height;y++){const start=((rect.y+y)*width+rect.x)*4;output.set(bytes.subarray(start,start+rect.width*4),y*rect.width*4);}return output;
}
function extractCarrier(value:unknown,source:GeneralImageAsset,rect:GeneralImageInspectionRect):{bytes:Uint8Array;report:GeneralImageProgramReport}|GeneralImageDiagnosticRasterResult {
  const refused=readExactDataRecord(value,{required:['kind','diagnostic']});
  if(refused?.kind==='refused'){const diagnostic=parseGeneralImageExperimentDiagnostic(refused.diagnostic);return diagnostic?{kind:'refused',diagnostic}:refusal();}
  const carrier=readExactDataRecord(value,{required:['kind','pixels','report']});
  const pixels=carrier?readExactDataRecord(carrier.pixels,{required:['width','height','rgbaBase64']}):null;
  const report=carrier?parseGeneralImageProgramReport(carrier.report):null;
  if(carrier?.kind!=='candidate'||!pixels||!report||pixels.width!==source.width||pixels.height!==source.height||typeof pixels.rgbaBase64!=='string')return refusal();
  const bytes=decodeGeneralImagePixels({width:source.width,height:source.height,rgbaBase64:pixels.rgbaBase64});
  if(!bytes)return refusal();
  try{return {bytes:crop(bytes,source.width,rect),report};}finally{bytes.fill(0);}
}
function pngPreview(bytes:Uint8Array,rect:GeneralImageInspectionRect,assetId:string,role:GeneralImagePreview['role'],sourceWidth:number,sourceHeight:number,cropped:boolean):GeneralImagePreview {
  const png=encodeRgba8Png({width:rect.width,height:rect.height,data:bytes});
  try {const dataUrl=`data:image/png;base64,${Buffer.from(png).toString('base64')}`;if(dataUrl.length>1_500_000)throw new Error('Diagnostic preview exceeds limit.');return {assetId,role,width:rect.width,height:rect.height,dataUrl,...(cropped?{crop:{...rect,sourceWidth,sourceHeight}}:{})};}
  finally{png.fill(0);}
}
/** Advertised working/native capabilities and inert method catalogs do not select alternate pixels. */
export function diagnosticRasterOriginalContext(request:GeneralImageModelRequest):boolean {
  return request.role==='planner'&&request.shareEvidence&&!request.loadedMethod&&!request.repairInput&&!request.localRepairInput&&!request.currentRegionInput&&!request.workingReview&&!request.continuationReview&&!request.collectionBinding&&!request.cohortBinding
    &&request.assets.filter(asset=>asset.role==='source').length===1&&!request.assets.some(asset=>asset.role==='reference')
    &&!request.previews.some(preview=>['CURRENT','REPAIR','REPAIR_PARENT','INTERMEDIATE'].includes(preview.assetId));
}
export function diagnosticRasterCapability(ready:boolean):GeneralImageDiagnosticRasterCapability{return {version:SCHEMA,ready,maxCropEdge:512,maxRetained:2};}

export class DiagnosticRasterRegistry {
  #options:Options;
  readonly sourceDigest:string;
  readonly permissionDigest:string|null;
  readonly #slots=new Map<string,Slot>();
  #retired=false;
  constructor(options:Options){this.#options=Object.freeze({...options,source:Object.freeze({...options.source}),mask:options.mask?Object.freeze({...options.mask}):null});this.sourceDigest=pixelDigest(options.source);this.permissionDigest=options.mask?pixelDigest(options.mask):null;}
  #current():boolean {if(this.#retired)return false;let current=false;try{current=Date.now()<this.#options.expiresAt&&this.#options.isCurrent();}catch{current=false;}if(!current)this.retire();return current;}
  retire():void {this.#retired=true;for(const slot of this.#slots.values()){slot.bytes?.fill(0);slot.bytes=null;}this.#slots.clear();this.#options={...this.#options,source:{...this.#options.source,rgbaBase64:''},mask:this.#options.mask?{...this.#options.mask,rgbaBase64:''}:null};}
  active():boolean{return this.#current();}
  available():boolean{return this.#current()&&this.#slots.size<LIMIT.maxRetained;}
  descriptors():readonly GeneralImageDiagnosticRasterDescriptor[]{return this.#current()?[...this.#slots.values()].flatMap(slot=>slot.descriptor?[slot.descriptor]:[]):[];}
  reserve(request:GeneralImageDiagnosticRasterRequest):DiagnosticRasterOperation|null {
    const assets=[this.#options.source,...(this.#options.mask?[this.#options.mask]:[])];
    if(!this.available()||request.taskId!==this.#options.taskId||request.intentEpoch!==this.#options.intentEpoch||request.sourceDigest!==this.sourceDigest||!same(request.assets,assets))return null;
    const retained=[...this.#slots.values()].reduce((sum,slot)=>sum+slot.request.rect.width*slot.request.rect.height,0),pixels=request.rect.width*request.rect.height;
    const inputPixels=assets.reduce((sum,asset)=>sum+asset.width*asset.height,0);
    // Retained maps and their bounded display encodings stay inside the existing task envelopes.
    const encodedAllowance=Buffer.byteLength(JSON.stringify(assets),'utf8')+(retained+pixels)*4+(this.#slots.size+1)*3_000_000+GENERAL_IMAGE_LIMITS.maxProgramCharacters*4;
    if(inputPixels+retained+pixels>GENERAL_IMAGE_LIMITS.maxTotalPixels||encodedAllowance>GENERAL_IMAGE_MAX_WIRE_BYTES)return null;
    const token=Object.freeze({nonce:randomBytes(16).toString('hex')}),id=`diagnostic-${randomBytes(16).toString('hex')}`;
    this.#slots.set(id,{token,id,request:Object.freeze({...request,assets:Object.freeze(assets),rect:Object.freeze({...request.rect})}),state:'reserved',bytes:null,descriptor:null});return token;
  }
  async run(token:DiagnosticRasterOperation,runner:{experiment:(request:GeneralImageExperimentRequest,signal:AbortSignal)=>Promise<unknown>},signal:AbortSignal):Promise<GeneralImageDiagnosticRasterResult>{
    const slot=[...this.#slots.values()].find(value=>value.token===token);
    if(!slot||slot.state!=='reserved'||signal.aborted||!this.#current())return refusal();
    slot.state='running';
    const current=()=>!signal.aborted&&this.#current()&&this.#slots.get(slot.id)===slot;
    let carrier:unknown=null,retained:Uint8Array|null=null;
    try {
      const request:GeneralImageExperimentRequest={version:GENERAL_IMAGE_PROTOCOL,taskId:this.#options.taskId,intentEpoch:this.#options.intentEpoch,program:slot.request.program,assets:[this.#options.source,...(this.#options.mask?[this.#options.mask]:[])]};
      if(!current())return refusal();
      carrier=await runner.experiment(request,signal);
      if(!current())return refusal();
      const extracted=extractCarrier(carrier,this.#options.source,slot.request.rect);carrier=null;
      if('kind' in extracted)return extracted;
      retained=extracted.bytes;const report=extracted.report;
      for(let offset=3;offset<retained.length;offset+=4)if(retained[offset]!==255)return refusal();
      const raster=encodeGeneralImagePixels(slot.request.rect.width,slot.request.rect.height,retained);if(!raster)return refusal();
      const rasterDigest=await digestGeneralImageDiagnosticRaster(raster);
      if(!current())return refusal();
      const record={version:SCHEMA,id:slot.id,taskId:this.#options.taskId,intentEpoch:this.#options.intentEpoch,sourceDigest:this.sourceDigest,sourceWidth:this.#options.source.width,sourceHeight:this.#options.source.height,permissionDigest:this.permissionDigest,rect:slot.request.rect,width:raster.width,height:raster.height,rgbaBase64:raster.rgbaBase64,rasterDigest,label:slot.request.label,encoding:slot.request.encoding,report};
      slot.descriptor=describeGeneralImageDiagnosticRaster(record);slot.bytes=retained;retained=null;slot.state='ready';
      return {kind:'diagnostic-raster',record};
    } finally {carrier=null;retained?.fill(0);if(slot.state!=='ready'&&this.#slots.get(slot.id)===slot)this.#slots.delete(slot.id);}
  }
  async verifyPlannerEvidence(request:GeneralImageModelRequest):Promise<boolean>{
    const provided=request.diagnosticRasters??[],views=request.previews.filter(view=>view.role==='diagnostic'||view.assetId.startsWith('diagnostic-'));
    if(!provided.length&&!views.length)return true;
    if(!diagnosticRasterOriginalContext(request)||!this.#current()||request.taskId!==this.#options.taskId||request.intentEpoch!==this.#options.intentEpoch)return false;
    if(provided.some(value=>!same(value,this.#slots.get(value.id)?.descriptor)))return false;
    let source:Uint8Array|null=null;
    try {
      for(const view of views){
        const slot=this.#slots.get(view.assetId),descriptor=slot?.descriptor;
        if(view.role!=='diagnostic'||!slot?.bytes||!descriptor||!provided.some(value=>value.id===descriptor.id))return false;
        const rect=view.crop?{x:view.crop.x,y:view.crop.y,width:view.crop.width,height:view.crop.height}:descriptor.rect;
        if(view.crop&&(view.crop.sourceWidth!==descriptor.sourceWidth||view.crop.sourceHeight!==descriptor.sourceHeight)||rect.x<descriptor.rect.x||rect.y<descriptor.rect.y||rect.x+rect.width>descriptor.rect.x+descriptor.width||rect.y+rect.height>descriptor.rect.y+descriptor.height)return false;
        const map=crop(slot.bytes,descriptor.width,{...rect,x:rect.x-descriptor.rect.x,y:rect.y-descriptor.rect.y});
        let original:Uint8Array|null=null;
        try {
          if(!same(view,pngPreview(map,rect,descriptor.id,'diagnostic',descriptor.sourceWidth,descriptor.sourceHeight,!!view.crop)))return false;
          source??=decodeGeneralImagePixels(this.#options.source);if(!source)return false;
          original=crop(source,descriptor.sourceWidth,rect);
          const paired=pngPreview(original,rect,this.#options.source.id,'source',descriptor.sourceWidth,descriptor.sourceHeight,true);
          if(!request.previews.some(preview=>same(preview,paired)))return false;
        }finally{map.fill(0);original?.fill(0);}
        if(!this.#current()||this.#slots.get(slot.id)!==slot)return false;
      }
      return this.#current();
    }finally{source?.fill(0);}
  }
}
