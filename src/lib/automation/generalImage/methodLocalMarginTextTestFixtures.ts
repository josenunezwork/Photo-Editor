import { expect } from 'vitest';
import {
  buildApprovedMarginTextSetting,
  encodeApprovedMarginMarkPng,
  groupProposedMarginMarks,
  type BrandMarkRaster,
} from './methodBrandMarks';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import type { GeneralImageMethodDefinition } from './methodTypes';
import type { GeneralImageMethodApprovedMarginMark, GeneralImageMethodLogos, GeneralImageMethodMarginText } from './methodRecipeTypes';

export async function buildLook(options: {
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  readonly logos?: GeneralImageMethodLogos;
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: 'needs-check' | 'keep-size';
  readonly marginText?: GeneralImageMethodMarginText;
}): Promise<GeneralImageMethodDefinition> {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6',
    name: 'Parity Look',
    purpose: 'Parity verification look',
    appliesWhen: 'One whole product',
    excludes: 'Multiple products',
    guidance: '',
    parameters: [],
    referenceSlots: [],
    artifact: {
      kind: 'recipe',
      execution: 'device-local',
      capabilityRevision: catalog.revision,
      referenceProfileDigest: null,
      targetProfile: {
        width: options.width,
        height: options.height,
        background: '#ffffff',
        tone: { mode: 'preserve' },
        shadow: 'keep',
      },
      limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: options.margin },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ],
      recipe: { id: 'parity', name: 'Parity', description: 'Parity', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ],
      onCheckFailure: 'needs-check',
      ...(options.logos ? { logos: options.logos } : {}),
      ...(options.maxEnlargement !== undefined ? { maxEnlargement: options.maxEnlargement } : {}),
      ...(options.whenTooSmall !== undefined ? { whenTooSmall: options.whenTooSmall } : {}),
      ...(options.marginText !== undefined ? { marginText: options.marginText } : {}),
    },
  };
}

export const paintRect = (rgba: Uint8Array, w: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const p = (y * w + x) * 4;
      rgba[p] = rgb[0]; rgba[p + 1] = rgb[1]; rgba[p + 2] = rgb[2]; rgba[p + 3] = 255;
    }
  }
};

export async function approveProposedMarksFromImages(images: readonly { readonly photoId: string; readonly image: BrandMarkRaster }[]) {
  const grouped = groupProposedMarginMarks(images);
  expect(grouped.overflow).toBe(false);
  expect(grouped.groups.length).toBeGreaterThan(0);
  const encoded: GeneralImageMethodApprovedMarginMark[] = [];
  for (const group of grouped.groups) {
    encoded.push(await encodeApprovedMarginMarkPng(group.crop));
  }
  const marginText = await buildApprovedMarginTextSetting(encoded);
  return { grouped, encoded, marginText };
}
