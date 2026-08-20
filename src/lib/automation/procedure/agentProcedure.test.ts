import { describe, expect, it } from 'vitest';
import { AGENT_PROCEDURE_REGISTRY, MAX_AGENT_PROCEDURE_JSON_BYTES, MAX_AGENT_PROCEDURE_MUTATIONS, MAX_AGENT_PROCEDURE_STEPS, digestAgentProcedureV1, parseAgentProcedureV1, runAgentProcedureV1, type AgentProcedureRunOptions } from './agentProcedure';

const step=(id:string,tool:string,args:Record<string,unknown>,target?:'active-layer')=>({id,title:`Step ${id}`,tool,...(target?{target}:{}),args});
const plan=(steps:unknown[])=>({version:'agent-procedure-v1',title:'Reviewed procedure',steps});
function adapter(state:{revision:number;active:string|null;calls:string[]; failCheckpoint?:boolean; readMutates?:boolean; jump?:boolean}) { return { observe:async()=>({ok:true,revision:state.revision,activeLayerHandle:state.active}), execute:async(tool:string,args:unknown)=>{state.calls.push(tool+JSON.stringify(args));if(tool!=='gimpshop.get_status'&&tool!=='gimpshop.inspect_image')state.revision+=state.jump?2:1;else if(state.readMutates)state.revision++;return {ok:true,revision:state.revision};},checkpoint:async()=>!state.failCheckpoint }; }
async function run(input:unknown,state:Parameters<typeof adapter>[0],options:AgentProcedureRunOptions={}){
  const parsed=parseAgentProcedureV1(input);
  if(!parsed)return runAgentProcedureV1(input,'0'.repeat(64),adapter(state),options);
  return runAgentProcedureV1(input,await digestAgentProcedureV1(parsed),adapter(state),options);
}

describe('reviewed agent procedure kernel',()=>{
  it('accepts a mixed eight-step procedure and 32/16 exactly, rejecting 33/17',()=>{
    const mixed=plan([step('status','gimpshop.get_status',{}),step('inspect','gimpshop.inspect_image',{scope:'document',metrics:['contrast']}),step('selection','gimpshop.manage_selection',{operation:'clear'}),step('resize','gimpshop.resize_canvas',{width:10,height:10,anchor:'center'}),step('text','gimpshop.add_text_layer',{content:'Hello'}),step('hide','gimpshop.set_layer_properties',{visible:false},'active-layer'),step('flip','gimpshop.transform_raster_layer',{operation:'flip-horizontal'},'active-layer'),step('status2','gimpshop.get_status',{})]);
    expect(parseAgentProcedureV1(mixed)).not.toBeNull();
    const reads=Array.from({length:16},(_,i)=>step(`r${i}`,'gimpshop.get_status',{})); const writes=Array.from({length:16},(_,i)=>step(`w${i}`,'gimpshop.manage_selection',{operation:'clear'}));
    expect(parseAgentProcedureV1(plan([...reads,...writes]))).not.toBeNull(); expect(parseAgentProcedureV1(plan([...reads,...writes,step('x','gimpshop.get_status',{})]))).toBeNull(); expect(parseAgentProcedureV1(plan([...reads.slice(0,15),...writes,step('x','gimpshop.manage_selection',{operation:'clear'})]))).toBeNull(); expect(MAX_AGENT_PROCEDURE_STEPS).toBe(32);expect(MAX_AGENT_PROCEDURE_MUTATIONS).toBe(16);
  });
  it('has valid and invalid parser parity fixtures for each closed registry tool',()=>{
    const fixtures:Record<string,[Record<string,unknown>, 'active-layer'|undefined]>={
      'gimpshop.get_status':[{},undefined],'gimpshop.inspect_image':[{scope:'document',metrics:['contrast']},undefined],'gimpshop.apply_recipe':[{steps:[{type:'apply-photo-action',action:'dehaze'}]},undefined],'gimpshop.set_layer_properties':[{visible:false},'active-layer'],'gimpshop.add_adjustment':[{action:'add',target:'document',op:'exposure',params:{exposure:1}},undefined],'gimpshop.transform_layer':[{operation:'center',target:'canvas'},'active-layer'],'gimpshop.resize_canvas':[{width:10,height:10,anchor:'center'},undefined],'gimpshop.apply_portable_look':[{presetId:'vivid'},'active-layer'],'gimpshop.add_text_layer':[{content:'Hello'},undefined],'gimpshop.manage_effect':[{action:'add',target:'document',op:'exposure'},undefined],'gimpshop.manage_selection':[{operation:'clear'},undefined],'gimpshop.manage_layer_stack':[{action:'rename',name:'Layer'},'active-layer'],'gimpshop.transform_raster_layer':[{operation:'flip-horizontal'},'active-layer'],
    };
    // Correct the final tuple without exposing a provider-shaped handle in the procedure.
    fixtures['gimpshop.transform_raster_layer']=[{operation:'flip-horizontal'},'active-layer'];
    for(const [tool,[args,target]] of Object.entries(fixtures)){expect(AGENT_PROCEDURE_REGISTRY[tool as keyof typeof AGENT_PROCEDURE_REGISTRY]).toBeDefined();expect(parseAgentProcedureV1(plan([step('one',tool,args,target)])),tool).not.toBeNull();expect(parseAgentProcedureV1(plan([step('one',tool,{...args,providerCallId:'x'},target)])),tool).toBeNull();}
    expect(parseAgentProcedureV1(plan([step('unsafe','gimpshop.apply_recipe',{steps:[{type:'apply-photo-action',action:'content-aware-fill'}]})]))).toBeNull();
    expect(parseAgentProcedureV1(plan([step('context','gimpshop.apply_recipe',{steps:[{type:'apply-photo-action',action:'match-color-to-below'}]})]))).toBeNull();
  });
  it('rejects imported layer handles for every tool whose layer binding is injected locally',()=>{
    const fixtures:readonly [string,Record<string,unknown>][]=[
      ['gimpshop.set_layer_properties',{visible:false}],
      ['gimpshop.add_adjustment',{action:'add',target:'layer',op:'exposure',params:{exposure:1}}],
      ['gimpshop.transform_layer',{operation:'center',target:'canvas'}],
      ['gimpshop.apply_portable_look',{presetId:'vivid'}],
      ['gimpshop.manage_effect',{action:'add',target:'layer',op:'exposure'}],
      ['gimpshop.manage_layer_stack',{action:'rename',name:'Layer'}],
      ['gimpshop.transform_raster_layer',{operation:'flip-horizontal'}],
    ];
    for(const [tool,args] of fixtures){
      expect(AGENT_PROCEDURE_REGISTRY[tool as keyof typeof AGENT_PROCEDURE_REGISTRY].injectLayer,tool).toBe(true);
      expect(parseAgentProcedureV1(plan([step('bound',tool,args,'active-layer')])),tool).not.toBeNull();
      expect(parseAgentProcedureV1(plan([step('guessed',tool,{...args,layer:'layer-99'},'active-layer')])),tool).toBeNull();
    }
  });
  it('rejects accessors, null-proto, cycles, shared refs, thenables and normalized dangerous keys',()=>{
    const getter=step('a','gimpshop.get_status',{});Object.defineProperty(getter,'title',{enumerable:true,get:()=> 'bad'});expect(parseAgentProcedureV1(plan([getter]))).toBeNull();
    const nullProto=Object.create(null);nullProto.operation='clear';expect(parseAgentProcedureV1(plan([step('a','gimpshop.manage_selection',nullProto)]))).toBeNull();
    const cycle:Record<string,unknown>={};cycle.x=cycle; const shared={x:1}; for(const args of [cycle,{a:shared,b:shared},{then:()=>undefined},{providerCallId:'x'},{filePath:'x'},{exportUrl:'x'},{spatialTarget:'x'}])expect(parseAgentProcedureV1(plan([step('a','gimpshop.manage_selection',args)]))).toBeNull();
    const sharedAcrossSteps={operation:'clear'};
    expect(parseAgentProcedureV1(plan([step('a','gimpshop.manage_selection',sharedAcrossSteps),step('b','gimpshop.manage_selection',sharedAcrossSteps)]))).toBeNull();
    const oversized={value:'x'.repeat(2000)};
    const branching=(depth:number):unknown=>depth===0?oversized:{a:branching(depth-1),b:branching(depth-1)};
    expect(parseAgentProcedureV1(plan([step('a','gimpshop.manage_selection',branching(8) as Record<string,unknown>)]))).toBeNull();
    expect(MAX_AGENT_PROCEDURE_JSON_BYTES).toBe(262_144);
  });
  it('is async, reobserves, persists, rebinds, and cannot chain mutation without a witness',async()=>{
    const input=plan([step('read','gimpshop.get_status',{}),step('hide','gimpshop.set_layer_properties',{visible:false},'active-layer'),step('clear','gimpshop.manage_selection',{operation:'clear'})]);const state={revision:4,active:'layer-1',calls:[] as string[]};const first=await run(input,state);expect(first.status).toBe('review-required');expect(state.calls).toHaveLength(2);expect(state.calls[1]).toContain('layer-1');if(first.status!=='review-required')throw Error();state.active='layer-2';expect((await run(input,state,{checkpoint:first.checkpoint}))).toEqual({status:'stopped',code:'review-required'});const witness={digest:first.checkpoint.digest,revision:first.checkpoint.revision,nextStep:first.checkpoint.nextStep};const second=await run(input,state,{checkpoint:first.checkpoint,reviewedCheckpoint:witness});expect(second.status).toBe('review-required');expect(state.calls[state.calls.length-1]).not.toContain('layer-1');
  });
  it('stops on read laundering, +2 revisions, checkpoint failure, cancellation, stale or tampered checkpoint/witness',async()=>{
    const read=plan([step('r','gimpshop.get_status',{})]);
    expect((await run(read,{revision:1,active:'layer-1',calls:[],readMutates:true})).status).toBe('stopped');
    const write=plan([step('w','gimpshop.manage_selection',{operation:'clear'})]);
    expect((await run(write,{revision:1,active:'layer-1',calls:[],jump:true})).status).toBe('stopped');
    expect(await run(write,{revision:1,active:'layer-1',calls:[],failCheckpoint:true})).toMatchObject({
      status:'attention-required',
      code:'checkpoint-failed-after-mutation',
      receipt:{revisionBefore:1,revisionAfter:2,step:'w'},
    });
    const cancelled=new AbortController();cancelled.abort();
    expect(await run(write,{revision:1,active:'layer-1',calls:[]},{signal:cancelled.signal})).toEqual({status:'stopped',code:'cancelled'});
    const state={revision:1,active:'layer-1',calls:[] as string[]};const first=await run(write,state);if(first.status!=='review-required')throw Error();
    expect((await run(write,state,{checkpoint:{...first.checkpoint,receipts:[]},reviewedCheckpoint:{digest:'x',revision:2,nextStep:1}})).status).toBe('stopped');
    const parsed=parseAgentProcedureV1(write)!;
    expect(await runAgentProcedureV1(write,'b'.repeat(64),adapter({revision:1,active:'layer-1',calls:[]}))).toEqual({status:'stopped',code:'invalid-procedure'});
    await expect(digestAgentProcedureV1(parsed,async()=> 'invalid')).rejects.toThrow('digest is invalid');
  });
  it('does not let a checkpoint skip trailing reads and observes cooperative cancellation between reads',async()=>{
    const input=plan([step('write','gimpshop.manage_selection',{operation:'clear'}),step('read','gimpshop.get_status',{})]);
    const state={revision:1,active:'layer-1',calls:[] as string[]};
    const first=await run(input,state);if(first.status!=='review-required')throw Error();
    const skipped={...first.checkpoint,nextStep:2};
    expect(await run(input,state,{checkpoint:skipped,reviewedCheckpoint:{digest:skipped.digest,revision:skipped.revision,nextStep:2}})).toEqual({status:'stopped',code:'invalid-checkpoint'});
    const controller=new AbortController();
    const readOnly=plan([step('read1','gimpshop.get_status',{}),step('read2','gimpshop.get_status',{})]);
    const parsed=parseAgentProcedureV1(readOnly)!;
    const calls:string[]=[];
    const cancellingAdapter={
      observe:async()=>({ok:true,revision:1,activeLayerHandle:'layer-1'}),
      execute:async()=>{calls.push('read');controller.abort();return {ok:true,revision:1};},
      checkpoint:async()=>true,
    };
    expect(await runAgentProcedureV1(readOnly,await digestAgentProcedureV1(parsed),cancellingAdapter,{signal:controller.signal})).toEqual({status:'stopped',code:'cancelled'});
    expect(calls).toHaveLength(1);
  });
  it('returns mutation evidence when an executor reports failure after changing revision',async()=>{
    const input=plan([step('write','gimpshop.manage_selection',{operation:'clear'})]);
    const parsed=parseAgentProcedureV1(input)!;
    let revision=1;
    const failedAfterMutation={
      observe:async()=>({ok:true,revision,activeLayerHandle:'layer-1'}),
      execute:async()=>{revision=2;return {ok:false,revision};},
      checkpoint:async()=>true,
    };
    expect(await runAgentProcedureV1(input,await digestAgentProcedureV1(parsed),failedAfterMutation)).toEqual({
      status:'attention-required',
      code:'execution-failed-during-revision-change',
      evidence:{tool:'gimpshop.manage_selection',step:'write',revisionBefore:1,revisionAfter:2,attribution:'unattributed'},
    });
    const readInput=plan([step('read','gimpshop.get_status',{})]);
    const parsedRead=parseAgentProcedureV1(readInput)!;
    let readRevision=1;
    const failedReadAfterConcurrentChange={
      observe:async()=>({ok:true,revision:readRevision,activeLayerHandle:'layer-1'}),
      execute:async()=>{readRevision=2;return {ok:false,revision:readRevision};},
      checkpoint:async()=>true,
    };
    expect(await runAgentProcedureV1(readInput,await digestAgentProcedureV1(parsedRead),failedReadAfterConcurrentChange)).toEqual({status:'stopped',code:'stale'});
  });
  it('reobserves malformed or thrown execution outcomes before classifying their revision effects',async()=>{
    const write=plan([step('write','gimpshop.manage_selection',{operation:'clear'})]);
    const writeDigest=await digestAgentProcedureV1(parseAgentProcedureV1(write)!);
    for(const execute of [
      async()=>{throw new Error('committed before throw');},
      async()=>({ok:true}),
    ]){
      let revision=1;
      const adapter={
        observe:async()=>({ok:true,revision,activeLayerHandle:'layer-1'}),
        execute:async()=>{revision=2;return await execute() as unknown as {ok:boolean;revision:number};},
        checkpoint:async()=>true,
      };
      expect(await runAgentProcedureV1(write,writeDigest,adapter)).toEqual({
        status:'attention-required',
        code:'execution-failed-during-revision-change',
        evidence:{tool:'gimpshop.manage_selection',step:'write',revisionBefore:1,revisionAfter:2,attribution:'unattributed'},
      });
    }
    const noCommitThrow={
      observe:async()=>({ok:true,revision:1,activeLayerHandle:'layer-1'}),
      execute:async()=>{throw new Error('no commit');},
      checkpoint:async()=>true,
    };
    expect(await runAgentProcedureV1(write,writeDigest,noCommitThrow)).toEqual({status:'stopped',code:'execution-failed'});
    let unavailableObservations=0, unavailableRevision=1;
    const commitThenObservationUnavailable={
      observe:async()=>++unavailableObservations===1?{ok:true,revision:unavailableRevision,activeLayerHandle:'layer-1'}:Promise.reject(new Error('observe unavailable')),
      execute:async()=>{unavailableRevision=2;throw new Error('committed before throw');},
      checkpoint:async()=>true,
    };
    expect(await runAgentProcedureV1(write,writeDigest,commitThenObservationUnavailable)).toEqual({
      status:'attention-required',
      code:'mutation-outcome-unavailable',
      evidence:{tool:'gimpshop.manage_selection',step:'write',revisionBefore:1,attribution:'unavailable'},
    });
    let malformedUnavailableObservations=0;
    const malformedThenObservationUnavailable={
      observe:async()=>++malformedUnavailableObservations===1?{ok:true,revision:1,activeLayerHandle:'layer-1'}:Promise.reject(new Error('observe unavailable')),
      execute:async()=>({ok:true} as unknown as {ok:boolean;revision:number}),
      checkpoint:async()=>true,
    };
    expect(await runAgentProcedureV1(write,writeDigest,malformedThenObservationUnavailable)).toEqual({
      status:'attention-required',
      code:'mutation-outcome-unavailable',
      evidence:{tool:'gimpshop.manage_selection',step:'write',revisionBefore:1,attribution:'unavailable'},
    });
    const read=plan([step('read','gimpshop.get_status',{})]);
    const readDigest=await digestAgentProcedureV1(parseAgentProcedureV1(read)!);
    let readRevision=1;
    const readThrowWithDrift={
      observe:async()=>({ok:true,revision:readRevision,activeLayerHandle:'layer-1'}),
      execute:async()=>{readRevision=2;throw new Error('concurrent revision drift');},
      checkpoint:async()=>true,
    };
    expect(await runAgentProcedureV1(read,readDigest,readThrowWithDrift)).toEqual({status:'stopped',code:'stale'});
  });
});
