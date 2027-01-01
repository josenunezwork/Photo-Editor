/** Brings the two networks of the fine edge to this Mac, after a yes: their makers' own files are fetched once, from the makers' pages, and put together for Core ML here (buildNetwork.ts). */
import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { release } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { loadModelFiles } from '@/ui/canvas/segmentation-lazy/promptSegmentationRuntime';

import { buildEdgeNetworks } from '../buildEdgeNetworks.mjs';
import { writeWeights } from './buildNetwork';
import { areEdgeNetworksSound, EDGE_NETWORK_NAMES, EDGE_NETWORKS, EDGE_SOURCES, edgeFolder, helperIn, partsOf, sumOf, type EdgeNetworkName } from './edgeNetworks';

const MB = (bytes: number): string => `${Math.round(bytes / 1_000_000).toString()} MB`;
const inAll = (each: (name: EdgeNetworkName) => number): string => MB(EDGE_NETWORK_NAMES.reduce((sum, name) => sum + each(name), 0));
/** macOS 15, by the number of its kernel. */
const LEAST_KERNEL = 24;

export interface Bringing {
  /** A folder that holds the makers' files already, under any names. Null: they are fetched. */
  readonly from: string | null;
  /** The person's yes. It is asked for where something has to be fetched, and nothing is fetched without it. */
  readonly isAgreed: (question: string) => Promise<boolean>;
  readonly say: (line: string) => void;
  /** Builds the helper at that path. Null, or why it could not. */
  readonly build?: (output: string) => string | null;
}

async function makersFile(name: EdgeNetworkName, { from, say }: Bringing): Promise<Uint8Array> {
  const { file } = EDGE_NETWORKS[name];
  if (from === null) {
    let tenths = 0;
    const onProgress = ({ loaded, total }: { readonly loaded: number; readonly total: number }): void => { const now = Math.floor(loaded / total * 10); if (now > tenths) { tenths = now; say(`${name}: ${(now * 10).toString()} %`); } };
    return (await loadModelFiles({ file }, { caches: null, mayDownload: true, onProgress })).file;
  }
  const path = readdirSync(from).map((one) => join(from, one)).find((one) => { const has = statSync(one); return has.isFile() && has.size === file.byteLength && sumOf(one) === file.sha256; });
  if (!path) throw new Error(`No file in ${from} is the one of ${file.url}`);
  return readFileSync(path);
}

/** Not a byte more is written than there should be. */
function writeNetwork(folder: string, name: EdgeNetworkName, file: Uint8Array): void {
  const at = partsOf(folder, name), { program, weights } = EDGE_NETWORKS[name], ours = (path: string): Buffer => readFileSync(join(EDGE_SOURCES, path));
  mkdirSync(dirname(at.weights), { recursive: true });
  writeFileSync(at.program, gunzipSync(ours(`${name}.mlmodel.gz`), { maxOutputLength: program.byteLength }));
  const to = openSync(at.weights, 'wx');
  let written = 0;
  try {
    writeWeights(file, ours(`${name}.weights.txt`).toString('utf8'), (piece) => {
      written += piece.length;
      if (written > weights.byteLength) throw new Error(`The network for the ${name} came out too large.`);
      writeSync(to, piece);
    });
  } finally { closeSync(to); }
  const [model, numbers] = [randomUUID().toUpperCase(), randomUUID().toUpperCase()], told = (path: string, description: string) => ({ author: 'com.apple.CoreML', description, name: path, path: `com.apple.CoreML/${path}` });
  writeFileSync(join(at.package, 'Manifest.json'), JSON.stringify({ fileFormatVersion: '1.0.0', itemInfoEntries: { [model]: told('model.mlmodel', 'CoreML Model Specification'), [numbers]: told('weights', 'CoreML Model Weights') }, rootModelIdentifier: model }));
}

/** True when they are here at the end. */
export async function bringEdgeNetworks(bringing: Bringing): Promise<boolean> {
  const { build = buildEdgeNetworks, from, isAgreed, say } = bringing, folder = edgeFolder(), part = `${folder}.${process.pid.toString()}.part`;
  if (areEdgeNetworksSound(folder)) { say(`The networks of the fine edge are on this Mac: ${folder}`); return true; }
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || Number(release().split('.')[0]) < LEAST_KERNEL) { say('The networks of the fine edge need a Mac with Apple’s own chip and macOS 15.'); return false; }
  const fetched = inAll((name) => EDGE_NETWORKS[name].file.byteLength), kept = inAll((name) => EDGE_NETWORKS[name].weights.byteLength), host = new URL(EDGE_NETWORKS.outline.file.url).hostname;
  if (from === null && !await isAgreed(`The two networks of the fine edge are fetched once from ${host} (${fetched}) and take ${kept} on this Mac. Nothing about a photo is sent. Fetch them?`)) { say('Nothing was fetched.'); return false; }
  rmSync(part, { recursive: true, force: true });
  try {
    // The helper first: where it cannot be built, nothing has to be fetched.
    const lacks = build(helperIn(part));
    if (lacks !== null) { say(lacks); return false; }
    for (const name of EDGE_NETWORK_NAMES) writeNetwork(part, name, await makersFile(name, bringing));
    if (!areEdgeNetworksSound(part)) throw new Error('What was made of the files is not what it should be, so nothing was kept.');
    rmSync(folder, { recursive: true, force: true });
    renameSync(part, folder);
  } finally { rmSync(part, { recursive: true, force: true }); }
  say(`Cut-outs get their fine edge from them from now on: ${folder}`);
  return true;
}
