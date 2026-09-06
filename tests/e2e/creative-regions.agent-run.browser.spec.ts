import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import type { Layer } from '@/model/Layer';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeAcceptedRegionSnapshotV1, CreativeCompositionFrameV1, CreativeTwoRegionCompositionInputV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { Selection } from '@/model/Selection';

/** CC2 nonpublishing GPU fixture; no fake bridge or same-function expected output. */
test('creative regional resources preserve native outside pixels and canonical placement', async ({ page }, testInfo) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const { createRasterLayer } = await import('/src/model/Layer.ts');
    const { createDocument } = await import('/src/model/Document.ts');
    const { createSelectionFromMask } = await import('/src/model/Selection.ts');
    const { captureRawTextureSnapshot } = await import('/src/engine/gl/rawTextureSnapshot.ts');
    const { reviewedMaskReadbackAlpha8V1 } = await import('/src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts');
    const fixtureModuleUrl = '/tests/e2e/creative-region-fixtures.ts';
    const { creativeRegionPixelFixtureV1 } = await import(fixtureModuleUrl) as typeof import('./creative-region-fixtures');
    const { buildCreativeRegionMaskResourceV1, creativeMaskReadbackMatchesRegionV1 } = await import('/src/lib/automation/agent/creative/regions/regionalMaskResources.ts');
    const { reviewedSelectionAlpha8DigestV1 } = await import('/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts');
    const fixture = creativeRegionPixelFixtureV1();
    const { width: w, height: h, approvedAlpha8: q, opaqueRgba8: source } = fixture;
    const canonicalRegion = {
      binding: { acceptanceId: 'fixture-region', referenceCandidateId: 'fixture-reference', source: { documentId: 'fixture-doc', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'fixture-source' }, width: w, height: h, maskDigest: reviewedSelectionAlpha8DigestV1(w,h,q)!, sourceGridMapping: 'identity-v1' as const },
      approvedAlpha8: q, resourceGeneration: 1,
    };
    const summaries=[];
    // Existing binary16 parity budget is <1/4096 for simple in-range arithmetic;
    // one final half-float write is bounded by 2^-11. RGBA8 write by 1/255.
    // Fixed BEFORE seeing measurements; independent oracle uses measured C/R inputs.
    for(const forceFallback of [false,true]) {
      const canvas=document.createElement('canvas'); canvas.width=w;canvas.height=h;
      const context=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:false,antialias:false,preserveDrawingBuffer:false,depth:false,stencil:false});
      if(!context) throw Error('WebGL2 unavailable');
      if(forceFallback) {
        const original=context.getExtension.bind(context);
        Object.defineProperty(context, 'getExtension', { value: (name: string) => name === 'EXT_color_buffer_float' ? null : original(name) });
      }
      const compositor=new Compositor(canvas);
      const gl=context;
      const rendererExt=gl.getExtension('WEBGL_debug_renderer_info');
      const renderer=rendererExt?gl.getParameter(rendererExt.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
      const mode=forceFallback?'rgba8-forced-feature-detection':'rgba16f-native';
      if(!forceFallback&&!compositor.caps.colorBufferFloat) throw Error('Native float format unavailable');
      const base=createRasterLayer({name:'C',width:w,height:h});
      base.effects=[{id:'owned-base-temperature',type:'color-temperature',enabled:true,params:{temperature:0.6,tint:0}}];
      const top=createRasterLayer({name:'R',width:w,height:h});
      top.effects=[{id:'owned-correction-temperature',type:'color-temperature',enabled:true,params:{temperature:0.1,tint:0}}];
      let revision=0;
      const doc=(layers: Layer[],selection: Selection|null=null)=>({...createDocument({name:'CC2 synthetic',width:w,height:h,layers}),revision:++revision,selection});
      compositor.uploadPixelsToLayer(base.id,w,h,source);
      compositor.duplicateLayerTexture(base.id,top);
      const raw=(layers: Layer[])=>{
        const fbo=compositor.composite(doc(layers));
        const snap=captureRawTextureSnapshot(gl,fbo.texture,'resource-color');
        return {storage:snap.storage,data:Array.from(snap.data,x=>snap.storage==='rgba8'?x/255:x)};
      };
      const sourceTexture = compositor.resources.getTexture(base.id);
      if (!sourceTexture) throw Error('Source texture missing');
      const sourceBefore=captureRawTextureSnapshot(gl,sourceTexture,'resource-color');
      const C=raw([base]);
      const R=raw([top]);
      const topMasked={...top,hasMask:true,maskEnabled:true};
      // Deliberately exercise metadata-only defect before installing actual mask.
      const missingMaskReadback=compositor.readMaskPixelsSrgb(topMasked);
      const metadataOnly=raw([base,topMasked]);
      const maskResource = buildCreativeRegionMaskResourceV1(canonicalRegion, top.id);
      if (!maskResource) throw Error('Canonical mask resource refused');
      compositor.resources.uploadMaskData(top.id,w,h,maskResource.data);
      const maskReadback=compositor.readMaskPixelsSrgb(topMasked);
      const normalizedMask=reviewedMaskReadbackAlpha8V1(maskReadback);
      if(!maskReadback || !normalizedMask) throw Error('Actual mask readback missing');
      let directMaskMismatch=0, normalizedMaskMismatch=0;
      for(let i=0;i<q.length;i++) {
        if(maskReadback.data[i*4]!==q[i]) directMaskMismatch++;
        if(normalizedMask[i]!==q[(h - 1 - Math.floor(i / w)) * w + i % w]) normalizedMaskMismatch++;
      }
      const canonicalReadbackMatches = creativeMaskReadbackMatchesRegionV1(canonicalRegion, maskReadback);
      const nativeQ=Uint8Array.from(q, (_,i)=>q[(h - 1 - Math.floor(i / w)) * w + i % w]!);
      const P=raw([base,topMasked]);
      let zeroMismatch=0,zeroSamples=0,fullMax=0,fractionalMax=0,alphaMismatch=0,metadataOutsideMismatch=0;
      const samples=[];
      for(let i=0;i<q.length;i++) {
        if(P.data[i*4+3]!==1) alphaMismatch++;
        for(let c=0;c<3;c++) {
          const at=i*4+c, m=nativeQ[i]/255, expected=C.data[at]+m*(R.data[at]-C.data[at]), delta=Math.abs(P.data[at]-expected);
          if(nativeQ[i]===0) {zeroSamples++;if(P.data[at]!==C.data[at])zeroMismatch++;if(metadataOnly.data[at]!==C.data[at])metadataOutsideMismatch++;}
          else if(nativeQ[i]===255)fullMax=Math.max(fullMax,delta);
          else fractionalMax=Math.max(fractionalMax,delta);
          samples.push({pixel:i,channel:c,mask:nativeQ[i],C:C.data[at],R:R.data[at],P:P.data[at],expected,delta});
        }
      }
      const repeated=[];
      for(const temperature of [0.2,0]) {
        const nextTop={...topMasked,effects:[{...top.effects[0],params:{temperature,tint:0}}]};
        const nextR=raw([{...nextTop,hasMask:false}]);
        const nextP=raw([base,nextTop]);
        let outside=0,maxDelta=0;
        for(let i=0;i<q.length;i++)for(let c=0;c<3;c++) {
          const k=i*4+c;
          if(nativeQ[i]===0&&nextP.data[k]!==P.data[k])outside++;
          maxDelta=Math.max(maxDelta,Math.abs(nextP.data[k]-(C.data[k]+nativeQ[i]/255*(nextR.data[k]-C.data[k]))));
        }
        repeated.push({temperature,outsideMismatch:outside,maxDelta,layerCount:2});
      }
      const selection=createSelectionFromMask(w,h,Float32Array.from(nativeQ,v=>v/255));
      compositor.resources.updateSelectionTexture(w,h,selection.data);
      const selectedFbo=compositor.composite(doc([base,topMasked],selection));
      const selected=captureRawTextureSnapshot(gl,selectedFbo.texture,'resource-color');
      let liveSelectionOutsideMismatch=0;
      for(let i=0;i<q.length;i++)if(nativeQ[i]===0)for(let c=0;c<3;c++) {
        const k=i*4+c,v=selected.storage==='rgba8'?selected.data[k]/255:selected.data[k];
        if(v!==C.data[k])liveSelectionOutsideMismatch++;
      }
      compositor.resources.updateSelectionTexture(w,h,null);
      const sourceAfter=captureRawTextureSnapshot(gl,sourceTexture,'resource-color');
      const sourceMismatch=Array.from(sourceAfter.data).filter((v,i)=>v!==sourceBefore.data[i]).length;
      const transparent=createRasterLayer({name:'Negative alpha',width:w,height:h});
      const transparentPixels=fixture.nonOpaqueRgba8;
      compositor.uploadPixelsToLayer(transparent.id,w,h,transparentPixels);
      const alphaTexture = compositor.resources.getTexture(transparent.id);
      if (!alphaTexture) throw Error('Alpha fixture texture missing');
      const alphaSnap=captureRawTextureSnapshot(gl,alphaTexture,'resource-color');
      // Scan native storage: upload flips source rows; assuming the first raw row
      // corresponds to the first supplied source row would miss these negatives.
      const alphaValues=Array.from(alphaSnap.data).filter((_,i)=>i%4===3).map(a=>alphaSnap.storage==='rgba8'?a/255:a).filter(a=>a<1);
      // Separate geographic witness: document-space upper-left pixel 0 only.
      const isolated=new Float32Array(w*h);isolated[0]=1;
      const displayC=compositor.readCompositePixelsSrgb(doc([base])).data;
      const changedDisplayPixels=()=>{
        const shown=compositor.readCompositePixelsSrgb(doc([base,topMasked])).data;
        const changed=[];
        for(let i=0;i<w*h;i++)if([0,1,2].some(c=>shown[i*4+c]!==displayC[i*4+c]))changed.push(i);
        return changed;
      };
      compositor.resources.uploadMaskData(top.id,w,h,isolated);
      const directDocumentChanged=changedDisplayPixels();
      const flipped=new Float32Array(w*h);flipped[(h-1)*w]=1;
      compositor.resources.uploadMaskData(top.id,w,h,flipped);
      const flippedDocumentChanged=changedDisplayPixels();
      const bound=forceFallback?1/255:2**-11;
      const pass=zeroMismatch===0&&alphaMismatch===0&&fullMax<=bound&&fractionalMax<=bound&&normalizedMaskMismatch===0&&canonicalReadbackMatches&&sourceMismatch===0&&metadataOutsideMismatch>0&&liveSelectionOutsideMismatch>0&&repeated.every(r=>r.outsideMismatch===0&&r.maxDelta<=bound)&&directDocumentChanged.length===1&&directDocumentChanged[0]===(h-1)*w&&flippedDocumentChanged.length===1&&flippedDocumentChanged[0]===0&&alphaValues.length===4&&alphaValues.every(a=>a<1);
      summaries.push({mode,renderer,format:C.storage,dimensions:[w,h],mask:Array.from(q),bound,zeroSamples,zeroMismatch,fullMax,fractionalMax,alphaMismatch,directMaskMismatch,normalizedMaskMismatch,canonicalReadbackMatches,missingMaskReadback:missingMaskReadback===null,metadataOutsideMismatch,liveSelectionOutsideMismatch,sourceMismatch,alphaValues,directDocumentChanged,flippedDocumentChanged,repeated,pass,samples});
      compositor.dispose();
    }
    return {scope:'CC2 Wave0 scratch compositor only; no publication, UI admission, History or provider proof',summaries};
  });
  const evidencePath = testInfo.outputPath('creative-native-preservation.json');
  await writeFile(evidencePath, JSON.stringify(result, null, 2));
  await testInfo.attach('creative-native-preservation', { path: evidencePath, contentType: 'application/json' });
  for (const summary of result.summaries) {
    expect(summary.pass, JSON.stringify(summary)).toBe(true);
    expect(summary.zeroSamples).toBeGreaterThan(0);
    expect(summary.canonicalReadbackMatches).toBe(true);
  }
});

/** Full native HDR carriers; source-over comparison is independent of the builder. */
test('creative two-region HDR composition proves both branches and retained corrections', async ({ page }, testInfo) => {
 await page.goto('/');
 const results=await page.evaluate(async()=>{
  const {Compositor}=await import('/src/engine/Compositor.ts');
  const {createRasterLayer}=await import('/src/model/Layer.ts');
  const {createDocument}=await import('/src/model/Document.ts');
  const {captureRawTextureSnapshot}=await import('/src/engine/gl/rawTextureSnapshot.ts');
  const fixtureModuleUrl = '/tests/e2e/creative-region-fixtures.ts';
  const {creativeRegionPixelFixtureV1}=await import(fixtureModuleUrl) as typeof import('./creative-region-fixtures');
  const {buildCreativeRegionMaskResourceV1}=await import('/src/lib/automation/agent/creative/regions/regionalMaskResources.ts');
  const {reviewedSelectionAlpha8DigestV1}=await import('/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts');
  const {evaluateCreativeTwoRegionCompositionV1,createCreativeTwoRegionCompositionRegistryV1}=await import('/src/lib/automation/agent/creative/regions/regionalCompositionProof.ts');
  const fixture=creativeRegionPixelFixtureV1();
  const {width:w,height:h,approvedAlpha8:q,opaqueRgba8:source}=fixture;
  // Explicit saturated witnesses reach the admitted 16x range, including q=0 and feather.
  for(const pixel of [0,2,3,4,5,6,7])source.set([255,255,255,255],pixel*4);
  const stamp={documentId:'doc',revision:1,generation:1,resourceGeneration:1,snapshotId:'source'};
  const region: CreativeAcceptedRegionSnapshotV1={binding:{acceptanceId:'region',referenceCandidateId:'reference',source:stamp,width:w,height:h,maskDigest:reviewedSelectionAlpha8DigestV1(w,h,q)!,sourceGridMapping:'identity-v1'},approvedAlpha8:q,resourceGeneration:1};
  const exposure=(id: string,value: number): AdjustmentNode=>({id,type:'exposure',enabled:true,params:{exposure:value,blackLevel:0}});
  const summaries=[];
  for(const fallback of [false,true]){
   const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
   const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:false,antialias:false,depth:false,stencil:false});
   if (!gl) throw Error('WebGL2 unavailable');
   if(fallback){const get=gl.getExtension.bind(gl);Object.defineProperty(gl, 'getExtension', { value: (name: string) => name==='EXT_color_buffer_float'?null:get(name) });}
   const compositor=new Compositor(canvas);
   const ext=gl.getExtension('WEBGL_debug_renderer_info');const renderer=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
   const base=createRasterLayer({name:'outside',width:w,height:h});
   const top=createRasterLayer({name:'inside',width:w,height:h});
   compositor.uploadPixelsToLayer(base.id,w,h,source);compositor.duplicateLayerTexture(base.id,top);
   const mask=buildCreativeRegionMaskResourceV1(region,top.id);if (!mask) throw Error('Mask admission failed');compositor.resources.uploadMaskData(top.id,w,h,mask.data);
   let revision=0;
   const raw=(layers: Layer[])=>captureRawTextureSnapshot(gl,compositor.composite({...createDocument({name:'HDR synthetic',width:w,height:h,layers}),revision:++revision}).texture,'resource-color');
   const refEffects=[exposure('frozen-exposure',2)];
   const reference=raw([{...base,effects:refEffects}]);
   for(const outsideEV of [2,-2])for(const temperature of [.2,-.2]){
    const outsideLayer={...base,effects:[...refEffects,exposure('outside-exposure',outsideEV)]};
    const insideLayer: Layer={...top,effects:[...refEffects,{id:'owned-temp',type:'color-temperature',enabled:true,params:{temperature,tint:0}},exposure('inside-exposure',2)]};
    const outside=raw([outsideLayer]),inside=raw([insideLayer]),candidate=raw([outsideLayer,{...insideLayer,hasMask:true,maskEnabled:true}]);
    const frame=(role: CreativeCompositionFrameV1['role'],recipeDigest: string,pixels: RawTextureSnapshot): CreativeCompositionFrameV1=>({role,candidateId:role==='reference'?'reference':'candidate',recipeDigest,source:stamp,rendererGeneration:1,pixels});
    const input: CreativeTwoRegionCompositionInputV1={region,reference:frame('reference','reference-recipe',reference),outside:frame('outside','outside-recipe',outside),inside:frame('inside','inside-recipe',inside),candidate:frame('candidate','recipe',candidate),binding:{candidate:{sessionId:'session',candidateId:'candidate',parentCandidateId:'parent',referenceCandidateId:'reference',source:stamp,intentRevision:1,sequence:1},recipeDigest:'recipe',referenceRecipeDigest:'reference-recipe',insideRecipeDigest:'inside-recipe',outsideRecipeDigest:'outside-recipe',referenceCandidateId:'reference',parentCandidateId:'parent',regionAcceptanceId:'region',maskDigest:region.binding.maskDigest,rendererGeneration:1,proofDigest:'untrusted'}};
    const report=evaluateCreativeTwoRegionCompositionV1(input);
    const proof=createCreativeTwoRegionCompositionRegistryV1().proveComposition(input);
    const values=(frame: RawTextureSnapshot)=>Array.from(frame.data,x=>frame.storage==='rgba8'?x/255:x);
    summaries.push({fallback,renderer,outsideEV,temperature,storage:candidate.storage,report,minted:proof!==null,maximumOutside:Math.max(...values(outside)),maximumInside:Math.max(...values(inside)),sourceDimensions:[w,h],candidate:values(candidate),inside:values(inside),outside:values(outside),q:Array.from(q)});
   }
   compositor.dispose();
  }
  return summaries;
 });
 const evidencePath = testInfo.outputPath('creative-native-hdr-composition.json');
 await writeFile(evidencePath, JSON.stringify(results, null, 2));
 await testInfo.attach('creative-native-hdr-composition', {path:evidencePath, contentType:'application/json'});
 expect(results).toHaveLength(8);
 for (const result of results) {
  expect(result.report.code, JSON.stringify(result)).toBe('proven');
  expect(result.minted).toBe(true);
  expect(result.report.outsideMismatches).toBe(0);
  expect(result.report.outsideSamples).toBe(32);
  expect(result.report.comparedSamples).toBe(128);
  if (!result.fallback && result.outsideEV === 2) expect(result.maximumOutside).toBe(16);
 }
});

/** Exposure-bearing original stays frozen through three corrections without Light Balance. */
test('creative catalog HDR preservation keeps original outside through repeated corrections', async ({ page }, testInfo) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const { createRasterLayer } = await import('/src/model/Layer.ts');
    const { createDocument } = await import('/src/model/Document.ts');
    const { captureRawTextureSnapshot } = await import('/src/engine/gl/rawTextureSnapshot.ts');
    const { buildCreativeRegionMaskResourceV1 } = await import('/src/lib/automation/agent/creative/regions/regionalMaskResources.ts');
    const { reviewedSelectionAlpha8DigestV1 } = await import('/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts');
    const { evaluateCreativeCatalogHdrPreservationV1, createCreativeCatalogHdrPreservationProofRegistryV1 } = await import('/src/lib/automation/agent/creative/regions/regionalCatalogHdrPreservationProof.ts');
    const { evaluateCreativePreservationV1 } = await import('/src/lib/automation/agent/creative/regions/regionalPreservationProof.ts');
    const fixtureModuleUrl = '/tests/e2e/creative-region-fixtures.ts';
    const { creativeRegionPixelFixtureV1 } = await import(fixtureModuleUrl) as typeof import('./creative-region-fixtures');
    const { width, height, approvedAlpha8, opaqueRgba8 } = creativeRegionPixelFixtureV1();
    for (const pixel of [0, 2, 3, 4, 5, 6, 7]) opaqueRgba8.set([255, 255, 255, 255], pixel * 4);
    const frozenSource = { documentId: 'doc', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'source' };
    const region: CreativeAcceptedRegionSnapshotV1 = { binding: { acceptanceId: 'region', referenceCandidateId: 'reference', source: frozenSource, width, height, maskDigest: reviewedSelectionAlpha8DigestV1(width, height, approvedAlpha8)!, sourceGridMapping: 'identity-v1' }, approvedAlpha8, resourceGeneration: 1 };
    const results = [];
    for (const fallback of [false, true]) {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
      if (!gl) throw Error('WebGL2 unavailable');
      if (fallback) {
        const get = gl.getExtension.bind(gl);
        Object.defineProperty(gl, 'getExtension', { value: (name: string) => name === 'EXT_color_buffer_float' ? null : get(name) });
      }
      const compositor = new Compositor(canvas);
      const base = createRasterLayer({ name: 'Frozen exposure reference', width, height });
      const top = createRasterLayer({ name: 'Owned correction', width, height });
      base.effects = [{ id: 'frozen-exposure', type: 'exposure', enabled: true, params: { exposure: 2, blackLevel: 0 } }];
      compositor.uploadPixelsToLayer(base.id, width, height, opaqueRgba8);
      compositor.duplicateLayerTexture(base.id, top);
      const mask = buildCreativeRegionMaskResourceV1(region, top.id);
      if (!mask) throw Error('Mask admission failed');
      compositor.resources.uploadMaskData(top.id, width, height, mask.data);
      let revision = 0;
      const raw = (layers: Layer[]) => captureRawTextureSnapshot(gl, compositor.composite({ ...createDocument({ name: 'HDR preservation', width, height, layers }), revision: ++revision }).texture, 'resource-color');
      const reference = raw([base]);
      let parent = reference;
      let parentCandidateId = 'reference';
      let parentRecipe = 'reference-recipe';
      const registry = createCreativeCatalogHdrPreservationProofRegistryV1();
      for (const [sequence, temperature] of [.2, -.2, .05].entries()) {
        const candidateId = `candidate-${sequence}`;
        const recipeDigest = `recipe-${sequence}`;
        const currentSource = { ...frozenSource, revision: sequence + 1 };
        top.effects = [...base.effects, { id: 'owned-temperature', type: 'color-temperature', enabled: true, params: { temperature, tint: 0 } }];
        const revised = raw([top]);
        const candidate = raw([base, { ...top, hasMask: true, maskEnabled: true }]);
        const input: import('@/lib/automation/agent/creative/creativeSessionTypes').CreativePreservationInputV1 = {
          region,
          reference: { role: 'reference', candidateId: 'reference', recipeDigest: 'reference-recipe', source: frozenSource, rendererGeneration: 1, pixels: reference },
          parent: { role: 'parent', candidateId: parentCandidateId, recipeDigest: parentRecipe, source: currentSource, rendererGeneration: 1, pixels: parent },
          revised: { role: 'revised', candidateId, recipeDigest, source: currentSource, rendererGeneration: 1, pixels: revised },
          candidate: { role: 'candidate', candidateId, recipeDigest, source: currentSource, rendererGeneration: 1, pixels: candidate },
          binding: { candidate: { sessionId: 'session', candidateId, parentCandidateId, referenceCandidateId: 'reference', source: currentSource, intentRevision: sequence + 1, sequence }, recipeDigest, referenceRecipeDigest: 'reference-recipe', referenceCandidateId: 'reference', parentCandidateId, regionAcceptanceId: 'region', maskDigest: region.binding.maskDigest, rendererGeneration: 1, proofDigest: 'untrusted' },
        };
        const report = evaluateCreativeCatalogHdrPreservationV1(input);
        const handle = registry.provePreservation(input);
        const unitProfile = evaluateCreativePreservationV1(input).code;
        // Independent exact native outside witness covers both prior and current candidates.
        let outsidePixelMismatches = 0;
        for (let pixel = 0; pixel < width * height; pixel += 1) {
          const coverage = approvedAlpha8[(height - 1 - Math.floor(pixel / width)) * width + pixel % width];
          if (coverage === 0 && [0, 1, 2, 3].some(channel => candidate.data[pixel * 4 + channel] !== reference.data[pixel * 4 + channel] || parent.data[pixel * 4 + channel] !== reference.data[pixel * 4 + channel])) outsidePixelMismatches += 1;
        }
        results.push({ fallback, sequence, temperature, storage: candidate.storage, report, unitProfile, outsidePixelMismatches, minted: handle !== null, referenceMax: Math.max(...Array.from(reference.data, value => reference.storage === 'rgba8' ? value / 255 : value)), candidate: Array.from(candidate.data), parent: Array.from(parent.data), reference: Array.from(reference.data), revised: Array.from(revised.data), mask: Array.from(approvedAlpha8) });
        if (handle) registry.revokePreservationProof(handle);
        parent = candidate; parentCandidateId = candidateId; parentRecipe = recipeDigest;
      }
      registry.clear(); compositor.dispose();
    }
    return results;
  });
  const evidencePath = testInfo.outputPath('creative-native-hdr-preservation.json');
  await writeFile(evidencePath, JSON.stringify(results, null, 2));
  await testInfo.attach('creative-native-hdr-preservation', { path: evidencePath, contentType: 'application/json' });
  expect(results).toHaveLength(6);
  for (const result of results) {
    expect(result.report.code, JSON.stringify(result)).toBe('proven');
    expect(result.report.protectedMismatches).toBe(0);
    expect(result.report.protectedSamples).toBe(32);
    expect(result.outsidePixelMismatches).toBe(0);
    expect(result.minted).toBe(true);
    if (!result.fallback) {
      expect(result.referenceMax).toBe(4);
      expect(result.unitProfile).toBe('unverifiable');
    }
  }
});
