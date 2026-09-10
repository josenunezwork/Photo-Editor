// Native browser fixture: real React pointer hook, real WebGL compositor, real history.
import React, { useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Compositor } from '@/engine/Compositor.ts';
import { createBlankDocument } from '@/model/Document.ts';
import { activeLayerOf } from '@/model/Layer.ts';
import { createSelectionFromMask } from '@/model/Selection.ts';
import { useEditorStore } from '@/state/editorStore.ts';
import { useCanvasInteraction, useCanvasInteractionState } from '@/ui/canvas/hooks/useCanvasInteraction.ts';

const host=document.getElementById('root');
const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=768;document.body.append(canvas);
const compositor=new Compositor(canvas);
const gl=compositor.gl;
const renderer=gl.getExtension('WEBGL_debug_renderer_info');
window.profileEnvironment={userAgent:navigator.userAgent,renderer:renderer?gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),caps:compositor.caps,formats:compositor.formats,canvas:{width:1024,height:768,dpr:1}};
let metrics=null;
window.__brushMetrics=(name,ms)=>{if(metrics)metrics[name]=(metrics[name]||0)+ms;};
for(const name of ['createFramebuffer','deleteFramebuffer','framebufferTexture2D','checkFramebufferStatus']){
 const original=gl[name].bind(gl);gl[name]=(...args)=>{const t=performance.now();try{return original(...args);}finally{if(metrics){metrics.fboMs=(metrics.fboMs||0)+performance.now()-t;metrics[name]=(metrics[name]||0)+1;}}};
}
const noop=()=>{};
const bridge={
 createLayer:(...a)=>compositor.createLayerTexture(...a),duplicateLayer:(...a)=>compositor.duplicateLayerTexture(...a),disposeLayer:(...a)=>compositor.disposeLayerResource(...a),disposeBackup:(...a)=>compositor.disposeBackupResource(...a),
 flipLayer:noop,rotateLayer:noop,clearLayer:noop,createMask:(...a)=>compositor.createMask(...a),deleteMask:noop,
 copyLayer:(...a)=>compositor.copyLayerTexture(...a),restoreLayer:(...a)=>compositor.restoreLayerTexture(...a),replaceLayer:(...a)=>compositor.replaceLayerTexture(...a),
 copyMask:(...a)=>compositor.copyMaskTexture(...a),restoreMask:(...a)=>compositor.restoreMaskTexture(...a),replaceMask:noop,uploadMask:noop,applyMask:noop,
 applyCoverage:(...a)=>compositor.applyCoverageToDrawable(...a),
 applyCoverageRegion:(...a)=>{const t=performance.now();compositor.applyCoverageRegionToDrawable(...a);if(metrics){metrics.applyMs=(metrics.applyMs||0)+performance.now()-t;metrics.uploadBytes=(metrics.uploadBytes||0)+a[5].w*a[5].h*4;metrics.uploads=(metrics.uploads||0)+1;metrics.rect=a[5];}},
 captureDrawableTiles:(...a)=>compositor.captureDrawableTiles(...a),restoreDrawableTiles:(...a)=>compositor.restoreDrawableTiles(...a),restoreDrawableTilesChecked:(...a)=>compositor.restoreDrawableTilesChecked(...a),
 applyImage:noop,applyDisplacementWarp:noop,resampleDrawable:noop,invalidateEffectCache:noop,invalidateEffectCaches:noop,captureHistogram:()=>null,captureCompositeSample:()=>null,getPerfStats:()=>compositor.getPerfStats(),runBenchmark:()=>null,
};
let interaction;
let state;
let hostDirty;
function Harness(){
 state=useCanvasInteractionState();const editor=useEditorStore();
 const containerRef=useRef(host),compositorRef=useRef(compositor),dirtyRef=useRef(false),tabOperationBusyRef=useRef(false);hostDirty=dirtyRef;
 interaction=useCanvasInteraction({state,containerRef,compositorRef,dirtyRef,tabOperationBusyRef,document:editor.document,viewport:editor.viewport,activeTool:editor.activeTool,activeEditTarget:editor.activeEditTarget,toolOptions:editor.toolOptions,foregroundColor:editor.foregroundColor,backgroundColor:editor.backgroundColor,showRulers:false,showGuides:false,snapToGuides:false,openImageInDocumentTab:async()=>{},showToast:noop,setCursor:editor.setCursor,beginInlineTextEdit:()=>false,commitInlineTextEdit:noop,inlineTextEdit:null,setInlineTextEdit:noop,showZoomReadout:noop,setViewport:editor.setViewport,zoomAtPoint:editor.zoomAtPoint,addGuide:editor.addGuide,moveGuide:editor.moveGuide,deleteGuide:editor.deleteGuide,applySelection:editor.applySelection,previewDocument:editor.previewDocument,commitDocumentChange:editor.commitDocumentChange,executeManualDocumentGeometry:noop,commitCompletedResourceCommand:editor.commitCompletedResourceCommand,setForegroundColor:editor.setForegroundColor,setBackgroundColor:editor.setBackgroundColor,recordPickedColor:editor.recordPickedColor,activeRasterLayer:activeLayerOf});
 return null;
}
useEditorStore.getState().setResourceBridge(bridge);
const root=createRoot(host);flushSync(()=>root.render(React.createElement(Harness)));
const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const target={getBoundingClientRect:()=>new DOMRect(0,0,1024,768),setPointerCapture:noop,releasePointerCapture:noop,hasPointerCapture:()=>true};
const pointer=(type,x,y)=>({type,button:0,buttons:type==='pointerup'?0:1,clientX:x,clientY:y,currentTarget:target,pointerId:37,pointerType:'mouse',pressure:0.5,preventDefault:noop,shiftKey:false,altKey:false,ctrlKey:false,metaKey:false});
const summarize=values=>{const a=values.slice().sort((a,b)=>a-b);return{p50:a[Math.floor(a.length*.5)]||0,p95:a[Math.floor(a.length*.95)]||0,max:a.at(-1)||0,mean:a.reduce((s,v)=>s+v,0)/a.length};};
window.runBrushProfile=async(config)=>{
 const {size,width,height,length,shape,frames}=config;
 const prev=useEditorStore.getState().document;
 flushSync(()=>{useEditorStore.getState().setDocument(createBlankDocument(width,height));useEditorStore.setState({activeTool:'brush',viewport:{zoom:1,panX:0,panY:0},foregroundColor:'#d84b35',toolOptions:{...useEditorStore.getState().toolOptions,brushSize:size,brushHardness:75,brushOpacity:40,brushFlow:60,brushSpacing:20,brushSmoothing:0,symmetryMode:'off'},showRulers:false,showGuides:false});});
 if(prev)for(const layer of prev.layers)compositor.disposeLayerResource(layer.id);
 const doc=useEditorStore.getState().document;const layer=doc.layers[0];compositor.createLayerTexture(layer,[.2,.3,.4,.5]);
 const point=t=>{const margin=size/2+8;if(shape==='line')return{x:margin+t*length,y:height/2};if(shape==='diagonal')return{x:margin+t*length*.8,y:margin+t*length*.6};const distance=t*length,leg=length/3,index=Math.min(2,Math.floor(distance/leg)),f=(distance-index*leg)/leg;return{x:margin+(index%2?1-f:f)*leg*.95,y:margin+(index+f)*leg*Math.sqrt(1-.95**2)};};
 compositor.render(doc,{zoom:Math.min(1024/width,768/height),panX:0,panY:0},{width:1024,height:768,dpr:1});gl.finish();
 for(let i=0;i<5;i++)await raf();
 const first=point(0);flushSync(()=>interaction.onPointerDown(pointer('pointerdown',first.x,first.y)));
 if(!state.strokeRef.current)throw new Error('Pointer did not start a real brush stroke');
 let previous=await raf();let previousWall=performance.now();const rows=[];
 for(let i=1;i<=frames;i++){
  const now=performance.now();metrics={};const p=point(i/frames);interaction.onPointerMove(pointer('pointermove',p.x,p.y));const eventMs=performance.now()-now;
  const r=performance.now();compositor.render(doc,{zoom:Math.min(1024/width,768/height),panX:0,panY:0},{width:1024,height:768,dpr:1});const renderMs=performance.now()-r;
  hostDirty.current=false;const row={...metrics,eventMs,renderMs,workMs:performance.now()-now};metrics=null;
  const stamp=await raf();row.frameMs=stamp-previous;previous=stamp;const wall=performance.now();row.frameWallMs=wall-previousWall;previousWall=wall;rows.push(row);
 }
 const last=point(1);const t=performance.now();flushSync(()=>interaction.endPointer(pointer('pointerup',last.x,last.y)));gl.finish();const finishMs=performance.now()-t;
 const summary={};for(const key of ['eventMs','coverageToTextureBytesRegion','extendBrushStroke','applyMs','fboMs','renderMs','workMs','frameMs','frameWallMs'])summary[key]=summarize(rows.map(r=>r[key]||0));
 summary.slowWallFrames=rows.filter(r=>r.frameWallMs>25).length;summary.slowFrames=rows.filter(r=>r.frameMs>25).length;summary.overBudgetWork=rows.filter(r=>r.workMs>16.667).length;summary.uploadBytes=rows.reduce((s,r)=>s+(r.uploadBytes||0),0);summary.framebufferCreates=rows.reduce((s,r)=>s+(r.createFramebuffer||0),0);summary.finishMs=finishMs;summary.historyCommands=useEditorStore.getState().history.undoStack.length;summary.glError=gl.getError();
 return {config,summary,rows};
};

// Native pixel/history proof, run separately from all timing samples.
window.runBrushSemantics=async()=>{
 const scenarios=['brush','eraser','mask','dodgeBurn','sponge','selected-symmetry','opacity','color','blend','channel','channel-delayed','channel-before-down','tool','effect'];
 const output=[];
 for(const scenario of scenarios){
  const width=768,height=384,kind=scenario==='mask'?'mask':'layer';
  const prev=useEditorStore.getState().document;
  let doc=createBlankDocument(width,height);let layer=doc.layers[0];
  if(kind==='mask'){layer={...layer,hasMask:true};doc={...doc,layers:[layer]};}
  if(scenario==='selected-symmetry'){
   const data=new Float32Array(width*height);for(let y=40;y<330;y++)for(let x=30;x<740;x++)data[y*width+x]=x%96<48?.4:1;
   doc={...doc,selection:createSelectionFromMask(width,height,data)};
  }
  const activeTool=['eraser','dodgeBurn','sponge'].includes(scenario)?scenario:scenario==='effect'?'dodgeBurn':'brush';
  const channelTarget={red:true,green:true,blue:true};
  flushSync(()=>{useEditorStore.getState().setDocument(doc);useEditorStore.setState({activeTool,activeEditTarget:{kind,layerId:layer.id},channelTarget,viewport:{zoom:1,panX:0,panY:0},foregroundColor:'#d84b35',toolOptions:{...useEditorStore.getState().toolOptions,brushSize:84,brushHardness:70,brushOpacity:37,brushFlow:45,brushSpacing:15,brushSmoothing:35,paintBlendMode:'normal',dodgeBurnMode:'dodge',dodgeBurnExposure:45,dodgeBurnRange:'midtones',spongeMode:'desaturate',spongeRate:40,symmetryMode:scenario==='selected-symmetry'?'horizontal':'off'}});});
  flushSync(()=>root.render(React.createElement(Harness,{key:scenario})));
  if(prev)for(const l of prev.layers)compositor.disposeLayerResource(l.id);
  compositor.setChannelTarget(channelTarget);compositor.createLayerTexture(layer,[.2,.3,.4,.5]);if(kind==='mask')compositor.createMask(layer,.6);
  const composites=[];const hash=async()=>{const composite=compositor.readCompositePixelsSrgb16(useEditorStore.getState().document).data;composites.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',composite))).map(v=>v.toString(16).padStart(2,'0')).join(''));const data=compositor.captureDrawableTiles(layer.id,kind,layer.id,[{x:0,y:0,width,height}])[0].data;return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(data.buffer,data.byteOffset,data.byteLength)))).map(v=>v.toString(16).padStart(2,'0')).join('');};
  const before=await hash();const hashes=[];if(scenario==='channel-before-down')flushSync(()=>useEditorStore.setState({channelTarget:{red:true,green:false,blue:false}}));
  flushSync(()=>interaction.onPointerDown(pointer('pointerdown',80,80)));hashes.push(await hash());
  for(const [i,p] of [[160,100],[270,150],[510,190],[640,210],[500,160]].entries()){
   if(i===2)flushSync(()=>{
    const editor=useEditorStore.getState();
    if(scenario==='opacity')useEditorStore.setState({toolOptions:{...editor.toolOptions,brushOpacity:72}});
    if(scenario==='color')useEditorStore.setState({foregroundColor:'#36b9e8'});
    if(scenario==='blend')useEditorStore.setState({toolOptions:{...editor.toolOptions,paintBlendMode:'multiply'}});
    if(scenario==='channel'||scenario==='channel-delayed'){const channelTarget={red:true,green:false,blue:false};useEditorStore.setState({channelTarget});if(scenario==='channel')compositor.setChannelTarget(channelTarget);}
    if(scenario==='tool')useEditorStore.setState({activeTool:'eraser'});
    if(scenario==='effect')useEditorStore.setState({toolOptions:{...editor.toolOptions,dodgeBurnMode:'burn',dodgeBurnExposure:65}});
   });
   if((scenario==='channel-delayed'&&i===3)||(scenario==='channel-before-down'&&i===1)){compositor.setChannelTarget(useEditorStore.getState().channelTarget);compositor.render(doc,{zoom:1,panX:0,panY:0},{width:1024,height:768,dpr:1});hostDirty.current=false;}else if(scenario!=='channel-before-down'&&scenario!=='channel-delayed'){compositor.setChannelTarget(useEditorStore.getState().channelTarget);compositor.render(doc,{zoom:1,panX:0,panY:0},{width:1024,height:768,dpr:1});hostDirty.current=false;}
   flushSync(()=>interaction.onPointerMove(pointer('pointermove',p[0],p[1])));hashes.push(await hash());
  }
  flushSync(()=>interaction.endPointer(pointer('pointerup',500,160)));
  const after=await hash(),historyCommands=useEditorStore.getState().history.undoStack.length;
  flushSync(()=>useEditorStore.getState().undo());const undo=await hash();
  flushSync(()=>useEditorStore.getState().redo());const redo=await hash();
  if(before===after||undo!==before||redo!==after||historyCommands!==1||gl.getError()!==0)throw new Error('Native semantic or undo failure: '+scenario+JSON.stringify({before,after,undo,redo,historyCommands}));
  output.push({scenario,before,hashes,composites,after,undo,redo,historyCommands});
 }
 return output;
};
