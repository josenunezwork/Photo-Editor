/**
 * How near a cut-out's edge lies to the true one, before and after it is drawn at full size. 24 made scenes whose truth is
 * known: hard, hair, blurred by depth and see-through things, each on plain, fading and textured ground, two of each. Every
 * thing has a hard part too, so the place where hard meets soft is in it.
 *   npx vite-node scripts/score/edges.ts            the table, last one line of JSON
 *   … --only <pattern>    only these scenes, as `--only 'hard|hair'` beside `--only 'blur|glass'`
 *   … --out <folder>        also each scene as gray pictures (.pgm): the truth, before and after
 * Each scene comes twice: `steps`, as a small finder hands an outline over, and `soft`, as a cut-out with its own softness.
 * The number is the wrong cover in pixels for each pixel of edge length: 1 means the edge lies one pixel off. Smaller is better.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { outlineAtFullSize } from '../../src/lib/marketplace/outlineAtFullSize';

import { EDGE_SEED, edgeError, edgeScene, GROUNDS, H, KINDS, W } from './edgeScene';

const only = process.argv.includes('--only') ? new RegExp(process.argv[process.argv.indexOf('--only') + 1]!, 'u') : null;
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1]! : null, sums: Record<string, number[]> = {};
if (out) mkdirSync(out, { recursive: true });
console.log('scene                 given   hard: before after   soft: before after   ms');
for (const kind of KINDS) for (const ground of GROUNDS) for (const turn of [0, 1]) {
  if (only && !only.test(`${kind} ${ground} ${turn + 1}`)) continue;
  const scene = edgeScene(kind, ground, turn);
  for (const given of ['steps', 'soft'] as const) {
    const from = scene.given[given], t = performance.now(), after = outlineAtFullSize(scene.photo, from) ?? from, ms = Math.round(performance.now() - t), a = edgeError(scene, from), b = edgeError(scene, after);
    console.log(`${scene.name.padEnd(21)} ${given.padEnd(6)}  ${a.hard.toFixed(2).padStart(10)} ${b.hard.toFixed(2).padStart(5)}  ${a.soft.toFixed(2).padStart(12)} ${b.soft.toFixed(2).padStart(5)} ${String(ms).padStart(5)}`);
    const sum = sums[`${kind} ${given}`] ??= [0, 0, 0, 0, 0, 0];
    [a.hard, b.hard, a.soft, b.soft, b.hard > a.hard * 1.02 + 0.01 ? 6 : 0, b.soft > a.soft * 1.02 + 0.01 ? 6 : 0].forEach((v, i) => { sum[i] = sum[i]! + v / 6; });
    if (out) for (const [what, plane] of [['truth', Uint8Array.from(scene.truth, v => v * 255)], ['before', from], ['after', after]] as const) writeFileSync(join(out, `${scene.name.replaceAll(' ', '-')}-${given}-${what}.pgm`), Buffer.concat([Buffer.from(`P5 ${W} ${H} 255\n`), plane]));
  }
}
console.log('\nmean of six           hard: before after   soft: before after   worse: hard soft');
for (const [name, s] of Object.entries(sums)) console.log(`${name.padEnd(21)} ${s[0]!.toFixed(2).padStart(12)} ${s[1]!.toFixed(2).padStart(5)}  ${s[2]!.toFixed(2).padStart(12)} ${s[3]!.toFixed(2).padStart(5)}  ${String(Math.round(s[4]!)).padStart(11)} ${String(Math.round(s[5]!)).padStart(4)}`);
console.log(JSON.stringify({ seed: EDGE_SEED, ...Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, v.map(x => Number(x.toFixed(3)))])) }));
