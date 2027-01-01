/** The networks of the fine edge come to this Mac only after a yes, from their makers' own pages, whole or not at all. */
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { bringEdgeNetworks } from './bringEdgeNetworks';
import { areEdgeNetworksHere, areEdgeNetworksSound, EDGE_NETWORK_NAMES, EDGE_NETWORKS, edgeFolder, helperIn, readyIn, weightsIn } from './edgeNetworks';

// Nothing is asked of the networks at the end: there are none here.
vi.mock('./edgeHost', async (real) => ({ ...await real<object>(), lacksRoom: () => Promise.resolve('full') }));
vi.mock('./buildNetwork', () => ({ writeWeights: (_file: Uint8Array, _recipe: string, write: (piece: Uint8Array) => void) => { write(new Uint8Array(8)); } }));
let folder = '', said: string[] = [];
const fetched = vi.fn((_url: string | URL | Request, _how?: RequestInit) => Promise.resolve(new Response(new Uint8Array(1024))));
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'edge-networks-')); said = []; fetched.mockClear(); vi.stubEnv('GIMPSHOP_MODEL_CACHE', folder); vi.stubGlobal('fetch', fetched); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); rmSync(folder, { recursive: true, force: true }); });
const bring = (isAgreed: boolean, more: { readonly from?: string; readonly lacks?: () => string | null; readonly build?: (output: string) => string | null } = {}): Promise<boolean> => bringEdgeNetworks({ from: null, lacks: () => null, build: () => null, ...more, isAgreed: (question) => { said.push(question); return Promise.resolve(isAgreed); }, say: (line) => { said.push(line); } });

it('asks first, with the page and the size, and fetches nothing without a yes', async () => {
  expect([await bring(false), fetched.mock.calls.length, readdirSync(folder)]).toEqual([false, 0, []]);
  expect(said).toEqual([expect.stringMatching(/two networks .* from huggingface\.co \(548 MB\), and both take 562 MB on this Mac/u), 'Nothing was fetched.']);
});

it('fetches from the makers’ own page, and keeps neither bytes that are others nor what a broken run left', async () => {
  for (const pid of [2 ** 22 + 1, process.ppid]) mkdirSync(`${edgeFolder()}.${pid}.part`);
  await expect(bring(true)).rejects.toThrow();
  const [[url, how]] = fetched.mock.calls as [[string, RequestInit]];
  expect([url, how.credentials, how.body, fetched.mock.calls.length]).toEqual([EDGE_NETWORKS.outline.file.url, 'omit', undefined, 1]);
  for (const name of EDGE_NETWORK_NAMES) expect(EDGE_NETWORKS[name].file.url).toMatch(/^https:\/\/huggingface\.co\/[\w-]+\/[\w-]+\/resolve\/[0-9a-f]{40}\/model\.safetensors$/u);
  expect([readdirSync(folder).map((one) => join(folder, one)), areEdgeNetworksHere()]).toEqual([[`${edgeFolder()}.${process.ppid}.part`], false]);
});

it('takes files that are here already only where they are the makers’ to the last byte, and asks for no yes', async () => {
  const own = join(folder, 'own');
  mkdirSync(own);
  writeFileSync(join(own, 'model.safetensors'), '');
  truncateSync(join(own, 'model.safetensors'), EDGE_NETWORKS.outline.file.byteLength);
  await expect(bring(false, { from: own })).rejects.toThrow('No file in');
  expect([said, readdirSync(folder), fetched.mock.calls.length]).toEqual([[], ['own'], 0]);
});

/** Small files in the place of the makers' own, and a helper that makes ready by copying. `isRight`: what comes out of the files is what should. */
async function withSmallFiles(isRight: boolean, then: (more: { readonly from: string; readonly build: (output: string) => null }) => Promise<void>): Promise<void> {
  const own = join(folder, 'own'), file = 'the makers’ own', kept = (bytes: Uint8Array): object => ({ byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }), pinned = EDGE_NETWORK_NAMES.map((name) => structuredClone(EDGE_NETWORKS[name]));
  mkdirSync(own);
  writeFileSync(join(own, 'model.safetensors'), file);
  const build = (output: string): null => { mkdirSync(dirname(output)); writeFileSync(output, '#!/bin/sh\ncp -R "$2/Data/com.apple.CoreML" "$3"\n', { mode: 0o755 }); return null; };
  try {
    for (const name of EDGE_NETWORK_NAMES) { Object.assign(EDGE_NETWORKS[name].file, kept(Buffer.from(file))); if (isRight) Object.assign(EDGE_NETWORKS[name].weights, kept(new Uint8Array(8))); }
    await then({ from: own, build });
  } finally { EDGE_NETWORK_NAMES.forEach((name, at) => { Object.assign(EDGE_NETWORKS[name].file, pinned[at]!.file); Object.assign(EDGE_NETWORKS[name].weights, pinned[at]!.weights); }); }
}

it('keeps nothing where something else came out of the makers’ files than should', async () => {
  await withSmallFiles(false, async (more) => { await expect(bring(false, more)).rejects.toThrow('nothing was kept'); });
  expect([readdirSync(folder), areEdgeNetworksHere()]).toEqual([['own'], false]);
});

it.runIf(process.platform === 'darwin')('makes a harmed helper or program anew from what is here, and fetches only the network that is lost', async () => {
  await withSmallFiles(true, async ({ build, from }) => {
    expect([await bring(false, { from, build }), areEdgeNetworksSound()]).toEqual([true, true]);
    const at = edgeFolder(), program = join(readyIn(at, 'outline'), 'model.mlmodel');
    for (const harm of [() => { truncateSync(helperIn(at), 9); }, () => { rmSync(program); }, () => { truncateSync(program, 9); appendFileSync(program, new Uint8Array(EDGE_NETWORKS.outline.program.byteLength - 9)); }]) {
      harm();
      said = [];
      expect([areEdgeNetworksSound(), await bring(false, { build }), areEdgeNetworksSound(), said[0], said.some((line) => line.endsWith('?'))]).toEqual([false, true, true, expect.stringContaining('nothing is fetched'), false]);
    }
    truncateSync(weightsIn(at, 'strands'), 3);
    said = [];
    expect([await bring(false, { build }), said[0]]).toEqual([false, expect.stringMatching(/^One of the two networks/u)]);
    await expect(bring(true, { build })).rejects.toThrow();
    expect(fetched.mock.calls.map(([url]) => url)).toEqual([EDGE_NETWORKS.strands.file.url]);
  });
});

it('fetches nothing where they could not run', async () => {
  expect(await bring(true, { lacks: () => 'This Mac is too old.' })).toBe(false);
  expect(await bring(true, { build: () => 'The developer tools are missing.' })).toBe(false);
  expect([said.filter((line) => !line.endsWith('?')), fetched.mock.calls.length, readdirSync(folder)]).toEqual([['This Mac is too old.', 'The developer tools are missing.'], 0, []]);
});

it('does not take harmed files for the networks', () => {
  const at = edgeFolder();
  mkdirSync(at);
  writeFileSync(helperIn(at), '');
  for (const name of EDGE_NETWORK_NAMES) { const path = join(readyIn(at, name), 'weights/weight.bin'); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, ''); truncateSync(path, EDGE_NETWORKS[name].weights.byteLength); }
  const kept = (name: 'outline' | 'strands'): [string, object] => [weightsIn(at, name).slice(at.length + 1), EDGE_NETWORKS[name].weights];
  writeFileSync(join(at, 'files.json'), JSON.stringify(Object.fromEntries([['edgeNetworks', { byteLength: 0, sha256: '' }], ...EDGE_NETWORK_NAMES.map(kept)])));
  expect([areEdgeNetworksHere(), areEdgeNetworksSound()]).toEqual([process.platform === 'darwin', false]);
}, 60_000);
