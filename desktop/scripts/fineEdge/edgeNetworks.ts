/** The two networks of the fine edge (desktop/python/finer_edge.py): whose they are, where they lie on this Mac, and whether what lies there is them to the last byte. */
import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { localModelCacheDirectory } from '../../../scripts/marketplaceBatch/liteRtNode';

interface Kept { readonly byteLength: number; readonly sha256: string }
export interface EdgeNetwork {
  /** The makers' own file, at one version of their page. */
  readonly file: Kept & { readonly url: string };
  /** What is made of it here. */
  readonly weights: Kept;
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
export const EDGE_SOURCES = resolve(import.meta.dirname, '../../native/edgeNetworks');
/** A version of its own for each set of networks: another set lies beside it and is never taken for it. */
export const EDGE_PRINT = createHash('sha256').update(EDGE_NETWORK_NAMES.map((name) => EDGE_NETWORKS[name].weights.sha256 + EDGE_NETWORKS[name].program.sha256).join()).digest('hex').slice(0, 12);
export const edgeFolder = (): string => join(localModelCacheDirectory(), `edge-networks-${EDGE_PRINT}`);
export const helperIn = (folder: string): string => join(folder, 'edgeNetworks');
/** As Core ML wants a package laid out. */
export const partsOf = (folder: string, name: EdgeNetworkName): { readonly package: string; readonly program: string; readonly weights: string } => {
  const home = join(folder, `${name}.mlpackage`), data = join(home, 'Data/com.apple.CoreML');
  return { package: home, program: join(data, 'model.mlmodel'), weights: join(data, 'weights/weight.bin') };
};

const sizeOf = (path: string): number | null => { try { return statSync(path).size; } catch { return null; } };
const filesOf = (folder: string): readonly (readonly [path: string, kept: Kept])[] => EDGE_NETWORK_NAMES.flatMap((name) => { const at = partsOf(folder, name); return [[at.program, EDGE_NETWORKS[name].program], [at.weights, EDGE_NETWORKS[name].weights]] as const; });
/** Quick: each file is there in its length, and the helper. Asked before each cut. */
export function areEdgeNetworksHere(folder = edgeFolder()): boolean {
  return process.platform === 'darwin' && sizeOf(helperIn(folder)) !== null && filesOf(folder).every(([path, { byteLength }]) => sizeOf(path) === byteLength);
}

/** In pieces, for the largest is half a gigabyte. */
export function sumOf(path: string): string {
  const sum = createHash('sha256'), piece = Buffer.allocUnsafe(1 << 24), from = openSync(path, 'r');
  try { for (let read = readSync(from, piece); read > 0; read = readSync(from, piece)) sum.update(piece.subarray(0, read)); } finally { closeSync(from); }
  return sum.digest('hex');
}
/** Files that were found whole, with the time of their last change. A file that nobody has touched since is not read again by this process. */
const sound = new Map<string, number>();
/** Every byte of them, before the first use in a process and after each change. */
export function areEdgeNetworksSound(folder = edgeFolder()): boolean {
  return areEdgeNetworksHere(folder) && filesOf(folder).every(([path, { sha256 }]) => {
    const changed = statSync(path).mtimeMs;
    if (sound.get(path) === changed) return true;
    if (sumOf(path) !== sha256) return false;
    sound.set(path, changed);
    return true;
  });
}
