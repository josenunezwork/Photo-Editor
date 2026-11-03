/** Both diagnostic bases share the task's retained-map and existing transport envelopes. */
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from '@/lib/automation/generalImage/protocol';
export interface DiagnosticMapReservation { readonly releaseAfterClear:()=>void; readonly settleInputAfterClear:(pixels:number,bytes:number)=>void }
interface Charge { readonly inputPixels:number; readonly inputBytes:number; readonly mapPixels:number; readonly previewBytes:number }
export class DiagnosticMapBudget {
  readonly #charges=new Map<DiagnosticMapReservation,Charge>();
  #retired=false;

  get remaining():number{return this.#retired?0:Math.max(0,2-this.#charges.size);}
  reserve(charge:Charge):DiagnosticMapReservation|null {
    if(this.remaining===0||Object.values(charge).some(value=>!Number.isSafeInteger(value)||value<0)||charge.mapPixels<1||charge.mapPixels>2*512*512)return null;
    const values=[...this.#charges.values(),charge];
    const pixels=Math.max(0,...values.map(value=>value.inputPixels))+values.reduce((sum,value)=>sum+value.mapPixels,0);
    const bytes=Math.max(0,...values.map(value=>value.inputBytes))+values.reduce((sum,value)=>sum+value.mapPixels*4+value.previewBytes,0)+GENERAL_IMAGE_LIMITS.maxProgramCharacters*4;
    if(pixels>GENERAL_IMAGE_LIMITS.maxTotalPixels||bytes>GENERAL_IMAGE_MAX_WIRE_BYTES)return null;
    const token=Object.freeze({releaseAfterClear:()=>{this.#charges.delete(token);},settleInputAfterClear:(pixels:number,bytes:number)=>{const current=this.#charges.get(token);if(current&&Number.isSafeInteger(pixels)&&Number.isSafeInteger(bytes)&&pixels>=0&&bytes>=0&&pixels<=current.inputPixels&&bytes<=current.inputBytes)this.#charges.set(token,Object.freeze({...current,inputPixels:pixels,inputBytes:bytes}));}});this.#charges.set(token,Object.freeze({...charge}));return token;
  }
  retire():void{this.#retired=true;}
}
