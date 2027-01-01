/** The two networks of the fine edge (desktop/python/finer_edge.py): where they come from, where they lie on this Mac, and whether what lies there is them to the last byte. Whose they are: desktop/native/edgeNetworks/NOTICE.txt. */
import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { localModelCacheDirectory } from '../../../../scripts/marketplaceBatch/liteRtNode';

interface Kept { readonly byteLength: number; readonly sha256: string }
export interface EdgeNetwork {
  /** The makers' own file, at one version of their page. */
  readonly file: Kept & { readonly url: string };
  /** The numbers, as buildNetwork.ts makes them of that file. */
  readonly weights: Kept;
  /** What is computed with them: desktop/native/edgeNetworks/NAME.mlmodel.gz, unpacked. */
  readonly program: Kept;
}
export type EdgeNetworkName = 'outline' | 'strands';
export const EDGE_NETWORKS: Readonly<Record<EdgeNetworkName, EdgeNetwork>> = {
  // BiRefNet_HR-matting, MIT: the whole thing in a small picture.
  outline: {
    file: { url: 'https://huggingface.co/ZhengPeng7/BiRefNet_HR-matting/resolve/235c7cfcaf922db398d9ef61365f7709dea159f0/model.safetensors', byteLength: 444_473_596, sha256: 'a5a4de698739ea5e0e8bbab28e1b293dde95092b87a442d566cbc585c53cef55' },
    weights: { byteLength: 502_493_344, sha256: '30a55a3351f16e62eb989b9f15ad9e7ddb1df698193b559b2181d4c002d7857c' },
    program: { byteLength: 1_329_920, sha256: '0bdd7ac6213b6fc165598e25fe3c14f2db2d31eac2359e5b9122d249cf53ac31' },
  },
  // ViTMatte small, Composition-1k, Apache-2.0: hair and threads in full size. Its training pictures were given for research only.
  strands: {
    file: { url: 'https://huggingface.co/hustvl/vitmatte-small-composition-1k/resolve/6a58ad7646403c1df626fbd746900aec7361ea1d/model.safetensors', byteLength: 103_294_572, sha256: 'bda9289db1bb6762d978b42d1c62ae3f34daf7497171a347a1d09657efd788cb' },
    weights: { byteLength: 59_115_168, sha256: 'cb19b3742988f55b479393a9acf93de86c5975b6fdae116fefd2e0cd87343955' },
    program: { byteLength: 265_186, sha256: '577a9810c20a940f0a77b2417160177e7121b14b429974ca4fa5dfcc48593ed0' },
  },
};
export const EDGE_NETWORK_NAMES = Object.keys(EDGE_NETWORKS) as readonly EdgeNetworkName[];

/** What ships with the app: the programs, the recipes for their weights, and the helper that runs them. */
export const EDGE_SOURCES = resolve(import.meta.dirname, '../../../native/edgeNetworks');
/** Each set of networks has a folder of its own, so a later set is never taken for this one. */
const PRINT = createHash('sha256').update(EDGE_NETWORK_NAMES.map((name) => EDGE_NETWORKS[name].weights.sha256 + EDGE_NETWORKS[name].program.sha256).join()).digest('hex').slice(0, 12);
export const edgeFolder = (): string => join(localModelCacheDirectory(), `edge-networks-${PRINT}`);
export const helperIn = (folder: string): string => join(folder, 'edgeNetworks');
/** As Core ML reads it once it is made ready for this Mac. */
export const readyIn = (folder: string, name: EdgeNetworkName): string => join(folder, `${name}.mlmodelc`);

const RECORD = 'files.json', numbersOf = (name: EdgeNetworkName): string => `${name}.mlmodelc/weights/weight.bin`;
/** Where the numbers of one lie, as it is made ready. */
export const weightsIn = (folder: string, name: EdgeNetworkName): string => join(folder, numbersOf(name));
const sizeOf = (path: string): number | null => { try { return statSync(path).size; } catch { return null; } };
/** Every file of the set as it was when it was whole, or null. The helper and the programs are made on this Mac, so only it can say what they have to be; the numbers are the same on every Mac. */
function recordIn(folder: string): readonly (readonly [file: string, kept: Kept])[] | null {
  try {
    const files = JSON.parse(readFileSync(join(folder, RECORD), 'utf8')) as Readonly<Record<string, Kept>>;
    return files.edgeNetworks && EDGE_NETWORK_NAMES.every((name) => files[numbersOf(name)]?.sha256 === EDGE_NETWORKS[name].weights.sha256) ? Object.entries(files) : null;
  } catch { return null; }
}
/** For a folder that was just made, before it goes to its place. */
export function writeRecord(folder: string): void {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name).slice(folder.length + 1));
  writeFileSync(join(folder, RECORD), JSON.stringify(Object.fromEntries(files.sort().map((file) => [file, { byteLength: statSync(join(folder, file)).size, sha256: sumOf(join(folder, file)) }]))));
}
/** Quick, for it is asked before each cut. */
export function areEdgeNetworksHere(folder = edgeFolder()): boolean {
  return process.platform === 'darwin' && recordIn(folder)?.every(([file, { byteLength }]) => sizeOf(join(folder, file)) === byteLength) === true;
}

/** In pieces, for the largest is half a gigabyte. */
export function sumOf(path: string): string {
  const sum = createHash('sha256'), piece = Buffer.allocUnsafe(1 << 24), from = openSync(path, 'r');
  try { for (let read = readSync(from, piece); read > 0; read = readSync(from, piece)) sum.update(piece.subarray(0, read)); } finally { closeSync(from); }
  return sum.digest('hex');
}
/** Files that were found sound, with the time of their last change: until the next change they are not read again. */
const sound = new Map<string, number>();
function isSound(path: string, { byteLength, sha256 }: Kept): boolean {
  if (sizeOf(path) !== byteLength) return false;
  const key = `${sha256} ${path}`, changed = statSync(path).mtimeMs;
  if (sound.get(key) === changed) return true;
  if (sumOf(path) !== sha256) return false;
  sound.set(key, changed);
  return true;
}
/** The numbers of one alone: whatever else is harmed is made again from them, and nothing has to be fetched. */
export const areWeightsSound = (folder: string, name: EdgeNetworkName): boolean => isSound(weightsIn(folder, name), EDGE_NETWORKS[name].weights);
/** Every byte of the set: half a second at the first use. */
export const areEdgeNetworksSound = (folder = edgeFolder()): boolean => areEdgeNetworksHere(folder) && recordIn(folder)!.every(([file, kept]) => isSound(join(folder, file), kept));
