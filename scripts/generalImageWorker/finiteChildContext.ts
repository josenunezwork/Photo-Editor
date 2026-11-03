import type { GeneralImageExperimentRequest, GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImagePixels, GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageCohortBroker } from './cohortBroker';
import type { GeneralImageCollectionBroker } from './collectionBroker';

export interface FiniteChildReservation { settle(actualMicros:number):Promise<void> }
export interface FiniteChildContext {
  readonly taskId:string;
  readonly kind:'cohort'|'collection';
  readonly terminal:boolean;
  current():boolean;
  finish():void;
  block():void;
  criticRequest(request:GeneralImageModelRequest):Promise<GeneralImageModelRequest|null>;
  reviewed(result:GeneralImageModelTurnResult):Promise<void>;
  allowExperiment(request:GeneralImageExperimentRequest):Promise<boolean>;
  allowImage(request:GeneralImageServiceRequest):Promise<boolean>;
  candidate(pixels:GeneralImagePixels):Promise<boolean>;
  beginPreparation(request:GeneralImageMethodRegionPreparationRequest):boolean;
  prepared(result:GeneralImageMethodRegionPreparationResult):boolean;
  reserve(category:'model'|'image',amountMicros:number,signal:AbortSignal):Promise<FiniteChildReservation|null>;
}
/** Source-neutral dispatch preserves each broker's distinct private parent and member authority. */
export function finiteChildContext(taskId:string,cohort:GeneralImageCohortBroker|null,collection:GeneralImageCollectionBroker|null):FiniteChildContext|null {
  const collectionChild=collection?.child(taskId);
  if(collection&&collectionChild){const child=collectionChild;return{taskId,kind:'collection',get terminal(){return child.terminal;},current:()=>collection.current(child),finish:()=>collection.finish(child),block:()=>collection.block(child),criticRequest:request=>collection.criticRequest(child,request),reviewed:result=>collection.reviewed(child,result),allowExperiment:request=>collection.allowExperiment(child,request),allowImage:request=>collection.allowImage(child,request),candidate:pixels=>collection.candidate(child,pixels),beginPreparation:request=>collection.beginPreparation(child,request),prepared:result=>collection.prepared(child,result),reserve:async(category,amount,signal)=>{const reservation=await collection.reserve(child,category,amount,signal);return reservation?{settle:actual=>collection.settle(reservation,actual)}:null;}};}
  const cohortChild=cohort?.child(taskId);
  if(cohort&&cohortChild){const child=cohortChild;return{taskId,kind:'cohort',get terminal(){return child.terminal;},current:()=>cohort.child(taskId)===child&&!child.parent.blocked&&Date.now()<child.parent.expires,finish:()=>cohort.finish(child),block:()=>cohort.block(child),criticRequest:request=>cohort.criticRequest(child,request),reviewed:async result=>{cohort.reviewed(child,result);},allowExperiment:request=>cohort.allowExperiment(child,request),allowImage:request=>cohort.allowImage(child,request),candidate:pixels=>cohort.candidate(child,pixels),beginPreparation:request=>cohort.beginPreparation(child,request),prepared:result=>cohort.prepared(child,result),reserve:async(category,amount,signal)=>{const reservation=await cohort.reserve(child,category,amount,signal);return reservation?{settle:actual=>cohort.settle(reservation,actual)}:null;}};}
  return null;
}
