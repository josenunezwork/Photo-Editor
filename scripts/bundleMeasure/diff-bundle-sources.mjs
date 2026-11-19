import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const KB = 1000;
const kb = (b) => `${(b / KB).toFixed(2)} kB`;
const signedKb = (b) => `${b >= 0 ? '+' : ''}${(b / KB).toFixed(2)} kB`;

export function buildBaselineFromAnalysis(analysis, commit, nodeVersion, zlibVersion) {
  const chunksByStem = {};
  for (const c of Object.values(analysis.chunks)) {
    const key = `${c.root}/${c.stem}`;
    chunksByStem[key] = (chunksByStem[key] ?? 0) + c.gzipBytes;
  }

  // Round source attribution to integer bytes for deterministic, compact storage
  const roundMap = (m) => {
    const entries = Object.entries(m)
      .map(([src, bytes]) => [src, Math.round(bytes)])
      .filter(([, bytes]) => bytes > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries);
  };

  return {
    schemaVersion: 1,
    mode: 'standalone',
    commit,
    runtime: { node: nodeVersion, zlib: zlibVersion },
    totals: {
      entryGzipBytes: analysis.totals.entryGzipBytes,
      bootGzipBytes: analysis.totals.bootGzipBytes,
      precacheJsGzipBytes: analysis.totals.precacheJsGzipBytes,
      precacheTotalRawBytes: analysis.totals.precacheTotalRawBytes,
      precacheTotalGzipBytes: analysis.totals.precacheTotalGzipBytes,
      agentOnDemandGzipBytes: analysis.totals.agentOnDemandGzipBytes,
      nonAgentOnDemandGzipBytes: analysis.totals.nonAgentOnDemandGzipBytes,
    },
    chunks: Object.fromEntries(
      Object.entries(chunksByStem).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    sources: {
      entry: roundMap(analysis.groupSources.entry),
      boot: roundMap(analysis.groupSources.boot),
      precache: roundMap(analysis.groupSources.precache),
      firstUse: roundMap(analysis.groupSources.firstUseAll),
    },
  };
}

export function topSourceDiffs(beforeMap, afterMap, topN = 8) {
  const keys = new Set([...Object.keys(beforeMap ?? {}), ...Object.keys(afterMap ?? {})]);
  const diffs = [];
  for (const src of keys) {
    const b = beforeMap?.[src] ?? 0;
    const a = afterMap?.[src] ?? 0;
    const delta = a - b;
    if (delta !== 0) {
      diffs.push({
        source: src,
        beforeBytes: b,
        afterBytes: a,
        deltaBytes: delta,
        status: b === 0 ? 'added' : a === 0 ? 'removed' : 'changed',
      });
    }
  }
  const growers = diffs.filter((d) => d.deltaBytes > 0).sort((x, y) => y.deltaBytes - x.deltaBytes);
  const shrinkers = diffs.filter((d) => d.deltaBytes < 0).sort((x, y) => x.deltaBytes - y.deltaBytes);
  return {
    totalChangedSources: diffs.length,
    netDeltaBytes: diffs.reduce((s, d) => s + d.deltaBytes, 0),
    topGrowers: growers.slice(0, topN),
    topShrinkers: shrinkers.slice(0, 3),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = resolve(process.argv[2]);
  const cur = JSON.parse(readFileSync(resolve(dir, 'dist-standalone-80521934e.json'), 'utf8'));
  const base = JSON.parse(readFileSync(resolve(dir, 'dist-standalone-8cdfb432b.json'), 'utf8'));
  const agentic = JSON.parse(readFileSync(resolve(dir, 'dist-agentic-80521934e.json'), 'utf8'));
  const hosted = JSON.parse(readFileSync(resolve(dir, 'dist-hosted-80521934e.json'), 'utf8'));

  const curBaseline = buildBaselineFromAnalysis(cur, '80521934e41b61860049fa9601dca68c2fc36c66', process.version, process.versions.zlib);
  const baseBaseline = buildBaselineFromAnalysis(base, '8cdfb432b', process.version, process.versions.zlib);

  writeFileSync(resolve(dir, 'sample-bundle-baseline-80521934e.json'), JSON.stringify(curBaseline, null, 2) + '\n');

  console.log('=== MODE TOTALS ON 80521934e ===');
  for (const [label, data] of [['standalone', cur], ['agentic', agentic], ['hosted', hosted]]) {
    const t = data.totals;
    const topFirstUse = Object.values(data.chunks).filter((c) => !c.isPrecached).sort((a, b) => b.gzipBytes - a.gzipBytes)[0];
    console.log(
      `${label.padEnd(11)} | entry ${kb(t.entryGzipBytes)} | boot ${kb(t.bootGzipBytes)} | precacheJS ${kb(t.precacheJsGzipBytes)} | precacheAllRaw ${(t.precacheTotalRawBytes / 1_000_000).toFixed(2)} MB (${kb(t.precacheTotalGzipBytes)} gz) | agentOD ${kb(t.agentOnDemandGzipBytes)} | nonAgentOD ${kb(t.nonAgentOnDemandGzipBytes)} | largestFirstUse ${topFirstUse?.path} (${kb(topFirstUse?.gzipBytes ?? 0)})`,
    );
  }

  console.log('\n=== DELTA 8cdfb432b -> 80521934e (STANDALONE) ===');
  for (const [groupKey, label, bTot, aTot] of [
    ['entry', 'Entry', baseBaseline.totals.entryGzipBytes, curBaseline.totals.entryGzipBytes],
    ['boot', 'Boot', baseBaseline.totals.bootGzipBytes, curBaseline.totals.bootGzipBytes],
    ['precache', 'Install precache (JS)', baseBaseline.totals.precacheJsGzipBytes, curBaseline.totals.precacheJsGzipBytes],
    ['firstUse', 'First-use (all on-demand JS)', baseBaseline.totals.agentOnDemandGzipBytes + baseBaseline.totals.nonAgentOnDemandGzipBytes, curBaseline.totals.agentOnDemandGzipBytes + curBaseline.totals.nonAgentOnDemandGzipBytes],
  ]) {
    const summary = topSourceDiffs(baseBaseline.sources[groupKey], curBaseline.sources[groupKey], 8);
    console.log(`\n[${label}] ${kb(bTot)} -> ${kb(aTot)} (${signedKb(aTot - bTot)}) across ${summary.totalChangedSources} changed source(s):`);
    for (const row of summary.topGrowers) {
      const tag = row.status === 'added' ? ' (new in group)' : '';
      console.log(`  ${signedKb(row.deltaBytes).padStart(9)}  (${kb(row.beforeBytes)} -> ${kb(row.afterBytes)})  ${row.source}${tag}`);
    }
    if (summary.topShrinkers.length > 0) {
      console.log('  largest reductions:');
      for (const row of summary.topShrinkers) {
        const tag = row.status === 'removed' ? ' (evicted from group)' : '';
        console.log(`  ${signedKb(row.deltaBytes).padStart(9)}  (${kb(row.beforeBytes)} -> ${kb(row.afterBytes)})  ${row.source}${tag}`);
      }
    }
  }

  console.log('\n=== BASELINE FILE SIZE ===');
  const jsonBytes = Buffer.byteLength(JSON.stringify(curBaseline, null, 2) + '\n');
  console.log(`sample-bundle-baseline-80521934e.json: ${(jsonBytes / KB).toFixed(2)} kB raw across ${Object.keys(curBaseline.chunks).length} logical chunks`);
}
