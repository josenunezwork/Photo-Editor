import fs from 'node:fs';
import path from 'node:path';
import { decodedMappings, TraceMap } from '@jridgewell/trace-mapping';
const root = process.cwd();
function attribute(dist, report) {
 const out = {boot:{},precache:{},nonAgent:{},agent:{}};
 for (const [chunk,sources] of Object.entries(report.allChunkSources)) {
  const group=chunk.startsWith('assets/')?'precache':Object.keys(report.nonAgentOnDemandChunkGzipBytes).some(r=>chunk.startsWith(r+'/'))?'nonAgent':'agent';
  const raw=fs.readFileSync(path.join(dist,chunk),'utf8');
  const map=new TraceMap(JSON.parse(fs.readFileSync(path.join(dist,chunk+'.map'),'utf8')));
  const lines=raw.split('\n'); const counts={};
  const decoded = decodedMappings(map);
  for(const [i,line] of lines.entries()) {
   const segments = decoded[i] || [];
   let previous=0, source='[unmapped framing]';
   for(const seg of segments) { counts[source]=(counts[source]||0)+Buffer.byteLength(line.slice(previous,seg[0]));previous=seg[0];source=seg.length>1?map.sources[seg[1]].replace(/^(\.\.\/)+/,''):'[unmapped framing]'; }
   counts[source]=(counts[source]||0)+Buffer.byteLength(line.slice(previous))+(i<lines.length-1?1:0);
  }
  const total=Object.values(counts).reduce((a,b)=>a+b,0); if(total !== Buffer.byteLength(raw)) throw new Error('Attribution omitted bytes: '+chunk); const gz=group==='precache'?report.chunkGzipBytes[path.basename(chunk)]:Object.values(group==='nonAgent'?report.nonAgentOnDemandChunkGzipBytes:report.onDemandChunkGzipBytes).find(c=>c[path.basename(chunk)]!==undefined)?.[path.basename(chunk)];
  const boot=group==='precache'&&report.bootChunks.includes(path.basename(chunk));
  for(const [s,b]of Object.entries(counts)) for(const g of [group,...(boot?['boot']:[])]) {const v=out[g][s]??={generated:0,gzipShare:0};v.generated+=b;v.gzipShare+=(gz||0)*b/total;}
 }
 return out;
}
const before=attribute('.artifacts/bootcut3/baseline/dist',JSON.parse(fs.readFileSync('.artifacts/bootcut3/baseline-report.json')));
const after=attribute('.artifacts/bootcut3/before-dist',JSON.parse(fs.readFileSync('.artifacts/bootcut3/before-report.json')));
fs.writeFileSync('.artifacts/bootcut3/source-attribution.json',JSON.stringify({method:'Generated UTF-8 bytes partitioned by source-map segments; gzip shares are proportional estimates only, not independently compressed source measurements.',baseline:before,head:after},null,2));
for(const group of ['boot','precache']) {const rows=[...new Set([...Object.keys(before[group]),...Object.keys(after[group])])].map(s=>({source:s,generatedDelta:(after[group][s]?.generated||0)-(before[group][s]?.generated||0),gzipShareDelta:(after[group][s]?.gzipShare||0)-(before[group][s]?.gzipShare||0)})).sort((a,b)=>b.gzipShareDelta-a.gzipShareDelta); console.log(group,rows.slice(0,32));}

const final=attribute('dist',JSON.parse(fs.readFileSync('.artifacts/bootcut3/qualified-report.json')));
const csv=['budget,source,baseline_generated_bytes,head_generated_bytes,added_since_baseline_generated_bytes,final_generated_bytes,final_minus_head_generated_bytes,baseline_gzip_share_estimate_bytes,head_gzip_share_estimate_bytes,final_gzip_share_estimate_bytes'];
for(const group of ['boot','precache']) {
 for(const source of [...new Set([...Object.keys(before[group]),...Object.keys(after[group]),...Object.keys(final[group])])].sort()) {
  const b=before[group][source]||{generated:0,gzipShare:0},h=after[group][source]||{generated:0,gzipShare:0},f=final[group][source]||{generated:0,gzipShare:0};
  csv.push([group,JSON.stringify(source),b.generated,h.generated,h.generated-b.generated,f.generated,f.generated-h.generated,b.gzipShare.toFixed(3),h.gzipShare.toFixed(3),f.gzipShare.toFixed(3)].join(','));
 }
}
fs.writeFileSync('.artifacts/bootcut3/source-attribution.csv',csv.join('\n')+'\n');
