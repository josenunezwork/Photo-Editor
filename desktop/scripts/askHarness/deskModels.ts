/** Brings the larger models of the app to this Mac for the Python desk, each after a yes of its own: fetched once, by the app's own code and from the addresses it uses, or from files that are here already. */
import { readFileSync } from 'node:fs';

import { packLamaWeights } from '@/lib/fill/bigLamaWeights';
import { LARGE_FILL_FILE } from '@/lib/segmentation/largeFillModel';
import { STRONG_MODEL_FILE, STRONG_RUNTIME_FILE, type PinnedFile } from '@/lib/segmentation/strongCutterModel';
import { loadModelFiles } from '@/ui/canvas/segmentation-lazy/promptSegmentationRuntime';

import { largeFillAt } from './deskLargeFill';
import type { FileAt } from './graphicsAsked';
import { isSound, isWhole, keepFile } from './keptFile';
import { strongCutterAt } from './strongCutterFiles';

interface Part { readonly file: PinnedFile; readonly at: FileAt; /** As it is kept. */ readonly kept: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array }
interface Model { readonly name: string; readonly does: string; readonly parts: readonly Part[] }
const asIs = (bytes: Uint8Array): Uint8Array => bytes;
function models(): readonly Model[] {
  const [runtime, model] = strongCutterAt();
  return [
    { name: 'The larger fill of the app', does: 'cg.clear fills with it', parts: [{ file: LARGE_FILL_FILE, at: largeFillAt(), kept: packLamaWeights }] },
    { name: 'The stronger cut-out model of the app', does: 'cg.cutout cuts with it', parts: [{ file: STRONG_MODEL_FILE, at: model, kept: asIs }, { file: STRONG_RUNTIME_FILE, at: runtime, kept: asIs }] },
  ];
}

const sizeOf = (all: readonly { readonly byteLength: number }[]): string => `${Math.round(all.reduce((sum, { byteLength }) => sum + byteLength, 0) / 1_000_000).toString()} MB`;

export interface Bringing {
  /** Files of them that are here already, in any order. With these nothing is fetched. */
  readonly from: readonly string[];
  /** The person's yes. It is asked for each model that has to be fetched, and nothing is fetched without it. */
  readonly isAgreed: (question: string) => Promise<boolean>;
  readonly say: (line: string) => void;
}
/** True when every one of them is here at the end. */
export async function bringModels({ from, isAgreed, say }: Bringing): Promise<boolean> {
  const all = models(), given = from.map((path) => {
    const bytes = new Uint8Array(readFileSync(path)), part = all.flatMap(({ parts }) => parts).find(({ file }) => isWhole(bytes, file));
    if (!part) throw new Error(`This is no file of a model that the desk uses, or it is damaged: ${path}`);
    return { bytes, part };
  });
  for (const { bytes, part: { at, kept } } of given) keepFile(at, kept(bytes));
  let areHere = true;
  for (const { does, name, parts } of all) {
    const missing = parts.filter(({ at }) => !isSound(at)), places = parts.map(({ at }) => at.path).join(', ');
    if (!missing.length) { say(`${name} is on this Mac, and ${does}: ${places}`); continue; }
    if (given.length) { say(`${name} is not on this Mac.`); areHere = false; continue; }
    const files = missing.map(({ file }) => file), hosts = [...new Set(files.map(({ url }) => new URL(url).hostname))].join(' and ');
    if (!await isAgreed(`${name} is fetched once from ${hosts} (${sizeOf(files)}) and stays on this Mac (${sizeOf(missing.map(({ at }) => at))}). Nothing about a photo is sent. Fetch it?`)) { say('It was not fetched.'); areHere = false; continue; }
    let tenths = 0;
    const onProgress = ({ loaded, total }: { readonly loaded: number; readonly total: number }): void => { const now = Math.floor(loaded / total * 10); if (now > tenths) { tenths = now; say(`${(now * 10).toString()} %`); } };
    const fetched = await loadModelFiles(Object.fromEntries(files.map((file, k) => [k.toString(), file])), { caches: null, mayDownload: true, onProgress });
    missing.forEach(({ at, kept }, k) => { keepFile(at, kept(new Uint8Array(fetched[k.toString()]!))); });
    say(`From now on ${does}: ${places}`);
  }
  return areHere;
}
