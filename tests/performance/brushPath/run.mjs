// Explicit native Chrome profile and semantic qualification; no Playwright dependency.
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { deepStrictEqual } from 'node:assert';
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const evidence = resolve(process.env.BRUSH_PROFILE_OUTPUT || resolve(tmpdir(), 'gr3-brush-evidence'));
const fixture = fileURLToPath(new URL('./fixture.js', import.meta.url));
const baselineRef = process.env.BRUSH_BASELINE_REF || '1b4a7c20';
const sourcePaths = ['src/tools/paint/brush.ts', 'src/ui/canvas/hooks/useCanvasInteraction.ts'];
const baselineSources = new Map(sourcePaths.map(path => [path, execFileSync('git', ['show', `${baselineRef}:${path}`], {cwd:root, encoding:'utf8'})]));
const tag = process.argv[2] || 'baseline';
await mkdir(`${evidence}/cache-${tag}`, {recursive:true});
const server = await createServer({configFile:false,root,cacheDir:`${evidence}/cache-${tag}`,logLevel:'error',resolve:{alias:{'@':`${root}/src`,react:`${root}/node_modules/react`, 'react-dom':`${root}/node_modules/react-dom`}},server:{host:'127.0.0.1',port:0,watch:null,fs:{allow:[root,evidence]}},plugins:[{name:'profile',async load(id){if(tag.startsWith('control')){for(const [path,source] of baselineSources)if(id===`${root}/${path}`)return source;}},configureServer(vite){vite.middlewares.use((req,res,next)=>{if(req.url!=='/profile')return next();res.setHeader('Content-Type','text/html');res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Embedder-Policy','require-corp');res.end(`<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="/@fs${encodeURI(fixture)}"></script></body></html>`);});},transform(code,id){if(!id.endsWith('/src/tools/paint/brush.ts'))return;for(const name of ['beginBrushStroke','extendBrushStroke','coverageToTextureBytesRegion']){code=code.replace(`export function ${name}(`,`function measured_${name}(`);code+=`\nexport function ${name}(...args) { const t=performance.now(); try { return measured_${name}(...args); } finally { globalThis.__brushMetrics?.('${name}',performance.now()-t); } }\n`;}return code;}}]});
await server.listen();
const origin=server.resolvedUrls.local[0];
const chrome=spawn(process.env.BRUSH_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--remote-debugging-port=0',`--user-data-dir=${evidence}/chrome-${tag}`,'--no-first-run','--no-default-browser-check','--enable-webgl','--ignore-gpu-blocklist','--use-angle=metal','--window-size=1280,900','about:blank'],{stdio:['ignore','ignore','pipe']});
let err='';chrome.stderr.on('data',x=>{err+=x;});
const until=async(fn)=>{for(let i=0;i<400;i++){const r=await fn();if(r)return r;await new Promise(r=>setTimeout(r,50));}throw new Error('timeout '+err.slice(-2000));};
let ws;
try{
const endpoint=await until(()=>err.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1]);
ws=new WebSocket(endpoint);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
let seq=0;const pending=new Map();ws.onmessage=ev=>{const m=JSON.parse(ev.data);if(m.method==='Runtime.exceptionThrown'||m.method==='Log.entryAdded')console.log(JSON.stringify(m));if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(m.error)p.reject(m.error);else p.resolve(m.result);}};
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params,sessionId}));});
const {targetId}=await send('Target.createTarget',{url:origin+'profile'});const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
await send('Runtime.enable',{},sessionId);await send('Log.enable',{},sessionId);
const evaluate=async(expression)=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
await until(()=>evaluate('Boolean(window.runBrushProfile)'));
const sourceSha256={};for(const path of [...sourcePaths,'src/engine/Compositor.ts']){const source=tag.startsWith('control')&&baselineSources.has(path)?baselineSources.get(path):await readFile(`${root}/${path}`);sourceSha256[path]=createHash('sha256').update(source).digest('hex');}
await writeFile(`${evidence}/${tag}-source.json`,JSON.stringify({baselineRef,sourceSha256,fixtureSha256:createHash('sha256').update(await readFile(fixture)).digest('hex')},null,2));
console.log(JSON.stringify({tag,environment:await evaluate('window.profileEnvironment')}));
if(process.env.PROFILE_MODE==='semantics'){const result=await evaluate('window.runBrushSemantics()');await writeFile(`${evidence}/${tag}.json`,JSON.stringify(result,null,2));if(process.env.BRUSH_COMPARE_TO)deepStrictEqual(result,JSON.parse(await readFile(process.env.BRUSH_COMPARE_TO,'utf8')));console.log(JSON.stringify({semanticScenarios:result.length,matchedReference:process.env.BRUSH_COMPARE_TO||null}));}else{
const matrix=process.env.PROFILE_CASES?JSON.parse(process.env.PROFILE_CASES):[
 {size:16,width:1024,height:1024,length:600,shape:'line'},
 {size:128,width:2048,height:2048,length:1800,shape:'diagonal'},
 {size:512,width:4096,height:3072,length:3200,shape:'diagonal'},
 {size:128,width:4096,height:3072,length:6400,shape:'zigzag'}];
const results=[];
for(const rate of [1,4]){
 await send('Emulation.setCPUThrottlingRate',{rate},sessionId);
 for(const config of matrix){
  await evaluate(`window.runBrushProfile(${JSON.stringify({...config,frames:30,warmup:true})})`);
  for(let repeat=0;repeat<3;repeat++){
   const result=await evaluate(`window.runBrushProfile(${JSON.stringify({...config,frames:180})})`);
   results.push({rate,repeat,...result});console.log(JSON.stringify({rate,repeat,config,summary:result.summary}));
   await writeFile(`${evidence}/${tag}.json`,JSON.stringify({tag,environment:await evaluate('window.profileEnvironment'),results},null,2));
  }
 }
}
}
}finally{ws?.close();chrome.kill('SIGTERM');await server.close();await writeFile(`${evidence}/${tag}-chrome.log`,err);}
