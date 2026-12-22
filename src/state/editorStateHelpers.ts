import type { ColorSamplerDocumentContext } from '@/lib/color/colorSamplers';
import { activeLayerOf } from '@/model/Layer';
import { setDocumentActiveLayer, type Document } from '@/model/Document';
import type { PickedColorReadout } from '@/model/EditorValueTypes';

export const DEFAULT_FOREGROUND_COLOR = '#f2f2f4';
export const DEFAULT_BACKGROUND_COLOR = '#17171a';

export function documentWithActiveLayerInvariant(document: Document | null): Document | null {
  if (!document || activeLayerOf(document)) {
    return document;
  }

  if (document.layers.length === 0) {
    return document.activeLayerId === null ? document : { ...document, activeLayerId: null };
  }

  const fallbackLayerId = document.layers[document.layers.length - 1]?.id;
  return fallbackLayerId ? setDocumentActiveLayer(document, fallbackLayerId) : document;
}

export function colorSamplerContext(
  document: Document | null,
  readout: PickedColorReadout,
): ColorSamplerDocumentContext {
  const layer = readout.source === 'layer' ? activeLayerOf(document) : null;

  return {
    documentId: document?.id ?? null,
    documentName: document?.name ?? null,
    documentRevision: document?.revision ?? null,
    layerId: layer?.id ?? null,
    layerName: layer?.name ?? null,
  };
}

export function stringListsEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

/** The first free number: counting every layer instead named the first group of a two-layer photo "Group 3". */
export function layerName(document: Document, base: string): string {
  const names = new Set(document.layers.map((layer) => layer.name));
  let index = 1;
  let name = `${base} ${index}`;

  while (names.has(name)) {
    index += 1;
    name = `${base} ${index}`;
  }

  return name;
}

export function customPresetLabel(
  requestedLabel: string | undefined,
  existingPresets: readonly { label: string }[],
): string {
  const fallback = 'Custom ' + String(existingPresets.length + 1);
  const base = (requestedLabel?.trim() || fallback).replace(/\s+/g, ' ');
  const existingLabels = new Set(existingPresets.map((preset) => preset.label));

  if (!existingLabels.has(base)) {
    return base;
  }

  let index = 2;
  let label = base + ' ' + index.toString();

  while (existingLabels.has(label)) {
    index += 1;
    label = base + ' ' + index.toString();
  }

  return label;
}
