import { describe, expect, it } from 'vitest';
import {
  evaluateOfflineDeadCode,
  findOfflineDeadCode,
  OFFLINE_DEAD_CODE_SMALL_TOTAL_BYTES,
  OFFLINE_DEAD_CODE_SOURCE_BYTES,
} from './offline-dead-code';

const INDEX_HTML = '<script type="module" src="./assets/index-AAAAAAAA.js"></script><link rel="modulepreload" href="./assets/shared-BBBBBBBB.js">';
const ENTRY = 'assets/index-AAAAAAAA.js';
const SHARED = 'assets/shared-BBBBBBBB.js';
const ON_DEMAND = 'agent-lazy/run-CCCCCCCC.js';

/** Names of the installed declarations nothing offline reaches. */
function dead(artifacts: Record<string, string>, extra: { precached?: string[]; startedByWorkerCode?: string[] } = {}): string[] {
  return findOfflineDeadCode({
    artifacts,
    precached: (extra.precached ?? Object.keys(artifacts).filter((path) => path !== ON_DEMAND)).map((path) => `./${path}`),
    indexHtml: INDEX_HTML,
    startedByWorkerCode: extra.startedByWorkerCode ?? [],
    sourceMap: () => null,
  }).flatMap((entry) => entry.names).sort();
}

describe('findOfflineDeadCode', () => {
  it('counts the script in the head of the page as run, though its name has no hash', () => {
    const head = 'const kept = () => 1; window.first = kept();';
    const found = (indexHtml: string) => findOfflineDeadCode({ artifacts: { 'theme.js': head }, precached: ['./theme.js'], indexHtml, startedByWorkerCode: [], sourceMap: () => null });
    expect(found('<script src="./theme.js"></script>')).toEqual([]);
    expect(found('')).not.toEqual([]);
  });

  it('finds the half of a live installed chunk that only an on-demand chunk calls', () => {
    expect(dead({
      [ENTRY]: 'import{u as t}from"./shared-BBBBBBBB.js";t();import("../agent-lazy/run-CCCCCCCC.js");',
      [SHARED]: 'const n=1;function e(){return n}const r=2;function o(){return r}export{e as u,o as v};',
      [ON_DEMAND]: 'import{v as t}from"../assets/shared-BBBBBBBB.js";t();',
    })).toEqual(['o', 'r']);
  });

  it('is not misled by a local name that repeats a top-level one', () => {
    expect(dead({
      [ENTRY]: 'import{u as t}from"./shared-BBBBBBBB.js";t(1);',
      [SHARED]: 'function e(o){{let r=o;return r}}const r=2;function o(){return r}export{e as u,o as v};',
    })).toEqual(['o', 'r']);
  });

  it('follows import() to the exports its caller reads', () => {
    const shared = 'const a=1,b=2,c=3;export{a as x,b as y,c as z};';
    const entry = (call: string) => ({ [ENTRY]: call, [SHARED]: shared });
    expect(dead(entry('import("./shared-BBBBBBBB.js").then(e=>e.x);'))).toEqual(['b', 'c']);
    expect(dead(entry('const f=async()=>{const{y:e}=await import("./shared-BBBBBBBB.js");return e};f();'))).toEqual(['a', 'c']);
    expect(dead(entry('import("./shared-BBBBBBBB.js").then(e=>window.all=e);'))).toEqual([]);
  });

  it('ignores the preload list, which names chunks the page does not run', () => {
    expect(dead({
      [ENTRY]: 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./shared-BBBBBBBB.js"])))=>i.map(i=>d[i]);window.p=__vite__mapDeps;',
      [SHARED]: 'const a=1;export{a as x};',
    })).toEqual(['a']);
  });

  it('counts a worker URL and a chunk named as started by worker code', () => {
    const worker = 'worker-lazy/tile.worker-DDDDDDDD.js';
    const pack = 'worker-lazy/pack-EEEEEEEE.js';
    const artifacts = {
      [ENTRY]: `new Worker(new URL("../${worker}",import.meta.url));`,
      [worker]: 'const s=self;function e(){}s.onmessage=e;',
      [pack]: 'function p(){}export{p as q};',
    };
    expect(dead(artifacts)).toEqual(['p']);
    expect(dead(artifacts, { startedByWorkerCode: ['worker-lazy/pack'] })).toEqual([]);
  });

  it('counts a generated worker starter under its chunk, not under the source written before it', () => {
    const shared = 'function e(){}function w(o){return new Worker(""+new URL("../worker-lazy/a.worker-DDDDDDDD.js",import.meta.url).href)}export{e as u,w as v};';
    const found = findOfflineDeadCode({
      artifacts: { [ENTRY]: 'import"./shared-BBBBBBBB.js";', [SHARED]: shared }, precached: [ENTRY, SHARED], indexHtml: INDEX_HTML, startedByWorkerCode: [],
      sourceMap: (path) => path === SHARED ? JSON.stringify({ sources: ['src/before.ts'], names: [], mappings: 'AAAA' }) : null,
    });
    expect(found.map(({ source, names }) => [source, ...names]).sort()).toEqual([[SHARED, 'w'], ['src/before.ts', 'e']]);
  });

  it('does not let a display name keep a component in use', () => {
    expect(dead({ [ENTRY]: 'import"./shared-BBBBBBBB.js";', [SHARED]: 'const a=()=>1;a.displayName="Panel";export{a as x};' })).toEqual(['a', 'a']);
  });
});

describe('evaluateOfflineDeadCode', () => {
  const entry = (source: string, bytes: number) => ({ source, bytes, names: ['run'], chunks: [SHARED] });

  it('fails one large source and names what to move', () => {
    expect(evaluateOfflineDeadCode([entry('src/a.ts', OFFLINE_DEAD_CODE_SOURCE_BYTES)], [])).toEqual([]);
    const errors = evaluateOfflineDeadCode([entry('src/a.ts', OFFLINE_DEAD_CODE_SOURCE_BYTES + 1)], []);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('src/a.ts');
    expect(errors[0]).toContain('run');
  });

  it('fails many small ones together', () => {
    const count = Math.floor(OFFLINE_DEAD_CODE_SMALL_TOTAL_BYTES / OFFLINE_DEAD_CODE_SOURCE_BYTES) + 1;
    const found = Array.from({ length: count }, (_, index) => entry(`src/${index.toString()}.ts`, OFFLINE_DEAD_CODE_SOURCE_BYTES));
    expect(evaluateOfflineDeadCode(found, [])).toHaveLength(1);
    expect(evaluateOfflineDeadCode(found.slice(1), [])).toEqual([]);
  });

  it('holds an allowed source to its own number, and asks for a stale entry back', () => {
    const allowance = { source: 'src/a.ts', bytes: 3_000, reason: 'reviewed' };
    expect(evaluateOfflineDeadCode([entry('src/a.ts', 3_000)], [allowance])).toEqual([]);
    expect(evaluateOfflineDeadCode([entry('src/a.ts', 3_001)], [allowance])).toHaveLength(1);
    expect(evaluateOfflineDeadCode([], [allowance])[0]).toContain('delete its entry');
  });
});
