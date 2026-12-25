import { copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import { createSvgExport } from './svgExport';

/**
 * Puts the shapes and words among these layers on the clipboard as SVG text, for a drawing program or a web page. A layer
 * is copied as it is drawn, without its mask, styles and adjustments: a photo inside would make the text megabytes long.
 */
export async function copyLayersAsSvg(document: Document, chosen: ReadonlySet<string>): Promise<string> {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const isChosen = (layer: Layer | undefined, depth = 0): boolean => layer !== undefined && depth < 64
    && (chosen.has(layer.id) || (layer.parentId !== null && isChosen(byId.get(layer.parentId), depth + 1)));
  const asked = document.layers.filter((layer) => isChosen(layer));
  const kept = asked.filter((layer) => layer.vector || layer.text || layer.type === 'group');
  const plainer = kept.some((layer) => (layer.hasMask && layer.maskEnabled) || (layer.blendMode !== 'normal' && layer.blendMode !== 'pass-through')
    || [...layer.styles, ...layer.effects].some(({ enabled }) => enabled));
  const layers = kept.map((layer): Layer => ({
    ...layer, visible: layer.visible || chosen.has(layer.id), hasMask: false, styles: [], effects: [], clipToBelow: false, blendMode: 'normal', blendIf: undefined,
  }));
  const { blob } = await createSvgExport({ document: { ...document, layers }, only: chosen });
  await copyTextToClipboard(await blob.text());
  const drawn = kept.filter(({ type }) => type !== 'group');
  const subject = drawn.length === 1 ? `“${drawn[0]!.name}”` : countNoun(drawn.length, 'layer');
  return `Copied ${subject} as SVG.${asked.length > kept.length ? ' Pixel layers are not in it.' : ''}${plainer ? ' Masks, styles and adjustments are not in it.' : ''}`;
}
