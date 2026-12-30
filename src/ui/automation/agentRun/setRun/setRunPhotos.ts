/** The photos of a set as they were when the person pressed Send, and what this Mac does with them: reading, cutting out, keeping the results. */
import { sha256Bytes } from '@/lib/automation/core/digest';
import { printOf } from '@/lib/automation/askChain/picture';
import { cutOutAside } from '@/lib/automation/cutTool/cutOutAside';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import type { SetHands } from '@/lib/automation/askSet/setPorts';
import type { Pixels } from '@/lib/automation/askSet/types';
import { decodeBlobToImageData } from '@/lib/export/exportFormats';
import { encodeInWorker } from '@/lib/export/encoderWorker';
import { uprightImageSource } from '@/lib/image/uprightImageSource';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { LibraryDocumentRef } from '@/lib/library/types';

import type { SetRunStore } from './setRunStore';

/** The file a linked photo was read from; Undo goes back to it only when it is still that one. */
export interface FileFacts { readonly hash: string; readonly size: number }
export interface SetPhotos extends Pick<SetHands, 'print' | 'load' | 'cover' | 'cut' | 'hash' | 'keep' | 'kept'> { readonly fileOf: (name: string) => FileFacts | null }

const pixelsOf = ({ data, height, width }: { readonly width: number; readonly height: number; readonly data: ArrayBufferView }): Pixels => ({ width, height, data: new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength) });
const pngOf = ({ data, height, width }: Pixels): Promise<Blob> => encodeInWorker({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, { format: 'png' });
export const picturePixels = async (blob: Blob): Promise<Pixels> => pixelsOf(await decodeBlobToImageData(blob));

/** `refs`: by the name a photo has in the run. A saved photo is found by its version, which nothing changes; a linked file must still be the one the project knows. */
export function setPhotos(refs: ReadonlyMap<string, LibraryDocumentRef>, store: SetRunStore): SetPhotos {
  const files = new Map<string, FileFacts>(), refOf = (name: string): LibraryDocumentRef => { const ref = refs.get(name); if (!ref) throw new Error('This photo is not in the set.'); return ref; };
  const fileFor = async (ref: LibraryDocumentRef): Promise<File> => { const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: false }); if (!read.ok) throw 'error' in read ? read.error : new Error('The file cannot be read.'); return read.file; };
  return {
    fileOf: (name) => files.get(name) ?? null,
    async print(name) {
      const ref = refOf(name);
      if (ref.source.kind === 'snapshot') return `saved ${ref.source.tileDocumentId}`;
      const known = files.get(name);
      if (known) return known.hash;
      const file = await fileFor(ref), facts = { hash: await sha256Bytes(new Uint8Array(await file.arrayBuffer())), size: file.size };
      files.set(name, facts);
      return facts.hash;
    },
    async load(name) {
      const ref = refOf(name);
      if (ref.source.kind !== 'snapshot') { const upright = await uprightImageSource(await fileFor(ref)); return upright instanceof Blob ? picturePixels(upright) : pixelsOf(upright); }
      const saved = await (await loadProjectDocuments()).loadProjectDocumentComposite(ref.source.tileDocumentId);
      if (!saved) throw new Error('The saved photo cannot be read.');
      return pixelsOf(saved);
    },
    async cover({ data, height, width }, _key, signal) {
      // The model that saved looks use, too: the Mac's own ones are for the editor alone.
      const { pageObjectSegmentation } = await import('@/ui/canvas/segmentation-lazy/objectSegmentationClient'), found = await pageObjectSegmentation().model(signal).segmentObject({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
      return coverAt(found, { width, height });
    },
    cut: cutOutAside(),
    hash: (words) => printOf(new TextEncoder().encode(words)),
    async keep(name, hash, picture, alone) {
      const kept = `${name} ${hash}`;
      await store.putPicture(kept, { picture: await pngOf(picture), alone: alone && await pngOf(alone) });
      return kept;
    },
    async kept(kept, isAlone) {
      const one = await store.picture(kept);
      if (!one) throw new Error('A finished picture is not there any more.');
      return picturePixels(isAlone && one.alone ? one.alone : one.picture);
    },
  };
}
