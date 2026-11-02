import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import { GeneralImageContinuationReviews } from './generalImageContinuationReview';
const pixels=encodeGeneralImagePixels(1,1,new Uint8Array([10,20,30,255]))!;
const source:GeneralImageAsset={id:'source',name:'Original',role:'source',...pixels};
const candidate=(id:string):GeneralImageCandidate=>({id,pixels:{...pixels},summary:'Result',measurement:measureGeneralImageCandidate(source,pixels,null)!,hardChecks:'passed',review:'revise',reviewSummary:'Revise',reviewRevision:0,requirementIds:[],metRequirementIds:[]});
const context={taskId:'task',intentEpoch:0,source,mask:null};
describe('one borrowed continuation review parent',()=>{
 it('keeps exact input pixels independently of incidental parent/child selection or review status',()=>{
  const state=new GeneralImageContinuationReviews();const parent=candidate('parent');const child=candidate('child');
  expect(state.canCapture(parent,[parent],null,[source])).toBe(true);
  const captured=state.capture({...context,candidate:parent,outputId:'parent-output',scopeDigest:'a'.repeat(64)});
  const proof={outputId:'child-output',scopeDigest:'a'.repeat(64),candidate:child.pixels};expect(state.bindChild(captured,child,proof)).toBe(true);
  const binding=state.binding({...child,review:'accepted'},proof,context,[{...parent,review:'unreviewed'},{...child,review:'accepted'}]);
  expect(binding?.parent).toBe(parent.pixels);expect(Object.keys(binding!)).toEqual(['version','parentOutputId','parent']);expect(state.pinnedParentId()).toBe(parent.id);
 });
 it('requires the exact registered child/scope and still-retained parent without inventing lineage',()=>{
  const state=new GeneralImageContinuationReviews();const parent=candidate('parent');const child=candidate('child');const captured=state.capture({...context,candidate:parent,outputId:'parent-output',scopeDigest:'a'.repeat(64)});
  expect(state.bindChild(captured,child,{outputId:'child-output',scopeDigest:'b'.repeat(64),candidate:child.pixels})).toBe(false);
  const proof={outputId:'child-output',scopeDigest:'a'.repeat(64),candidate:child.pixels};state.bindChild(captured,child,proof);
  expect(state.binding(child,proof,context,[child])).toBeUndefined();expect(state.binding(child,proof,{...context,intentEpoch:1},[parent,child])).toBeUndefined();
  expect(state.binding(child,{...proof,candidate:{...child.pixels}},context,[parent,child])).toBeUndefined();
  state.retire(child.id);expect(state.pinnedParentId()).toBeNull();expect(state.binding(child,proof,context,[parent,child])).toBeUndefined();
 });
 it('checks retained candidate and combined review pixel capacity before paid work',()=>{
  const state=new GeneralImageContinuationReviews();const parent=candidate('parent');
  expect(state.canCapture(parent,[],null,[source])).toBe(false);
  const entries=[parent,...Array.from({length:GENERAL_IMAGE_LIMITS.maxCandidates-1},(_,index)=>candidate(`other-${index}`))];expect(state.canCapture(parent,entries,'other-0',[source])).toBe(true);
  expect(state.canCapture(parent,[...entries,candidate('overflow')],null,[source])).toBe(false);
  const big={...parent,pixels:{...parent.pixels,width:2048,height:1400}};expect(state.canCapture(big,[big],null,[{...source,width:2048,height:1400}])).toBe(false);
 });
 it('borrows immutable ORIGINAL without a candidate slot and emits only its pixel wrapper for canonical review',()=>{
  const state=new GeneralImageContinuationReviews();const child=candidate('child');
  expect(state.canCapture({id:'source',pixels:source},[],null,[source])).toBe(true);
  expect(state.canCapture({id:'source',pixels:{...source}},[],null,[source])).toBe(false);
  const captured=state.capture({...context,candidate:{id:'source',pixels:source},outputId:'source',scopeDigest:'a'.repeat(64)});
  const proof={outputId:'child-output',scopeDigest:'a'.repeat(64),candidate:child.pixels};expect(state.bindChild(captured,child,proof)).toBe(true);
  const binding=state.binding(child,proof,context,[child]);expect(binding?.parentOutputId).toBe('source');
  expect(Object.keys(binding!.parent)).toEqual(['width','height','rgbaBase64']);expect(binding?.parent.rgbaBase64).toBe(source.rgbaBase64);
  expect(state.binding(child,proof,context,[child])?.parent).toBe(binding?.parent);
 });
 it('preflights the unchanged full critic accounting even when ORIGINAL needs no extra Python source array',()=>{
  const state=new GeneralImageContinuationReviews();const large={...source,width:2000,height:1500};
  expect(state.canCapture({id:'source',pixels:large},[],null,[large])).toBe(false);
 });
 it('drops unfinished dispatches and replaces the one active association instead of retaining a parent chain',()=>{
  const state=new GeneralImageContinuationReviews();const parent=candidate('parent');const child=candidate('child');const captured=state.capture({...context,candidate:parent,outputId:'parent-output',scopeDigest:'a'.repeat(64)});
  state.discardPending();expect(state.pinnedParentId()).toBeNull();expect(state.bindChild(captured,child,{outputId:'child-output',scopeDigest:'a'.repeat(64),candidate:child.pixels})).toBe(false);
  const active=state.capture({...context,candidate:parent,outputId:'parent-output',scopeDigest:'a'.repeat(64)});const proof={outputId:'child-output',scopeDigest:'a'.repeat(64),candidate:child.pixels};state.bindChild(active,child,proof);state.discardPending();expect(state.binding(child,proof,context,[parent,child])).toBeDefined();
  state.capture({...context,candidate:child,outputId:'child-output',scopeDigest:'a'.repeat(64)});expect(state.binding(child,proof,context,[parent,child])).toBeUndefined();state.reset();expect(state.pinnedParentId()).toBeNull();
 });
});
