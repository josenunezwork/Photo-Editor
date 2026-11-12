import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { digestGeneralImageMethodInvocation, validateGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodInvocation, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageAsset, GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionExecutionBinding } from '@/lib/automation/generalImage/collection/collectionTypes';

export interface CollectionRepairVariant {
  readonly variantId:string;
  readonly invocation:GeneralImageMethodInvocation;
  readonly invocationDigest:string;
  readonly changedParameters:readonly Readonly<{name:string;value:number}>[];
}
/** A retained variant is consumed before execution; its serialized identity confers no authority. */
export class CollectionRepairVariants {
  private variant:CollectionRepairVariant|null=null;
  private consumed=false;
  async issue(method:GeneralImageMethodVersion,original:GeneralImageMethodInvocation,allowed:readonly string[],changes:readonly Readonly<{name:string;value:number}>[],source:GeneralImageAsset):Promise<CollectionRepairVariant|null>{
    if(method.definition.schema==='general-image-method-v3'||method.definition.artifact.kind!=='python'||method.definition.referenceSlots.length||original.referenceBindings.length||original.targetRegionId!==undefined||allowed.length<1||allowed.length>8||new Set(allowed).size!==allowed.length||this.variant||this.consumed||changes.length<1||changes.length>2||new Set(changes.map(item=>item.name)).size!==changes.length)return null;
    let last=-1,changed=false;
    for(const item of changes){const index=allowed.indexOf(item.name),definition=method.definition.parameters.find(parameter=>parameter.name===item.name),previous=original.parameters.find(parameter=>parameter.name===item.name);if(index<=last||!definition||definition.type!=='number'||!previous||typeof previous.value!=='number'||!Number.isFinite(item.value)||item.value<definition.min||item.value>definition.max)return null;last=index;changed ||= item.value!==previous.value;}
    if(!changed)return null;
    const invocation={...structuredClone(original),parameters:original.parameters.map(item=>{const replacement=changes.find(change=>change.name===item.name);return replacement?{name:item.name,value:replacement.value}:item;})};
    if(!validateGeneralImageMethodInvocation(method.definition,invocation,[source]))return null;
    const invocationDigest=await digestGeneralImageMethodInvocation(invocation);
    if(this.variant||this.consumed)return null;
    this.variant={variantId:`repair_${randomBytes(16).toString('hex')}`,invocation,invocationDigest,changedParameters:structuredClone(changes)};return structuredClone(this.variant);
  }
  consume(variantId:string,method:GeneralImageMethodVersion,source:GeneralImageAsset,binding:GeneralImageCollectionExecutionBinding,taskId:string):GeneralImageExperimentRequest|null{
    const variant=this.variant;if(!variant||this.consumed||variant.variantId!==variantId||method.definition.artifact.kind!=='python')return null;
    this.consumed=true;this.variant=null;
    return{version:'general-image-v13',taskId,intentEpoch:0,program:method.definition.artifact.program,assets:[source],collectionBinding:binding,method:{definition:method.definition,contentDigest:method.contentDigest,invocation:variant.invocation,invocationDigest:variant.invocationDigest}};
  }
  matches(value:CollectionRepairVariant):boolean{return!!this.variant&&!this.consumed&&isDeepStrictEqual(this.variant,value);}
  revoke():void{this.consumed=true;this.variant=null;}
}
