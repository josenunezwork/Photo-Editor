import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1000;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_MAP = new Int8Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_MAP[B64.charCodeAt(i)] = i;

export function decodeVlqSegment(segment) {
  const out = [];
  let i = 0;
  while (i < segment.length) {
    let result = 0;
    let shift = 0;
    let continuation = true;
    while (continuation && i < segment.length) {
      const digit = B64_MAP[segment.charCodeAt(i++)];
      if (digit < 0) throw new Error(`Invalid VLQ char in ${segment}`);
      continuation = (digit & 32) !== 0;
      result += (digit & 31) << shift;
      shift += 5;
    }
    const negative = (result & 1) === 1;
    const value = result >>> 1;
    out.push(negative ? -value : value);
  }
  return out;
}

/**
 * Apportion a chunk's gzipBytes across its sourcemap sources[] by generated column spans.
 * Works with `sourcemapExcludeSources: true` (no sourcesContent needed, zero deps).
 */
export function attributeChunkGzipBySourcemap(jsCode, mapJson, chunkGzipBytes) {
  const sources = (mapJson.sources ?? []).map((s) => s.replace(/^(\.\.\/)+/, ''));
  if (sources.length === 0) return {};
  if (sources.length === 1) return { [sources[0]]: chunkGzipBytes };

  const jsLines = jsCode.split('\n');
  const mapLines = String(mapJson.mappings ?? '').split(';');
  const spansBySource = new Float64Array(sources.length);

  let sourceIdx = 0;
  for (let lineIdx = 0; lineIdx < mapLines.length; lineIdx++) {
    const lineMappings = mapLines[lineIdx];
    if (!lineMappings) continue;
    const lineLen = (jsLines[lineIdx] ?? '').length;
    const rawSegs = lineMappings.split(',');
    let genCol = 0;
    const decoded = [];
    for (const seg of rawSegs) {
      if (!seg) continue;
      const fields = decodeVlqSegment(seg);
      genCol += fields[0] ?? 0;
      let segSource = -1;
      if (fields.length >= 4) {
        sourceIdx += fields[1];
        segSource = sourceIdx;
      }
      decoded.push({ genCol, segSource });
    }
    for (let i = 0; i < decoded.length; i++) {
      const cur = decoded[i];
      if (cur.segSource < 0 || cur.segSource >= sources.length) continue;
      const nextCol = i + 1 < decoded.length ? decoded[i + 1].genCol : Math.max(cur.genCol, lineLen);
      const span = Math.max(0, nextCol - cur.genCol);
      spansBySource[cur.segSource] += span;
    }
  }

  let totalSpan = 0;
  for (let i = 0; i < spansBySource.length; i++) totalSpan += spansBySource[i];

  const out = {};
  if (totalSpan <= 0) {
    const share = chunkGzipBytes / sources.length;
    for (const src of sources) out[src] = (out[src] ?? 0) + share;
    return out;
  }
  for (let i = 0; i < sources.length; i++) {
    if (spansBySource[i] > 0) {
      out[sources[i]] = (out[sources[i]] ?? 0) + (chunkGzipBytes * spansBySource[i]) / totalSpan;
    }
  }
  return out;
}

function parseStaticImports(source) {
  const specs = [];
  for (const m of source.matchAll(/\bfrom\s*["']([^"']+)["']/g)) specs.push(m[1]);
  for (const m of source.matchAll(/\bimport\s*["']([^"']+)["']/g)) specs.push(m[1]);
  return specs;
}

function resolveRef(dir, spec) {
  const segs = spec.startsWith('/') || dir === '' ? [] : dir.split('/');
  for (const p of spec.split('/')) {
    if (p === '.' || p === '') continue;
    if (p === '..') segs.pop();
    else segs.push(p);
  }
  return segs.join('/');
}

function walkFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

export function analyzeDist(distDir) {
  const indexHtml = readFileSync(resolve(distDir, 'index.html'), 'utf8');
  const entryMatch = /<script\b(?=[^>]*\btype=["']module["'])[^>]*\bsrc=["']([^"']+\.js)["']/i.exec(indexHtml);
  if (!entryMatch) throw new Error('Missing entry script in index.html');
  const entryRel = entryMatch[1].replace(/^\.?\/+/, '');
  const bootSet = new Set([entryRel]);
  const preloadRe = /<link\b[^>]*\brel=["']modulepreload["'][^>]*\bhref=["']([^"']+\.js)["']/gi;
  for (let m = preloadRe.exec(indexHtml); m; m = preloadRe.exec(indexHtml)) {
    bootSet.add(m[1].replace(/^\.?\/+/, ''));
  }

  const precachePath = resolve(distDir, 'precache-manifest.json');
  const precacheUrls = existsSync(precachePath)
    ? JSON.parse(readFileSync(precachePath, 'utf8')).map((u) => u.replace(/^\.?\/+/, ''))
    : [];

  const allFiles = walkFiles(distDir).map((f) => relative(distDir, f).replace(/\\/g, '/'));
  const jsFiles = allFiles.filter((f) => f.endsWith('.js') && f !== 'sw.js').sort();

  const chunks = {};
  const jsTextByRel = {};
  for (const rel of jsFiles) {
    const abs = resolve(distDir, rel);
    const buf = readFileSync(abs);
    const text = buf.toString('utf8');
    jsTextByRel[rel] = text;
    const rawBytes = buf.byteLength;
    const gzipBytes = gzipSync(buf).byteLength;
    const root = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '';
    const mapAbs = `${abs}.map`;
    let sourceAttribution = {};
    let sourceCount = 0;
    if (existsSync(mapAbs)) {
      const mapJson = JSON.parse(readFileSync(mapAbs, 'utf8'));
      sourceCount = (mapJson.sources ?? []).length;
      sourceAttribution = attributeChunkGzipBySourcemap(text, mapJson, gzipBytes);
    }
    chunks[rel] = {
      path: rel,
      root,
      stem: basename(rel).replace(/-[A-Za-z0-9_-]{8}\.js$/, ''),
      rawBytes,
      gzipBytes,
      sourceCount,
      isEntry: rel === entryRel,
      isBoot: bootSet.has(rel),
      isPrecached: root === 'assets',
      staticImports: [],
      sourceAttribution,
    };
  }

  // Build static import edges
  for (const [rel, info] of Object.entries(chunks)) {
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const edges = new Set();
    for (const spec of parseStaticImports(jsTextByRel[rel])) {
      if (!spec.startsWith('.') && !spec.startsWith('/')) continue;
      const target = resolveRef(dir, spec);
      if (chunks[target]) edges.add(target);
    }
    info.staticImports = [...edges].sort();
  }

  // Static closure helper
  const staticClosure = (seed) => {
    const seen = new Set();
    const stack = [seed];
    while (stack.length) {
      const cur = stack.pop();
      if (seen.has(cur) || !chunks[cur]) continue;
      seen.add(cur);
      for (const next of chunks[cur].staticImports) {
        if (!seen.has(next)) stack.push(next);
      }
    }
    return [...seen].sort();
  };

  for (const [rel, info] of Object.entries(chunks)) {
    const closure = staticClosure(rel);
    const nonPrecachedClosure = closure.filter((c) => !chunks[c].isPrecached);
    info.closureChunks = closure;
    info.nonPrecachedClosureChunks = nonPrecachedClosure;
    info.nonPrecachedClosureGzipBytes = nonPrecachedClosure.reduce((s, c) => s + chunks[c].gzipBytes, 0);
    info.nonPrecachedClosureRawBytes = nonPrecachedClosure.reduce((s, c) => s + chunks[c].rawBytes, 0);
  }

  // Precache total (all files in precache-manifest.json, including non-JS)
  let precacheTotalRawBytes = 0;
  let precacheTotalGzipBytes = 0;
  const precacheByExt = {};
  for (const url of precacheUrls) {
    const rel = url === '' ? 'index.html' : url;
    const abs = resolve(distDir, rel);
    if (!existsSync(abs)) continue;
    const buf = readFileSync(abs);
    const gz = gzipSync(buf).byteLength;
    precacheTotalRawBytes += buf.byteLength;
    precacheTotalGzipBytes += gz;
    const ext = rel.includes('.') ? rel.slice(rel.lastIndexOf('.')) : '(dir)';
    precacheByExt[ext] ??= { count: 0, rawBytes: 0, gzipBytes: 0 };
    precacheByExt[ext].count += 1;
    precacheByExt[ext].rawBytes += buf.byteLength;
    precacheByExt[ext].gzipBytes += gz;
  }

  // Group source attributions
  const AGENT_ROOTS = new Set([
    'agent-lazy',
    'agent-brief-lazy',
    'agent-review-lazy',
    'agent-project-lazy',
    'agent-learn-lazy',
    'agent-look-lazy',
  ]);

  const groupSources = {
    entry: {},
    boot: {},
    precache: {},
    agentOnDemand: {},
    nonAgentOnDemand: {},
    firstUseAll: {},
  };

  const addAttr = (dest, attr) => {
    for (const [src, bytes] of Object.entries(attr)) {
      dest[src] = (dest[src] ?? 0) + bytes;
    }
  };

  let entryGzipBytes = 0;
  let entryRawBytes = 0;
  let bootGzipBytes = 0;
  let bootRawBytes = 0;
  let precacheJsGzipBytes = 0;
  let precacheJsRawBytes = 0;
  let agentOnDemandGzipBytes = 0;
  let agentOnDemandRawBytes = 0;
  let nonAgentOnDemandGzipBytes = 0;
  let nonAgentOnDemandRawBytes = 0;

  for (const info of Object.values(chunks)) {
    if (info.isEntry) {
      entryGzipBytes += info.gzipBytes;
      entryRawBytes += info.rawBytes;
      addAttr(groupSources.entry, info.sourceAttribution);
    }
    if (info.isBoot) {
      bootGzipBytes += info.gzipBytes;
      bootRawBytes += info.rawBytes;
      addAttr(groupSources.boot, info.sourceAttribution);
    }
    if (info.isPrecached) {
      precacheJsGzipBytes += info.gzipBytes;
      precacheJsRawBytes += info.rawBytes;
      addAttr(groupSources.precache, info.sourceAttribution);
    } else if (AGENT_ROOTS.has(info.root)) {
      agentOnDemandGzipBytes += info.gzipBytes;
      agentOnDemandRawBytes += info.rawBytes;
      addAttr(groupSources.agentOnDemand, info.sourceAttribution);
      addAttr(groupSources.firstUseAll, info.sourceAttribution);
    } else if (info.root !== 'raw-wasm' && info.root !== 'litert-wasm') {
      nonAgentOnDemandGzipBytes += info.gzipBytes;
      nonAgentOnDemandRawBytes += info.rawBytes;
      addAttr(groupSources.nonAgentOnDemand, info.sourceAttribution);
      addAttr(groupSources.firstUseAll, info.sourceAttribution);
    } else {
      nonAgentOnDemandGzipBytes += info.gzipBytes;
      nonAgentOnDemandRawBytes += info.rawBytes;
    }
  }

  return {
    entryRel,
    totals: {
      entryGzipBytes,
      entryRawBytes,
      bootGzipBytes,
      bootRawBytes,
      bootChunkCount: bootSet.size,
      precacheJsGzipBytes,
      precacheJsRawBytes,
      precacheTotalGzipBytes,
      precacheTotalRawBytes,
      precacheUrlCount: precacheUrls.length,
      precacheByExt,
      agentOnDemandGzipBytes,
      agentOnDemandRawBytes,
      nonAgentOnDemandGzipBytes,
      nonAgentOnDemandRawBytes,
    },
    chunks,
    groupSources,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const distDir = resolve(process.argv[2] ?? 'dist');
  const outPath = process.argv[3] ? resolve(process.argv[3]) : null;
  const result = analyzeDist(distDir);
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(result, null, 2));
  }
  console.log('=== TOTALS ===');
  console.log(JSON.stringify(result.totals, null, 2));

  const firstUse = Object.values(result.chunks)
    .filter((c) => !c.isPrecached)
    .sort((a, b) => b.gzipBytes - a.gzipBytes);

  console.log(`\n=== TOP 25 FIRST-USE CHUNKS (of ${firstUse.length}) BY OWN GZIP ===`);
  for (const c of firstUse.slice(0, 25)) {
    console.log(
      `${(c.gzipBytes / KB).toFixed(2).padStart(7)} kB gz | ${(c.rawBytes / KB).toFixed(2).padStart(8)} kB raw | closure ${(c.nonPrecachedClosureGzipBytes / KB).toFixed(2).padStart(7)} kB gz (${String(c.nonPrecachedClosureChunks.length).padStart(2)} chunks) | ${c.path}`,
    );
  }

  const byClosure = [...firstUse].sort((a, b) => b.nonPrecachedClosureGzipBytes - a.nonPrecachedClosureGzipBytes);
  console.log('\n=== TOP 15 FIRST-USE CHUNKS BY UNPRECACHED STATIC CLOSURE ===');
  for (const c of byClosure.slice(0, 15)) {
    console.log(
      `closure ${(c.nonPrecachedClosureGzipBytes / KB).toFixed(2).padStart(7)} kB gz (${String(c.nonPrecachedClosureChunks.length).padStart(2)}) | own ${(c.gzipBytes / KB).toFixed(2).padStart(7)} kB gz | ${c.path} -> [${c.nonPrecachedClosureChunks.map((x) => basename(x).replace(/-[A-Za-z0-9_-]{8}\.js$/, '')).join(', ')}]`,
    );
  }

  const bootChunks = Object.values(result.chunks)
    .filter((c) => c.isBoot)
    .sort((a, b) => b.gzipBytes - a.gzipBytes);
  console.log(`\n=== BOOT CHUNKS (${bootChunks.length}) ===`);
  for (const c of bootChunks) {
    console.log(`${(c.gzipBytes / KB).toFixed(2).padStart(7)} kB gz | ${(c.rawBytes / KB).toFixed(2).padStart(7)} kB raw | ${c.path}`);
  }
}
