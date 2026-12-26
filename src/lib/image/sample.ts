import { createDocument, type Document } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createLayerStyle,
  createRasterLayer,
  type Layer,
  type TextContent,
} from '@/model/Layer';
import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { decodeBlobToImageData, imageDataToMask } from '@/lib/export/exportFormats';
import { renderTextToContext } from '@/lib/text/text';
import lakeUrl from './sample-lake.jpg';
import landUrl from './sample-lake-land.png';
import { readSampleFile } from './sampleFile';

export const SAMPLE_WIDTH = 1920;
export const SAMPLE_HEIGHT = 1280;
const SIZE = { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT } as const;
const SERIF = 'Georgia, "Times New Roman", serif';

/** One layer of the sample with what it shows, in the document's own layer order. */
export interface SampleLayer {
  readonly model: Layer;
  readonly pixels:
    | { readonly kind: 'bitmap'; readonly bitmap: ImageBitmap }
    | { readonly kind: 'rgba'; readonly width: number; readonly height: number; readonly data: Uint8Array }
    | null;
  readonly mask: { readonly width: number; readonly height: number; readonly data: Float32Array } | null;
}

export interface SampleDocument {
  readonly document: Document;
  readonly layers: SampleLayer[];
}

let files: Promise<readonly [Blob, Blob]> | null = null;

/** The lake and what stands in front of its sky. Kept once fetched, so a graphics reset needs no connection. */
function sampleFiles(): Promise<readonly [Blob, Blob]> {
  if (files) return files;
  const pending = Promise.all([readSampleFile(lakeUrl), readSampleFile(landUrl)]);
  files = pending;
  pending.catch(() => { files = null; });
  return pending;
}

/**
 * The layered sample: a photo with a deeper sky, words that stand behind its mountain, and warmer light over all of it. The
 * mountain is the same photo once more, with a mask over the sky. Rejects when its files cannot be read; nothing has changed by then.
 */
export async function readSampleDocument(): Promise<SampleDocument> {
  const [lake, land] = await sampleFiles();
  const mask = await decodeBlobToImageData(land);
  const bitmap = await createImageBitmap(lake, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const picture = { kind: 'bitmap', bitmap } as const;

  const photo = createRasterLayer({ name: 'Photo', ...SIZE, aiMade: 'all' });
  const sky = adjustment('Deeper sky', 'exposure', { exposure: -0.55 });
  const words = createGroupLayer({ name: 'Words', ...SIZE });
  // Where they stand, the peak covers the whole tail of the g; a little further right, its end would show beside the rock like a scrap.
  const caption = textLayer('Caption', words, { content: 'A slow morning at the lake', fontSize: 46, letterSpacing: 0, x: 236, y: 62 });
  const headline = textLayer('Headline', words, { content: 'First light', fontSize: 330, letterSpacing: -6, x: 218, y: 136 });
  const shadow = createLayerStyle('drop-shadow');
  headline.styles = [{ ...shadow, params: { ...shadow.params, color: '#1d2430', opacity: 0.22, distance: 6, angle: 90, size: 32 } }];
  const mountain = createRasterLayer({ name: 'Mountain in front', ...SIZE, hasMask: true, aiMade: 'all' });
  const warmth = adjustment('Warmer light', 'color-temperature', { temperature: 0.06 });

  const layers: SampleLayer[] = [
    { model: photo, pixels: picture, mask: null },
    { model: sky, pixels: null, mask: null },
    { model: words, pixels: null, mask: null },
    { model: caption, pixels: drawnText(caption.text), mask: null },
    { model: headline, pixels: drawnText(headline.text), mask: null },
    { model: mountain, pixels: picture, mask: { width: mask.width, height: mask.height, data: imageDataToMask(mask) } },
    { model: warmth, pixels: null, mask: null },
  ];
  return {
    document: createDocument({ name: 'Sample document', ...SIZE, layers: layers.map(({ model }) => model), activeLayerId: headline.id }),
    layers,
  };
}

function textLayer(name: string, group: Layer, text: Pick<TextContent, 'content' | 'fontSize' | 'letterSpacing' | 'x' | 'y'>): Layer {
  const layer = createRasterLayer({ name, ...SIZE, parentId: group.id });
  layer.text = { fontFamily: SERIF, color: '#ffffff', align: 'left', bold: false, italic: false, lineHeight: 1.1, ...text };
  return layer;
}

function adjustment(name: string, type: AdjustmentOpType, params: Record<string, AdjustmentParamValue>): Layer {
  const node = createAdjustmentNode(type);
  return createAdjustmentLayer({ name, ...SIZE, effects: [{ ...node, params: { ...node.params, ...params } }] });
}

function drawnText(text: TextContent | undefined): SampleLayer['pixels'] {
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_WIDTH;
  canvas.height = SAMPLE_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context || !text) throw new Error('The sample’s words could not be drawn.');
  renderTextToContext(context, text);
  const { data } = context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  return { kind: 'rgba', ...SIZE, data: new Uint8Array(data.buffer) };
}
