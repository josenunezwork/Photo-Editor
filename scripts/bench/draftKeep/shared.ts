// Shared pure helpers for the M0-A synthetic benchmark harnesses (no CLI entry point).
import { existsSync, linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { localMethodCatalog, localMethodIdentity } from '@/lib/automation/generalImage/methodLocalCatalog';
import type {
  GeneralImageMethodLogos,
  GeneralImageMethodMarginText,
  GeneralImageMethodRecipeArtifact,
} from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';

export const REFUSED_PATH = /hold[-_ ]?out|held[-_ ]?out/i;

export function refuseHeldOut(value: string): string {
  if (REFUSED_PATH.test(value)) throw new Error(`Refusing held-out path or label: ${value}`);
  return value;
}

export function validateLabel(label: string): string {
  refuseHeldOut(label);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label) || label.includes('..')) {
    throw new Error(`Invalid label "${label}" (use letters, digits, dot, dash, underscore).`);
  }
  return label;
}

export const FRAMES = {
  own: { margin: 0.21, enlarge: 1 },
  shop: { margin: 0.05, enlarge: 1.25 },
} as const;

export type FrameName = keyof typeof FRAMES;

export const SCALES = [2, 3] as const;

export type RecipeLook = GeneralImageMethodDefinition & { readonly artifact: GeneralImageMethodRecipeArtifact };

/**
 * Mirrors `buildLook` from `methodLocalMarginTextTestFixtures.ts` without importing `vitest` (which throws
 * outside a Vitest worker under `vite-node`; `photoBuild.mjs` stubs `vitest` via esbuild for the same reason).
 */
export async function buildLook(options: {
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  readonly logos?: GeneralImageMethodLogos;
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: 'needs-check' | 'keep-size';
  readonly marginText?: GeneralImageMethodMarginText;
}): Promise<RecipeLook> {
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

/** Atomic write that never replaces an earlier benchmark file. */
export function writeBenchReceiptOnce(outDir: string, label: string, payload: unknown): string {
  const safeLabel = validateLabel(label);
  refuseHeldOut(outDir);
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, `${safeLabel}.json`);
  if (existsSync(outFile)) {
    throw new Error(`Receipt ${outFile} already exists; pick a new --label.`);
  }
  const tmpFile = `${outFile}.${process.pid}.tmp`;
  writeFileSync(tmpFile, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
  try {
    linkSync(tmpFile, outFile);
  } finally {
    unlinkSync(tmpFile);
  }
  return outFile;
}
