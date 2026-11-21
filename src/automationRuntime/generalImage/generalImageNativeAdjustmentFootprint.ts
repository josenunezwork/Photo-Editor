import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';

export function regionMaskAsset(region: GeneralImageRegionResource): GeneralImageAsset | null {
  if (!Number.isSafeInteger(region.width) || !Number.isSafeInteger(region.height) || region.width <= 0 || region.height <= 0 || region.width * region.height > GENERAL_IMAGE_LIMITS.maxPixels) return null;
  const alpha = decodeGeneralImageBytes(region.alpha8Base64, region.width * region.height);
  if (!alpha) return null;
  const rgba = new Uint8Array(alpha.length * 4);
  try {
    for (let index = 0; index < alpha.length; index += 1) rgba[index * 4 + 3] = alpha[index]!;
    const pixels = encodeGeneralImagePixels(region.width, region.height, rgba);
    return pixels ? Object.freeze({ id: `derived-region-${region.id}`, name: 'Derived object region', role: 'mask', ...pixels }) : null;
  } catch { return null; } finally { alpha.fill(0); rgba.fill(0); }
}

/** This is the worker's canonical min intersection, with zero RGB; an already effective footprint is not intersected twice. */
export function effectiveRegionMaskAsset(region: GeneralImageRegionResource, protection: GeneralImageAsset | null): GeneralImageAsset | null {
  const raw = regionMaskAsset(region);
  if (!raw || !protection) return raw;
  if (raw.width !== protection.width || raw.height !== protection.height) return null;
  const rgba = decodeGeneralImagePixels(raw); const permission = decodeGeneralImagePixels(protection);
  try {
    if (!rgba || !permission || rgba.length !== permission.length) return null;
    for (let index = 3; index < rgba.length; index += 4) rgba[index] = Math.min(rgba[index]!, permission[index]!);
    const pixels = encodeGeneralImagePixels(raw.width, raw.height, rgba);
    return pixels ? Object.freeze({ id: raw.id, name: raw.name, role: raw.role, ...pixels }) : null;
  } finally { rgba?.fill(0); permission?.fill(0); }
}

export function unionGeneralImageNativeFootprints(regions: readonly GeneralImageRegionResource[], protection: GeneralImageAsset | null): GeneralImageAsset | null {
  const first = regions[0]; if (!first || !Number.isSafeInteger(first.width) || !Number.isSafeInteger(first.height) || first.width <= 0 || first.height <= 0 || first.width * first.height > GENERAL_IMAGE_LIMITS.maxPixels) return null;
  const union = new Uint8Array(first.width * first.height * 4);
  try {
    for (const region of regions) {
      if (region.width !== first.width || region.height !== first.height) return null;
      const effective = effectiveRegionMaskAsset(region, protection); const bytes = effective ? decodeGeneralImagePixels(effective) : null;
      if (!bytes) return null;
      try { for (let index = 3; index < union.length; index += 4) union[index] = Math.max(union[index]!, bytes[index]!); }
      finally { bytes.fill(0); }
    }
    const pixels = encodeGeneralImagePixels(first.width, first.height, union);
    return pixels ? Object.freeze({ id: 'native-adjustment-footprint', name: 'Native adjustment footprint', role: 'mask', ...pixels }) : null;
  } finally { union.fill(0); }
}

export type GeneralImageRetainedNativeFootprint =
  | Readonly<{ kind: 'batch-protected-mask'; mask: GeneralImageAsset; permission: GeneralImageAsset | null; isCurrent: () => boolean }>
  | Readonly<{ kind: 'original-permission'; permission: GeneralImageAsset | null; isCurrent: () => boolean }>
  | Readonly<{ kind: 'region-resource'; region: GeneralImageRegionResource; permission: GeneralImageAsset | null; isCurrent: () => boolean }>;

/** Candidate records borrow existing immutable resources; expanded masks live only during the checked handoff. */
export function readGeneralImageRetainedNativeFootprint(held: GeneralImageRetainedNativeFootprint, permission: GeneralImageAsset | null): GeneralImageAsset | null | undefined {
  if (!held.isCurrent() || held.permission !== permission) return undefined;
  if (held.kind === 'original-permission') return held.permission;
  if (held.kind === 'batch-protected-mask') return held.mask;
  return effectiveRegionMaskAsset(held.region, permission) ?? undefined;
}

export async function verifyGeneralImageNativeOriginalRegions(regions: readonly GeneralImageRegionResource[], source: GeneralImageAsset, isCurrent: () => boolean): Promise<boolean> {
  const sourceBytes = decodeGeneralImagePixels(source); if (!sourceBytes) return false;
  try {
    const sourceDigest = await sha256Bytes(sourceBytes); if (!isCurrent()) return false;
    for (const region of regions) {
      if (region.width !== source.width || region.height !== source.height || region.sourceSha256 !== sourceDigest) return false;
      const alpha = decodeGeneralImageBytes(region.alpha8Base64, region.width * region.height); if (!alpha) return false;
      try { if (await sha256Bytes(alpha) !== region.maskSha256 || !isCurrent()) return false; }
      finally { alpha.fill(0); }
    }
    return isCurrent();
  } finally { sourceBytes.fill(0); }
}
