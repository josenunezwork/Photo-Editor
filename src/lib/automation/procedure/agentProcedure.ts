/** Closed, local-only reviewed procedure kernel. No provider or local identity enters its IR. */
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';
import { parseAgentImageInspectionRequestV1 } from '@/lib/automation/agent/agentImageInspectionProtocol';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { parseAgentLayerTransformV1 } from '@/lib/automation/agent/layer/agentLayerTransform';
import { parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import { parseAgentManageSelectionV1 } from '@/lib/automation/agent/selection/agentSelection';
import { parseAgentManageLayerStackV1 } from '@/lib/automation/agent/layer/agentLayerStack';
import { parseAgentManageLayerMaskV1 } from '@/lib/automation/agent/layer/agentLayerMask';
import { parseAgentRasterTransformV1 } from '@/lib/automation/agent/agentRasterTransform';
import { parseAgentAddTextLayerV1, parseAgentApplyPortableLookV1, parseAgentResizeCanvasV1 } from '@/lib/automation/agent/recipe/agentRecipeActions';
import { extractAgentPhotoActionV1 } from '@/lib/automation/agent/recipe/agentPhotoAction';
import { AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';

export const AGENT_PROCEDURE_VERSION = 'agent-procedure-v1' as const;
export const MAX_AGENT_PROCEDURE_STEPS = 32;
export const MAX_AGENT_PROCEDURE_MUTATIONS = 16;
export const MAX_AGENT_PROCEDURE_JSON_BYTES = 262_144;
const MAX_AGENT_PROCEDURE_NODES = 8_192;
const MAX_AGENT_PROCEDURE_TEXT_UNITS = 131_072;
const OWN = Object.prototype.hasOwnProperty;
const HASH = /^[a-f0-9]{64}$/;
const STEP_TEXT = /^[A-Za-z0-9][A-Za-z0-9 .:_-]{0,95}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;
const dangerous = new Set(['id','ids','path','paths','file','files','url','urls','authority','credential','credentials','secret','token','password','pixel','pixels','image','images','provider','export','spatial','script','shell','browser','download','overwrite']);
const dangerousWords = new Set([...dangerous].filter((word) => word !== 'id' && word !== 'ids'));
const MAX_REVISION = 2 ** 31 - 1;
type TargetMode = 'required' | 'optional' | 'forbidden';
type Parser = (value: unknown) => unknown | null;
interface RegistryItem { readonly sideEffect: 'none' | 'mutation'; readonly target: TargetMode; readonly parser: Parser; readonly injectLayer: boolean; }
const item = (sideEffect: RegistryItem['sideEffect'], target: TargetMode, parser: Parser, injectLayer = false): RegistryItem => Object.freeze({ sideEffect, target, parser, injectLayer });
const SAFE_PROCEDURE_PHOTO_ACTIONS = new Set<string>(AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1);
const parseProcedurePhotoAction:Parser=(value)=>{
  const parsed=extractAgentPhotoActionV1(value);
  return parsed&&SAFE_PROCEDURE_PHOTO_ACTIONS.has(parsed.action)?parsed:null;
};
export const AGENT_PROCEDURE_REGISTRY = Object.freeze({
  'gimpshop.get_status': item('none','forbidden',(v) => empty(v) ? {} : null),
  'gimpshop.inspect_image': item('none','forbidden',parseAgentImageInspectionRequestV1),
  'gimpshop.apply_recipe': item('mutation','forbidden',parseProcedurePhotoAction),
  'gimpshop.set_layer_properties': item('mutation','required',parseAgentSetLayerPropertiesV1,true),
  'gimpshop.add_adjustment': item('mutation','optional',parseAgentAddAdjustmentV1,true),
  'gimpshop.transform_layer': item('mutation','required',parseAgentLayerTransformV1,true),
  'gimpshop.resize_canvas': item('mutation','forbidden',parseAgentResizeCanvasV1),
  'gimpshop.apply_portable_look': item('mutation','required',parseAgentApplyPortableLookV1,true),
  'gimpshop.add_text_layer': item('mutation','forbidden',parseAgentAddTextLayerV1),
  'gimpshop.manage_effect': item('mutation','optional',parseAgentManageEffectV1,true),
  'gimpshop.manage_selection': item('mutation','forbidden',parseAgentManageSelectionV1),
  'gimpshop.manage_layer_stack': item('mutation','required',parseAgentManageLayerStackV1,true),
  'gimpshop.manage_layer_mask': item('mutation','required',parseAgentManageLayerMaskV1,true),
  'gimpshop.transform_raster_layer': item('mutation','required',parseAgentRasterTransformV1,true),
});
export type AgentProcedureTool = keyof typeof AGENT_PROCEDURE_REGISTRY;
export interface AgentProcedureStep { readonly id: string; readonly title: string; readonly tool: AgentProcedureTool; readonly target?: 'active-layer'; readonly args: Readonly<Record<string, unknown>>; }
export interface AgentProcedureV1 { readonly version: typeof AGENT_PROCEDURE_VERSION; readonly title: string; readonly steps: readonly AgentProcedureStep[]; }
export interface AgentProcedureReceiptV1 { readonly code: 'executed'; readonly tool: AgentProcedureTool; readonly step: string; readonly revisionBefore: number; readonly revisionAfter: number; readonly sideEffect: 'mutation'; }
export interface AgentProcedureUncertainEvidenceV1 { readonly tool: AgentProcedureTool; readonly step: string; readonly revisionBefore: number; readonly revisionAfter: number; readonly attribution: 'unattributed'; }
export interface AgentProcedureUnavailableEvidenceV1 { readonly tool: AgentProcedureTool; readonly step: string; readonly revisionBefore: number; readonly attribution: 'unavailable'; }
export interface AgentProcedureCheckpointV1 { readonly version: typeof AGENT_PROCEDURE_VERSION; readonly digest: string; readonly nextStep: number; readonly revision: number; readonly receipts: readonly AgentProcedureReceiptV1[]; }
export interface AgentProcedureReviewWitnessV1 { readonly digest: string; readonly revision: number; readonly nextStep: number; }
export type AgentProcedureResult =
  | Readonly<{ status:'complete'; receipts:readonly AgentProcedureReceiptV1[] }>
  | Readonly<{ status:'review-required'; checkpoint:AgentProcedureCheckpointV1; receipt:AgentProcedureReceiptV1 }>
  | Readonly<{ status:'attention-required'; code:'execution-failed-during-revision-change'; evidence:AgentProcedureUncertainEvidenceV1 }>
  | Readonly<{ status:'attention-required'; code:'mutation-outcome-unavailable'; evidence:AgentProcedureUnavailableEvidenceV1 }>
  | Readonly<{ status:'attention-required'; code:'observation-failed-after-mutation'|'checkpoint-failed-after-mutation'; receipt:AgentProcedureReceiptV1 }>
  | Readonly<{ status:'stopped'; code:'invalid-procedure'|'invalid-checkpoint'|'review-required'|'cancelled'|'stale'|'observation-failed'|'execution-failed' }>;

function record(value: unknown): Record<string, unknown> | null { if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length) return null; const d=Object.getOwnPropertyDescriptors(value); return Object.values(d).every((x) => x.enumerable && OWN.call(x,'value')) ? value as Record<string,unknown> : null; }
function array(value: unknown, max: number): readonly unknown[] | null { if (!Array.isArray(value)||value.length>max||Object.keys(value).length!==value.length||Object.getOwnPropertySymbols(value).length) return null; const out:unknown[]=[]; for(let i=0;i<value.length;i++){const d=Object.getOwnPropertyDescriptor(value,String(i));if(!d?.enumerable||!OWN.call(d,'value'))return null;out.push(d.value);}return out; }
function empty(value: unknown): boolean { const r=record(value); return !!r&&Object.keys(r).length===0; }
function text(value: unknown): string | null { return typeof value==='string'&&value.length>0&&value.length<=96&&value===value.normalize('NFKC')&&STEP_TEXT.test(value)&&!CONTROL.test(value)?value:null; }
function keyDangerous(key:string):boolean {
  const normalized=key.replace(/[^a-z0-9]/giu,'').toLowerCase();
  const words=key
    .replace(/([a-z0-9])([A-Z])/g,'$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return dangerous.has(normalized)
    || words.some((word)=>dangerousWords.has(word))
    || ['layerid','documentid','projectid','runid','providerid','callid','actionid','userid','accountid'].some((suffix)=>normalized.endsWith(suffix));
}
interface SafeBudget { nodes:number; textUnits:number; }
function safe(value: unknown, seen:WeakSet<object>, budget:SafeBudget, depth=0): unknown | null {
  if(++budget.nodes>MAX_AGENT_PROCEDURE_NODES)return null;
  if(value===null||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return value;
  if(typeof value==='string'){
    budget.textUnits+=value.length;
    return value.length<=2000&&budget.textUnits<=MAX_AGENT_PROCEDURE_TEXT_UNITS&&value===value.normalize('NFKC')&&!CONTROL.test(value)?value:null;
  }
  if(depth>=8||typeof value!=='object'||value===null||seen.has(value))return null;
  seen.add(value);
  const a=array(value,32);
  if(a){
    const out:unknown[]=[];
    for(const v of a){const x=safe(v,seen,budget,depth+1);if(x===null&&v!==null)return null;out.push(x);}
    return Object.freeze(out);
  }
  const r=record(value);
  if(!r||Object.keys(r).length>32)return null;
  const out:Record<string,unknown>={};
  for(const k of Object.keys(r)){
    budget.textUnits+=k.length;
    if(k.length>64||budget.textUnits>MAX_AGENT_PROCEDURE_TEXT_UNITS||CONTROL.test(k)||keyDangerous(k)||k==='__proto__'||k==='constructor'||k==='prototype')return null;
    const x=safe(r[k],seen,budget,depth+1);
    if(x===null&&r[k]!==null)return null;
    out[k]=x;
  }
  return Object.freeze(out);
}
function materialize(step: AgentProcedureStep, active: string|null): unknown|null { const m=AGENT_PROCEDURE_REGISTRY[step.tool]; if(m.injectLayer&&OWN.call(step.args,'layer'))return null; if(m.target==='forbidden')return step.target===undefined?step.args:null; if(m.target==='required'&&step.target!=='active-layer')return null; if(step.target===undefined)return step.args; if(!m.injectLayer)return step.args; if(active===null)return null; return Object.freeze({...step.args,layer:active}); }

export function parseAgentProcedureV1(value: unknown): AgentProcedureV1|null {
  try {
    const r=record(value), raw=r&&array(r.steps,MAX_AGENT_PROCEDURE_STEPS);
    if(!r||Object.keys(r).length!==3||r.version!==AGENT_PROCEDURE_VERSION||!raw||raw.length<1)return null;
    const title=text(r.title);
    if(!title)return null;
    const steps:AgentProcedureStep[]=[];
    const seen=new WeakSet<object>();
    const budget:SafeBudget={nodes:0,textUnits:title.length};
    let mutations=0;
    for(const rawStep of raw){
      const s=record(rawStep);
      if(!s||!['id','title','tool','args'].every(k=>OWN.call(s,k))||Object.keys(s).some(k=>!['id','title','tool','target','args'].includes(k)))return null;
      const id=text(s.id), stepTitle=text(s.title), tool=typeof s.tool==='string'&&OWN.call(AGENT_PROCEDURE_REGISTRY,s.tool)?s.tool as AgentProcedureTool:null, target=s.target===undefined?undefined:s.target==='active-layer'?'active-layer':null;
      if(!id||!stepTitle||!tool||target===null||steps.some(x=>x.id===id))return null;
      budget.textUnits+=id.length+stepTitle.length+tool.length;
      if(budget.textUnits>MAX_AGENT_PROCEDURE_TEXT_UNITS)return null;
      const args=safe(s.args,seen,budget);
      if(!args||Array.isArray(args))return null;
      const m=AGENT_PROCEDURE_REGISTRY[tool];
      if((m.target==='required'&&target!=='active-layer')||(m.target==='forbidden'&&target!==undefined))return null;
      const step=Object.freeze({id,title:stepTitle,tool,...(target?{target}:{}),args:args as Readonly<Record<string,unknown>>});
      const bound=materialize(step,'layer-1');
      if(!bound||!m.parser(bound))return null;
      if(m.sideEffect==='mutation')mutations++;
      steps.push(step);
    }
    if(mutations>MAX_AGENT_PROCEDURE_MUTATIONS)return null;
    const procedure=Object.freeze({version:AGENT_PROCEDURE_VERSION,title,steps:Object.freeze(steps)});
    return new TextEncoder().encode(canonicalStableJson(procedure)).byteLength<=MAX_AGENT_PROCEDURE_JSON_BYTES?procedure:null;
  } catch {
    return null;
  }
}
async function defaultSha256(canonical:string):Promise<string>{
  if(!globalThis.crypto?.subtle)throw new Error('WebCrypto SHA-256 is unavailable.');
  const digest=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest),(byte)=>byte.toString(16).padStart(2,'0')).join('');
}
export async function digestAgentProcedureV1(
  procedure:AgentProcedureV1,
  sha256:(canonical:string)=>Promise<string>=defaultSha256,
):Promise<string>{
  const digest=await sha256(canonicalStableJson(procedure));
  if(!HASH.test(digest))throw new Error('Agent procedure digest is invalid.');
  return digest;
}

export interface AgentProcedureAdapter { observe(): Promise<Readonly<{ok:boolean;revision:number;activeLayerHandle:string|null}>>; execute(tool:AgentProcedureTool,args:unknown):Promise<Readonly<{ok:boolean;revision:number}>>; checkpoint(checkpoint:AgentProcedureCheckpointV1):Promise<boolean>; }
export interface AgentProcedureRunOptions { readonly checkpoint?: unknown; readonly reviewedCheckpoint?: unknown; readonly signal?: AbortSignal; }
function cloneReceipt(value:unknown):AgentProcedureReceiptV1|null{
  const r=record(value);
  if(!r||Object.keys(r).length!==6||r.code!=='executed'||r.sideEffect!=='mutation'||typeof r.step!=='string'||typeof r.tool!=='string'||!OWN.call(AGENT_PROCEDURE_REGISTRY,r.tool)
    ||typeof r.revisionBefore!=='number'||!Number.isSafeInteger(r.revisionBefore)||r.revisionBefore<0||r.revisionBefore>MAX_REVISION
    ||typeof r.revisionAfter!=='number'||!Number.isSafeInteger(r.revisionAfter)||r.revisionAfter<0||r.revisionAfter>MAX_REVISION)return null;
  return Object.freeze({code:'executed',sideEffect:'mutation',step:r.step,tool:r.tool as AgentProcedureTool,revisionBefore:r.revisionBefore,revisionAfter:r.revisionAfter});
}
/** Closed parser for untrusted resume data: it re-derives every receipt against
 * the procedure and digest rather than trusting the stored `nextStep`.
 * Exported by contract, not by accident — ADR 0005 names this module's surface
 * as the closed "parser, digest, checkpoint" trio, and this is the checkpoint
 * third. Keep it exported even while `runAgentProcedureV1` is its only caller;
 * dropping it would narrow a declared parser surface. */
export function parseAgentProcedureCheckpointV1(value:unknown, procedure:AgentProcedureV1, digest:string):AgentProcedureCheckpointV1|null{
  const r=record(value), rs=r&&array(r.receipts,MAX_AGENT_PROCEDURE_MUTATIONS), nextStep=r?.nextStep, finalRevision=r?.revision;
  if(!r||Object.keys(r).length!==5||r.version!==AGENT_PROCEDURE_VERSION||r.digest!==digest||!HASH.test(digest)
    ||typeof nextStep!=='number'||!Number.isSafeInteger(nextStep)||nextStep<1||nextStep>procedure.steps.length
    ||typeof finalRevision!=='number'||!Number.isSafeInteger(finalRevision)||finalRevision<0||finalRevision>MAX_REVISION
    ||!rs||rs.length===0)return null;
  const receipts:AgentProcedureReceiptV1[]=[];
  let expected=0,revision:number|undefined;
  for(const raw of rs){
    const receipt=cloneReceipt(raw);
    if(!receipt)return null;
    while(expected<nextStep&&AGENT_PROCEDURE_REGISTRY[procedure.steps[expected]!.tool].sideEffect==='none')expected++;
    const step=procedure.steps[expected];
    if(!step||receipt.step!==step.id||receipt.tool!==step.tool||receipt.revisionAfter!==receipt.revisionBefore+1||(revision!==undefined&&receipt.revisionBefore!==revision))return null;
    revision=receipt.revisionAfter;
    receipts.push(receipt);
    expected++;
  }
  // The runtime checkpoints immediately after a mutation. Read steps after the
  // last receipt have not run yet and cannot be skipped by checkpoint data.
  if(expected!==nextStep||revision!==finalRevision)return null;
  return Object.freeze({version:AGENT_PROCEDURE_VERSION,digest,nextStep,revision:finalRevision,receipts:Object.freeze(receipts)});
}
function witness(value:unknown, checkpoint:AgentProcedureCheckpointV1):boolean{const r=record(value);return !!r&&Object.keys(r).length===3&&r.digest===checkpoint.digest&&r.revision===checkpoint.revision&&r.nextStep===checkpoint.nextStep;}
function stop(code:Extract<AgentProcedureResult,{status:'stopped'}>['code']):AgentProcedureResult{return Object.freeze({status:'stopped',code});}
function attention(
  code:Extract<AgentProcedureResult,{status:'attention-required';receipt:AgentProcedureReceiptV1}>['code'],
  receipt:AgentProcedureReceiptV1,
):AgentProcedureResult{return Object.freeze({status:'attention-required',code,receipt});}
function uncertain(
  tool:AgentProcedureTool,
  step:string,
  revisionBefore:number,
  revisionAfter:number,
):AgentProcedureResult{return Object.freeze({
  status:'attention-required',
  code:'execution-failed-during-revision-change',
  evidence:Object.freeze({tool,step,revisionBefore,revisionAfter,attribution:'unattributed' as const}),
});}
function unavailable(
  tool:AgentProcedureTool,
  step:string,
  revisionBefore:number,
):AgentProcedureResult{return Object.freeze({
  status:'attention-required',
  code:'mutation-outcome-unavailable',
  evidence:Object.freeze({tool,step,revisionBefore,attribution:'unavailable' as const}),
});}
function observation(value:unknown):Readonly<{ok:boolean;revision:number;activeLayerHandle:string|null}>|null{
  const r=record(value);
  if(!r||Object.keys(r).length!==3||typeof r.ok!=='boolean'||typeof r.revision!=='number'||!Number.isSafeInteger(r.revision)||r.revision<0||r.revision>MAX_REVISION
    ||(r.activeLayerHandle!==null&&(typeof r.activeLayerHandle!=='string'||!/^layer-[1-9][0-9]{0,2}$/.test(r.activeLayerHandle))))return null;
  return Object.freeze({ok:r.ok,revision:r.revision,activeLayerHandle:r.activeLayerHandle as string|null});
}
function execution(value:unknown):Readonly<{ok:boolean;revision:number}>|null{
  const r=record(value);
  if(!r||Object.keys(r).length!==2||typeof r.ok!=='boolean'||typeof r.revision!=='number'||!Number.isSafeInteger(r.revision)||r.revision<0||r.revision>MAX_REVISION)return null;
  return Object.freeze({ok:r.ok,revision:r.revision});
}
async function observe(adapter:AgentProcedureAdapter):Promise<ReturnType<typeof observation>>{
  try{return observation(await adapter.observe());}catch{return null;}
}
async function execute(adapter:AgentProcedureAdapter,tool:AgentProcedureTool,args:unknown):Promise<ReturnType<typeof execution>>{
  try{return execution(await adapter.execute(tool,args));}catch{return null;}
}
/** Reads must preserve revision; after an exactly-one-revision mutation, a persisted review checkpoint is mandatory. */
export async function runAgentProcedureV1(
  input:unknown,
  digest:string,
  adapter:AgentProcedureAdapter,
  options:AgentProcedureRunOptions={},
):Promise<AgentProcedureResult>{
  const procedure=parseAgentProcedureV1(input);
  if(!procedure)return stop('invalid-procedure');
  let computedDigest:string;
  try{computedDigest=await digestAgentProcedureV1(procedure);}catch{return stop('invalid-procedure');}
  if(digest!==computedDigest)return stop('invalid-procedure');
  if(options.signal?.aborted)return stop('cancelled');
  const prior=options.checkpoint===undefined?null:parseAgentProcedureCheckpointV1(options.checkpoint,procedure,digest);
  if(options.checkpoint!==undefined&&!prior)return stop('invalid-checkpoint');
  if(options.reviewedCheckpoint!==undefined&&!prior)return stop('invalid-checkpoint');
  if(prior&&!witness(options.reviewedCheckpoint,prior))return stop('review-required');
  let observed=await observe(adapter);
  if(!observed||!observed.ok)return stop('observation-failed');
  if(prior&&observed.revision!==prior.revision)return stop('stale');
  const receipts=[...(prior?.receipts??[])];
  for(let index=prior?.nextStep??0;index<procedure.steps.length;index++){
    if(options.signal?.aborted)return stop('cancelled');
    const step=procedure.steps[index]!, meta=AGENT_PROCEDURE_REGISTRY[step.tool], args=materialize(step,observed.activeLayerHandle);
    if(!args||!meta.parser(args))return stop('execution-failed');
    const before=observed.revision, run=await execute(adapter,step.tool,args);
    if(!run||!run.ok){
      const afterFailure=await observe(adapter);
      // An adapter can commit natively and then throw or violate its result
      // contract. Only a fresh observation is evidence for that outcome.
      if(!afterFailure||!afterFailure.ok)return meta.sideEffect==='mutation'&&run===null
        ? unavailable(step.tool,step.id,before)
        : stop('execution-failed');
      if(meta.sideEffect==='mutation'&&afterFailure.revision!==before)return uncertain(step.tool,step.id,before,afterFailure.revision);
      if(meta.sideEffect==='none'&&afterFailure.revision!==before)return stop('stale');
      return stop('execution-failed');
    }
    const after=await observe(adapter);
    if(!after||!after.ok){
      if(meta.sideEffect==='mutation'&&run.revision===before+1){
        const receipt=Object.freeze({code:'executed' as const,tool:step.tool,step:step.id,revisionBefore:before,revisionAfter:run.revision,sideEffect:'mutation' as const});
        return attention('observation-failed-after-mutation',receipt);
      }
      return stop('observation-failed');
    }
    observed=after;
    if(meta.sideEffect==='none'){
      if(run.revision!==before||observed.revision!==before)return stop('stale');
      if(options.signal?.aborted)return stop('cancelled');
      continue;
    }
    if(run.revision!==before+1||observed.revision!==run.revision)return stop('stale');
    const receipt=Object.freeze({code:'executed' as const,tool:step.tool,step:step.id,revisionBefore:before,revisionAfter:run.revision,sideEffect:'mutation' as const});
    const next=Object.freeze({version:AGENT_PROCEDURE_VERSION,digest,nextStep:index+1,revision:run.revision,receipts:Object.freeze([...receipts,receipt])});
    let persisted=false;
    try{persisted=await adapter.checkpoint(next)===true;}catch{persisted=false;}
    if(!persisted)return attention('checkpoint-failed-after-mutation',receipt);
    // Cancellation during a mutation cannot erase a committed action. The
    // persisted checkpoint still returns for mandatory human review.
    return Object.freeze({status:'review-required',checkpoint:next,receipt});
  }
  return Object.freeze({status:'complete',receipts:Object.freeze(receipts)});
}
