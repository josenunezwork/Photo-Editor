import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { TraceMap, decodedMappings } from '@jridgewell/trace-mapping';

function inventory(root) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const boot = new Set([...html.matchAll(/(?:src|href)="\.\/([^" ]+\.js)"/g)].map(match => match[1]));
  const totals = { boot: 0, precache: 0 };
  const sources = { boot: {}, precache: {} };
  for (const filename of fs.readdirSync(path.join(root, 'assets')).filter(file => file.endsWith('.js'))) {
    const file = `assets/${filename}`;
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const gzip = zlib.gzipSync(source).length;
    const weights = {};
    const add = (name, count) => { if (count > 0) weights[name] = (weights[name] ?? 0) + count; };
    const mapPath = path.join(root, `${file}.map`);
    if (fs.existsSync(mapPath)) {
      const map = new TraceMap(JSON.parse(fs.readFileSync(mapPath, 'utf8')));
      const lines = source.split('\n');
      decodedMappings(map).forEach((segments, lineIndex) => {
        const text = lines[lineIndex] ?? '';
        const footer = text.lastIndexOf('export{');
        if (segments.length === 0) { add('[generated or unmapped]', text.length); return; }
        add('[generated or unmapped]', segments[0][0]);
        segments.forEach((segment, index) => {
          const start = segment[0], end = segments[index + 1]?.[0] ?? text.length;
          const mappedEnd = footer >= start && footer < end ? footer : end;
          const name = segment.length < 4 ? '[generated or unmapped]' : map.sources[segment[1]].replace(/^(\.\.\/)+/, '');
          add(name, mappedEnd - start);
          add('[generated export table]', end - mappedEnd);
        });
      });
      add('[generated or unmapped]', lines.length - 1);
    }
    let weight = Object.values(weights).reduce((sum, count) => sum + count, 0);
    if (!weight) { weights['[generated or unmapped]'] = source.length; weight = source.length; }
    for (const kind of ['boot', 'precache']) {
      if (kind === 'boot' && !boot.has(file)) continue;
      totals[kind] += gzip;
      for (const [name, count] of Object.entries(weights)) sources[kind][name] = (sources[kind][name] ?? 0) + gzip * count / weight;
    }
  }
  return { totals, sources };
}
const baseline = inventory('.tmp/bootcut2/baseline/dist');
const before = inventory('.tmp/bootcut2/before-dist');
const after = inventory('dist');
let csv = 'budget,source,0145_attributed_gzip_bytes,before_attributed_gzip_bytes,added_since_0145_attributed_gzip_bytes,after_attributed_gzip_bytes,change_attributed_gzip_bytes\n';
for (const kind of ['boot', 'precache']) {
  const names = new Set([...Object.keys(baseline.sources[kind]), ...Object.keys(before.sources[kind]), ...Object.keys(after.sources[kind])]);
  for (const name of [...names].sort((a,b) => (before.sources[kind][b] ?? 0) - (baseline.sources[kind][b] ?? 0) - ((before.sources[kind][a] ?? 0) - (baseline.sources[kind][a] ?? 0)))) {
    const b = baseline.sources[kind][name] ?? 0, p = before.sources[kind][name] ?? 0, n = after.sources[kind][name] ?? 0;
    csv += [kind, name, b.toFixed(3), p.toFixed(3), (p-b).toFixed(3), n.toFixed(3), (n-p).toFixed(3)].join(',') + '\n';
  }
}
fs.writeFileSync('.artifacts/bootcut2/source-attribution.csv', csv);
fs.writeFileSync('.artifacts/bootcut2/attribution-totals.json', JSON.stringify({ runtime: { node: process.version, zlib: process.versions.zlib }, baseline: baseline.totals, before: before.totals, after: after.totals }, null, 2) + '\n');
