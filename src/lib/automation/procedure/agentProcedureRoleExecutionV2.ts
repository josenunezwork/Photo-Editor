import type { Document } from '@/model/Document';
import type { HistoryState } from '@/state/history';
import { commandPublishedForDocument } from '@/state/editorStore';
import { parseAgentImageInspectionRequestV1, type AgentImageInspectionRequest } from '@/lib/automation/agent/agentImageInspectionProtocol';
import { claimAgentProcedureRoleMutationV2, completeAgentProcedureRoleMutationClaimV2, executeAgentProcedureRoleSetLayerPropertiesClaimV2, releaseAgentProcedureRoleMutationClaimV2, resolveAgentProcedureRoleV2, revokeAgentProcedureRoleAuthorityV2, type AgentProcedureRoleAuthorityV2 } from './agentProcedureRoleBindingV2';
import { AGENT_PROCEDURE_V2_REGISTRY, digestAgentProcedureV2, parseAgentProcedureCheckpointV2, parseAgentProcedureReviewWitnessV2, type AgentProcedureCheckpointV2, type AgentProcedureReceiptV2, type AgentProcedureV2 } from './agentProcedureV2';

export interface AgentProcedureRoleExecutionSnapshotV2 { readonly document: Document | null; readonly documentEpoch: number; readonly generation: number; readonly history: HistoryState; }
export interface AgentProcedureReviewBoundaryV2 { readonly checkpoint: AgentProcedureCheckpointV2; readonly authority: AgentProcedureRoleAuthorityV2; }
export interface AgentProcedureRoleExecutionAdapterV2 {
  snapshot: () => AgentProcedureRoleExecutionSnapshotV2;
  getStatus: () => unknown;
  inspectImage?: (request: AgentImageInspectionRequest & Readonly<{ documentId: string; expectedDocument: Document; expectedRevision: number }>) => Promise<unknown>;
  persistReviewBoundary: (boundary: AgentProcedureReviewBoundaryV2) => boolean;
  /** Controller read-back is required by mounted callers; omitted only in isolated read-only tests. */
  installedAuthority?: () => AgentProcedureRoleAuthorityV2 | null;
}
export interface AgentProcedureRoleRunOptionsV2 { readonly checkpoint?: unknown; readonly reviewedCheckpoint?: unknown; readonly expectedPreviewDigest?: string; readonly signal?: AbortSignal; }
type StopCode = 'invalid-procedure'|'invalid-authority'|'invalid-checkpoint'|'review-required'|'cancelled'|'stale'|'read-unavailable'|'execution-failed';
type AttentionCode = 'mutation-outcome-unavailable'|'execution-failed-during-revision-change'|'observation-failed-after-mutation'|'authority-advance-failed-after-mutation'|'checkpoint-failed-after-mutation';
export type AgentProcedureRoleExecutionResultV2 = Readonly<{status:'complete';receipts:readonly AgentProcedureReceiptV2[]}>|Readonly<{status:'review-required';checkpoint:AgentProcedureCheckpointV2;authority:AgentProcedureRoleAuthorityV2;receipt:AgentProcedureReceiptV2}>|Readonly<{status:'attention-required';code:AttentionCode;receipt?:AgentProcedureReceiptV2}>|Readonly<{status:'stopped';code:StopCode}>;
const f=<T extends object>(x:T):Readonly<T>=>Object.freeze(Object.assign(Object.create(null),x)) as Readonly<T>;
/** Do not dispatch through Array.prototype at this trust boundary. */
const copyIndexed=<T>(items:{readonly length:number;readonly [index:number]:T}):T[]=>{const length=items.length;if(!Number.isSafeInteger(length)||length<0)throw Error('invalid array');const copy:T[]=new Array<T>(length);/* Detach before the first index write: Array.prototype["0"] may be poisoned. */Object.setPrototypeOf(copy,null);for(let index=0;index<length;index+=1)copy[index]=items[index]!;return copy;};
const fa=<T>(items:readonly T[]):readonly T[]=>{const copy=copyIndexed(items);Object.setPrototypeOf(copy,null);return Object.freeze(copy);};
/** Checkpoint admission deliberately accepts ordinary descriptor-checked arrays. */
const wireArray=<T>(items:readonly T[]):readonly T[]=>Object.freeze(copyIndexed(items));
const appendIndexed=<T>(items:readonly T[],item:T):readonly T[]=>{const copy=copyIndexed(items);copy[copy.length]=item;return copy;};
const containsReference=<T>(items:readonly T[],needle:T):boolean=>{for(let index=0;index<items.length;index+=1)if(items[index]===needle)return true;return false;};
const allRolesResolve=(procedure:AgentProcedureV2,authority:AgentProcedureRoleAuthorityV2,snapshot:AgentProcedureRoleExecutionSnapshotV2):boolean=>{for(let index=0;index<procedure.roles.length;index+=1){const role=procedure.roles[index]!;if(!resolveAgentProcedureRoleV2(authority,snapshot.document,role.key,snapshot.documentEpoch,snapshot.generation).ok)return false;}return true;};
const stopped=(code:StopCode):AgentProcedureRoleExecutionResultV2=>f({status:'stopped' as const,code});
const attention=(code:AttentionCode,receipt?:AgentProcedureReceiptV2):AgentProcedureRoleExecutionResultV2=>f({status:'attention-required' as const,code,...(receipt?{receipt}:{})});
const snap=(a:AgentProcedureRoleExecutionAdapterV2):AgentProcedureRoleExecutionSnapshotV2|null=>{try{const s=a.snapshot();return s&&s.document&&Number.isSafeInteger(s.documentEpoch)&&Number.isSafeInteger(s.generation)?s:null}catch{return null}};
const same=(a:AgentProcedureRoleExecutionSnapshotV2,b:AgentProcedureRoleExecutionSnapshotV2|null)=>!!b&&a.document===b.document&&a.documentEpoch===b.documentEpoch&&a.generation===b.generation&&a.document?.revision===b.document?.revision;
const revoke=(x:AgentProcedureRoleAuthorityV2)=>{revokeAgentProcedureRoleAuthorityV2(x);};

/** Single reviewed invocation: reads, at most one mutation, atomic checkpoint, then return. */
export async function runAgentProcedureRoleExecutionV2(procedure: AgentProcedureV2, procedureDigest: string, authority: AgentProcedureRoleAuthorityV2, adapter: AgentProcedureRoleExecutionAdapterV2, options: AgentProcedureRoleRunOptionsV2 = {}): Promise<AgentProcedureRoleExecutionResultV2> {
  const initial=snap(adapter);
  if(!initial||options.signal?.aborted){revoke(authority);return stopped(options.signal?.aborted?'cancelled':'stale');}
  try { if(await digestAgentProcedureV2(procedure)!==procedureDigest||authority.procedureDigest!==procedureDigest) {revoke(authority);return stopped('invalid-procedure');} } catch {revoke(authority);return stopped('invalid-procedure');}
  if(!allRolesResolve(procedure,authority,initial)){revoke(authority);return stopped('invalid-authority');}
  let start=0, receipts:AgentProcedureReceiptV2[]=[];
  if(options.checkpoint!==undefined){const cp=parseAgentProcedureCheckpointV2(options.checkpoint,procedure,procedureDigest,authority.bindingDigest);if(!cp||cp.revision!==initial.document!.revision){revoke(authority);return stopped('invalid-checkpoint');}if(!options.expectedPreviewDigest||!parseAgentProcedureReviewWitnessV2(options.reviewedCheckpoint,cp,options.expectedPreviewDigest)){return stopped('review-required');}try{start=cp.nextStep;receipts=copyIndexed(cp.receipts);}catch{revoke(authority);return stopped('invalid-checkpoint');}}
  for(let index=start;index<procedure.steps.length;index++){
    const step=procedure.steps[index]!; const item=AGENT_PROCEDURE_V2_REGISTRY[step.tool];
    if(options.signal?.aborted){revoke(authority);return stopped('cancelled');}
    if(item.sideEffect==='none'){
      try {
        if(step.tool==='gimpshop.get_status') adapter.getStatus();
        else {const request=parseAgentImageInspectionRequestV1(step.args);if(!request||!adapter.inspectImage)throw Error();await adapter.inspectImage({documentId:initial.document!.id,expectedDocument:initial.document!,expectedRevision:initial.document!.revision,...request});}
      } catch {revoke(authority);return stopped('read-unavailable');}
      if(!same(initial,snap(adapter))){revoke(authority);return stopped('stale');} continue;
    }
    if(step.tool!=='gimpshop.set_layer_properties'||!step.target){revoke(authority);return stopped('execution-failed');}
    const claim=claimAgentProcedureRoleMutationV2(authority,initial.document,step.target.role,initial.documentEpoch,initial.generation);
    if(!claim){revoke(authority);return stopped('stale');}
    let outcome;try{outcome=await executeAgentProcedureRoleSetLayerPropertiesClaimV2(claim,initial.document,initial.documentEpoch,initial.generation,step.args,{signal:options.signal,assertActive:()=>!options.signal?.aborted&&same(initial,snap(adapter))});}catch{const now=snap(adapter);releaseAgentProcedureRoleMutationClaimV2(claim);return same(initial,now)?stopped('execution-failed'):attention(now?'execution-failed-during-revision-change':'mutation-outcome-unavailable');}
    const after=snap(adapter), command=after?.document?commandPublishedForDocument(after.document):null;
    const published=!!after&&!!after.document&&after.document!==initial.document&&after.document.id===initial.document!.id&&after.document.revision===initial.document!.revision+1&&after.documentEpoch===initial.documentEpoch+1&&after.generation===initial.generation&&!!command&&after.history.undoStack[after.history.undoStack.length-1]===command&&!containsReference(initial.history.undoStack,command);
    if(!outcome||outcome.code!=='committed'||!published||outcome.revisionBefore!==initial.document!.revision||outcome.revisionAfter!==initial.document!.revision+1){const unchanged=same(initial,after)&&after?.history===initial.history&&commandPublishedForDocument(initial.document)===command;releaseAgentProcedureRoleMutationClaimV2(claim);if(unchanged)return stopped('execution-failed');return after?attention(published?'observation-failed-after-mutation':'execution-failed-during-revision-change'):attention('mutation-outcome-unavailable');}
    const receipt=f({code:'executed' as const,tool:'gimpshop.set_layer_properties' as const,step:step.id,targetRole:step.target.role,revisionBefore:initial.document!.revision,revisionAfter:after.document!.revision,sideEffect:'mutation' as const});
    const advanced=completeAgentProcedureRoleMutationClaimV2(claim,after.document!,after.documentEpoch);if(!advanced.ok)return attention('authority-advance-failed-after-mutation',receipt);
    const checkpoint=f({version:procedure.version,procedureDigest,bindingDigest:advanced.authority.bindingDigest,nextStep:index+1,revision:after.document!.revision,receipts:wireArray(appendIndexed(receipts,receipt))}) as AgentProcedureCheckpointV2;
    try{if(!adapter.persistReviewBoundary({checkpoint,authority:advanced.authority})){revoke(advanced.authority);return attention('checkpoint-failed-after-mutation',receipt);}}catch{revoke(advanced.authority);return attention('checkpoint-failed-after-mutation',receipt);}
    /* `complete…Claim` has already revalidated every private pair against the exact next document. Re-resolving through the V1 handle parser here would reopen an ambient-array boundary after the receipt is built. */
    const installedAuthority=adapter.installedAuthority?.();const installed=snap(adapter);if(!installed||((adapter.installedAuthority!==undefined)&&installedAuthority!==advanced.authority)||installed.document!==after.document||installed.documentEpoch!==after.documentEpoch||installed.generation!==advanced.authority.generation){revoke(advanced.authority);return attention('checkpoint-failed-after-mutation',receipt);}
    return f({status:'review-required' as const,checkpoint,authority:advanced.authority,receipt});
  }
  revoke(authority);return f({status:'complete' as const,receipts:fa(receipts)});
}
