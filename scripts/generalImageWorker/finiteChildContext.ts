import type { GeneralImageImageReceipt, GeneralImageExperimentRequest, GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImagePixels, GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageCollectionBroker } from './collectionBroker';

export interface FiniteChildReservation { settleImage(receipt:GeneralImageImageReceipt):Promise<void>; settle(actualMicros:number):Promise<void> }
export interface FiniteChildContext {
  readonly taskId:string;
  readonly kind:'collection';
  readonly terminal:boolean;
  readonly dispatchSignal:AbortSignal;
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
/** Adapts a collection broker's child to the service's finite-child port; the broker keeps its private parent and member authority. */
export function finiteChildContext(taskId:string,collection:GeneralImageCollectionBroker|null):FiniteChildContext|null {
  const collectionChild=collection?.child(taskId);
  if(collection&&collectionChild){const child=collectionChild;return{taskId,kind:'collection',dispatchSignal:child.session.dispatch.signal,get terminal(){return child.terminal;},current:()=>collection.current(child),finish:()=>collection.finish(child),block:()=>collection.block(child),criticRequest:request=>collection.criticRequest(child,request),reviewed:result=>collection.reviewed(child,result),allowExperiment:request=>collection.allowExperiment(child,request),allowImage:request=>collection.allowImage(child,request),candidate:pixels=>collection.candidate(child,pixels),beginPreparation:request=>collection.beginPreparation(child,request),prepared:result=>collection.prepared(child,result),reserve:async(category,amount,signal)=>{const reservation=await collection.reserve(child,category,amount,signal);return reservation?{settleImage:receipt=>collection.settleImage(reservation,receipt),settle:actual=>collection.settle(reservation,actual)}:null;}};}
  return null;
}
