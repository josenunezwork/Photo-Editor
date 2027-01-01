/** A layered file that a program made, written anew by the app from its layers. */
import { readFile } from 'node:fs/promises';
import type { Layer, LayerMaskData, PixelData, Psd } from 'ag-psd';

import { joinPsd, splitPsd, withWholePicture } from '@/lib/automation/programBox/kit/container';

import { NotForPerson, writeBytes, WRITERS } from './anewPicture';

/** Of a layer all that is seen of it and that a person can change. Not here: smart objects, which hold a file of their own, artboards, and what the reader only carries along. */
const KEPT = ['name', 'nameSource', 'id', 'left', 'top', 'right', 'bottom', 'opacity', 'fillOpacity', 'blendMode', 'hidden', 'clipping', 'opened', 'transparencyProtected', 'protected', 'layerColor', 'knockout', 'blendClippendElements', 'blendInteriorElements',
  'layerMaskAsGlobalMask', 'referencePoint', 'linkGroup', 'linkGroupEnabled', 'sectionDivider', 'effects', 'text', 'adjustment', 'vectorFill', 'vectorStroke', 'vectorMask', 'vectorOrigination'] as const satisfies readonly (keyof Layer)[];

/** Photoshop's 16 bits as 8, which is what the writer has. */
function asBytes(picture: PixelData): PixelData {
  const { data, height, width } = picture;
  if (data instanceof Float32Array) throw new NotForPerson('it has 32 bits for each color, and the app writes 8');
  return data instanceof Uint16Array ? { width, height, data: Uint8ClampedArray.from(data, (value) => Math.round(value / 257)) } : picture;
}
const maskOf = (mask: LayerMaskData): LayerMaskData => ({ ...mask, ...(mask.imageData ? { imageData: asBytes(mask.imageData) } : {}) });
const keptOf = (layer: Layer): Layer => ({
  ...Object.fromEntries(KEPT.flatMap((name) => (layer[name] === undefined ? [] : [[name, layer[name]]]))), ...(layer.imageData ? { imageData: asBytes(layer.imageData) } : {}),
  ...(layer.mask ? { mask: maskOf(layer.mask) } : {}), ...(layer.realMask ? { realMask: maskOf(layer.realMask) } : {}), ...(layer.children ? { children: layer.children.map(keptOf) } : {}),
});
const some = (layers: readonly Layer[], is: (layer: Layer) => boolean): boolean => layers.some((one) => is(one) || some(one.children ?? [], is));

let before: Promise<unknown> = Promise.resolve();
/** Writes the file at `path` anew and says what of it became plainer. One after the other, whoever asks: all layers of a file lie in the memory at once, unpacked, and that is many times its size. */
export function writeLayeredAnew(path: string, isLarge: boolean, signal?: AbortSignal): Promise<readonly string[]> {
  const mine = before.then(() => { signal?.throwIfAborted(); return writeOne(path, isLarge); });
  before = mine.catch(() => undefined);
  return mine;
}
async function writeOne(path: string, isLarge: boolean): Promise<readonly string[]> {
  const { initializeCanvas, readPsd, writePsdUint8Array } = await WRITERS.layered();
  initializeCanvas(() => { throw new Error('There is no canvas here.'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' }) as ImageData);
  let file: Psd;
  try { file = readPsd(await readFile(path), { useImageData: true, skipThumbnail: true, skipLinkedFilesData: true }); } catch (error) { throw new NotForPerson(`the app cannot read it as a layered file: ${error instanceof Error ? error.message : String(error)}`); }
  const { bitsPerChannel = 8, children = [], height, imageData, imageResources, width } = file, { gridAndGuidesInformation, resolutionInfo, versionInfo } = imageResources ?? {};
  try {
    const seen = imageData && asBytes(imageData), written = writePsdUint8Array({
      width, height, children: children.map(keptOf), ...(seen ? { imageData: seen } : {}),
      imageResources: { ...(resolutionInfo ? { resolutionInfo } : {}), ...(gridAndGuidesInformation ? { gridAndGuidesInformation } : {}), ...(versionInfo ? { versionInfo: { hasRealMergedData: versionInfo.hasRealMergedData, writerName: 'Creative Gates', readerName: 'Adobe Photoshop', fileVersion: 1 } } : {}) },
    }, { noBackground: true, psb: isLarge });
    const parts = splitPsd(written), whole = withWholePicture(parts, seen?.data ?? new Uint8Array(0));
    await writeBytes(path, whole === parts ? written : joinPsd(whole));
  } catch (error) {
    if (error instanceof NotForPerson || (error as NodeJS.ErrnoException).code) throw error;
    throw new NotForPerson(`the app cannot write it anew: ${error instanceof Error ? error.message : String(error)}`);
  }
  return [...(bitsPerChannel > 8 ? ['8 bits for each color in the place of more'] : []), ...(some(children, ({ placedLayer }) => placedLayer !== undefined) ? ['smart objects are plain pixels'] : []), ...(some(children, ({ artboard }) => artboard !== undefined) ? ['artboards are plain groups'] : [])];
}
