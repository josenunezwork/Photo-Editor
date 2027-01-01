/** Brings the two networks of the fine edge to this Mac, after a yes: their makers' own files are fetched once, from the makers' pages, and put together for Core ML here (buildNetwork.ts). */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, copyFileSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { loadModelFiles } from '@/ui/canvas/segmentation-lazy/promptSegmentationRuntime';

import { lacksDesk } from '../../pydesk/lockedPython';
import { buildHelper } from './buildHelper';
import { writeWeights } from './buildNetwork';
import { drawIn, lacksRoom, NEEDS, suits, thisMac } from './edgeHost';
import { areEdgeNetworksSound, areWeightsSound, EDGE_NETWORK_NAMES, EDGE_NETWORKS, EDGE_SOURCES, edgeFolder, helperIn, readyIn, sumOf, weightsIn, writeRecord, type EdgeNetworkName } from './edgeNetworks';

const MB = (bytes: number): string => `${Math.round(bytes / 1_000_000).toString()} MB`;
const inAll = (names: readonly EdgeNetworkName[], each: (name: EdgeNetworkName) => number): string => MB(names.reduce((sum, name) => sum + each(name), 0));

export interface Bringing {
  /** A folder that holds the makers' files already, under any names. Null: they are fetched. */
  readonly from: string | null;
  /** The person's yes. It is asked for where something has to be fetched, and nothing is fetched without it. */
  readonly isAgreed: (question: string) => Promise<boolean>;
  readonly say: (line: string) => void;
  /** What this Mac lacks for it, or null. */
  readonly lacks?: () => string | null;
  /** Builds the helper at that path. Null, or why it could not. */
  readonly build?: (output: string) => string | null;
}

const lacksHere = (): string | null => suits() ? lacksDesk() : `The networks of the fine edge need ${NEEDS}.`;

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

/** A package as Core ML takes it. `file`: the makers' own, or the path of numbers that were made of it before. Not a byte more is written than there should be. */
function writePackage(at: string, name: EdgeNetworkName, file: Uint8Array | string): void {
  const data = join(at, 'Data/com.apple.CoreML'), path = join(data, 'weights/weight.bin'), { program, weights } = EDGE_NETWORKS[name], ours = (one: string): Buffer => readFileSync(join(EDGE_SOURCES, one));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(join(data, 'model.mlmodel'), gunzipSync(ours(`${name}.mlmodel.gz`), { maxOutputLength: program.byteLength }));
  if (typeof file === 'string') copyFileSync(file, path, constants.COPYFILE_FICLONE);
  else {
    const to = openSync(path, 'wx');
    let written = 0;
    try {
      writeWeights(file, ours(`${name}.weights.txt`).toString('utf8'), (piece) => {
        written += piece.length;
        if (written > weights.byteLength) throw new Error(`The network for the ${name} came out too large.`);
        writeSync(to, piece);
      });
    } finally { closeSync(to); }
  }
  const [model, numbers] = [randomUUID().toUpperCase(), randomUUID().toUpperCase()], told = (one: string, description: string) => ({ author: 'com.apple.CoreML', description, name: one, path: `com.apple.CoreML/${one}` });
  writeFileSync(join(at, 'Manifest.json'), JSON.stringify({ fileFormatVersion: '1.0.0', itemInfoEntries: { [model]: told('model.mlmodel', 'CoreML Model Specification'), [numbers]: told('weights', 'CoreML Model Weights') }, rootModelIdentifier: model }));
}

/** Made ready for this Mac, the package is not needed any more. */
function makeReady(folder: string, name: EdgeNetworkName, file: Uint8Array | string): void {
  const made = join(folder, `${name}.mlpackage`);
  writePackage(made, name, file);
  const { status, stderr } = spawnSync(helperIn(folder), ['compile', made, readyIn(folder, name)], { encoding: 'utf8', timeout: 300_000 });
  if (status !== 0) throw new Error(`The network for the ${name} could not be made ready for this Mac. ${stderr}`.trim());
  rmSync(made, { recursive: true });
}

/** Both are asked once, through all that a cut-out goes through. The system sets up its graphics chip for a network at the first call, for up to half a minute, and no wish has to wait for that. */
async function tryOut(folder: string, say: (line: string) => void): Promise<void> {
  const signal = new AbortController().signal, side = 256, photo = { width: side, height: side, data: new Uint8ClampedArray(side * side * 4) }, mask = new Uint8Array(side * side);
  for (let p = 0; p < mask.length; p += 1) { const isIn = Math.hypot(p % side - side / 2, Math.floor(p / side) - side / 2) < side / 4; photo.data.set(isIn ? [200, 40, 30, 255] : [40, 160, 60, 255], p * 4); mask[p] = isIn ? 255 : 0; }
  const lacks = await lacksRoom(mask.length, thisMac);
  if (lacks) { say(`They were not tried now, for ${lacks === 'busy' ? 'another large model is in memory' : 'there is too little free memory'}.`); return; }
  const drawn = await drawIn(folder, { photo, mask, isOwn: false, isSettled: false }, signal).catch((error: unknown) => { throw new Error(`The networks do not run on this Mac: ${error instanceof Error ? error.message : String(error)}`); });
  if (!drawn) throw new Error('The networks run on this Mac, but what they see is wrong.');
  say('Both networks were asked once, and they answered.');
}

/** What a run that was broken off left there, half a gigabyte and more. A run that still goes keeps its own. */
function clearBroken(folder: string): void {
  const home = dirname(folder);
  mkdirSync(home, { recursive: true });
  for (const one of readdirSync(home)) {
    const pid = one.startsWith(`${basename(folder)}.`) ? /\.(\d+)\.part$/u.exec(one)?.[1] : undefined;
    if (pid === undefined) continue;
    try { process.kill(Number(pid), 0); } catch { rmSync(join(home, one), { recursive: true, force: true }); }
  }
}

/** True when they are here at the end. */
export async function bringEdgeNetworks(bringing: Bringing): Promise<boolean> {
  const { build = buildHelper, from, isAgreed, lacks = lacksHere, say } = bringing, folder = edgeFolder(), part = `${folder}.${process.pid.toString()}.part`, why = lacks();
  if (why !== null) { say(why); return false; }
  if (areEdgeNetworksSound(folder)) { say(`The networks of the fine edge are on this Mac: ${folder}`); await tryOut(folder, say); return true; }
  // Numbers that are whole are kept: then only the helper or a program was harmed, and that is made anew here.
  const lost = EDGE_NETWORK_NAMES.filter((name) => !areWeightsSound(folder, name));
  const fetched = inAll(lost, (name) => EDGE_NETWORKS[name].file.byteLength), kept = inAll(EDGE_NETWORK_NAMES, (name) => EDGE_NETWORKS[name].weights.byteLength), host = new URL(EDGE_NETWORKS.outline.file.url).hostname, what = lost.length === 1 ? 'One of the two networks of the fine edge is' : 'The two networks of the fine edge are';
  if (!lost.length) say('A part of the networks was harmed. It is made anew from what is here, and nothing is fetched.');
  else if (from === null && !await isAgreed(`${what} fetched once from ${host} (${fetched}), and both take ${kept} on this Mac. Nothing about a photo is sent. Whose they are, and what they may be used for, stands in desktop/native/edgeNetworks/NOTICE.txt. Shall it go on?`)) { say('Nothing was fetched.'); return false; }
  clearBroken(folder);
  rmSync(part, { recursive: true, force: true });
  try {
    // The helper first: where it cannot be built, nothing has to be fetched.
    const unbuilt = build(helperIn(part));
    if (unbuilt !== null) { say(unbuilt); return false; }
    for (const name of EDGE_NETWORK_NAMES) makeReady(part, name, lost.includes(name) ? await makersFile(name, bringing) : weightsIn(folder, name));
    if (!EDGE_NETWORK_NAMES.every((name) => areWeightsSound(part, name))) throw new Error('What was made of the files is not what it should be, so nothing was kept.');
    writeRecord(part);
    await tryOut(part, say);
    rmSync(folder, { recursive: true, force: true });
    renameSync(part, folder);
  } finally { rmSync(part, { recursive: true, force: true }); }
  say(`The networks of the fine edge are on this Mac now: ${folder}`);
  return true;
}
