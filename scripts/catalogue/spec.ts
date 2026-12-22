import { isRecord } from '@/lib/guards';
import type { RuleId } from '@/lib/marketplace';
import type { ContactShadowPolicy } from '@/lib/selection/subjectBackgroundFill';
import { hasAspectVariants, type ApprovedCropAnchor } from '@/lib/automation/generalImage/framing';
import type { Anchor } from '../studioAssets/contract';

export class CatalogueUsageError extends Error {}

export interface RelativeMarkPolicy {
  readonly mode: 'relative';
  readonly widthFraction: number;
  readonly insetFraction: number;
  readonly minHeightPx: number;
}

export interface PresentationSpec {
  version: 1;
  background: string;
  shadow?: ContactShadowPolicy;
  sizes: { name: string; width: number; height: number }[];
  format: 'png' | 'jpeg';
  quality: number;
  framing: { rule: 'centre'; margin: number; baseline?: { fraction: number; role: string; view: string }; approvedCropAnchors?: Readonly<Record<string, ApprovedCropAnchor>> };
  mark: null | ({ file: string; anchor: Anchor; opacity: number } & (
    | { mode?: never; inset: number }
    | RelativeMarkPolicy
  ));
  filename: string;
  blockingQc: string[];
  /** The most a product may be enlarged to fill its frame; a photo needing more is held. Editor separation only. */
  maxEnlargement?: number;
  stages: { separation: string; tone: string };
}

export function reviewsAspectVariantsSeparately(spec: PresentationSpec): boolean {
  const anchors = spec.framing.approvedCropAnchors;
  return anchors !== undefined && Object.keys(anchors).length > 0 && hasAspectVariants(spec.sizes);
}

export const QC_RULES = ['background', 'fill', 'size', 'aspect', 'centre', 'halo', 'fringe', 'holes', 'components', 'shadow', 'drift', 'subjectArea', 'subjectVisible', 'sourceFrame', 'enlargement', 'segmentation', 'specks', 'subjectContrast', 'backdropLeak', 'debris'] as const satisfies readonly RuleId[];
const _exhaustiveQcRules: Exclude<RuleId, (typeof QC_RULES)[number]> extends never ? true : never = true;
void _exhaustiveQcRules;
export const FILENAME_FIELDS = ['sku', 'listingId', 'imageId', 'n', 'slug', 'size', 'ext'] as const;

function object(value: unknown, path: string, keys: string[], optional: string[] = []): Record<string, unknown> {
  if (!isRecord(value)) throw new CatalogueUsageError(`${path}: expected an object`);
  for (const key of keys) if (!Object.hasOwn(value, key)) throw new CatalogueUsageError(`${path}.${key}: required`);
  for (const key of Object.keys(value)) if (![...keys, ...optional].includes(key)) throw new CatalogueUsageError(`${path}.${key}: unknown field`);
  return value;
}

function number(value: unknown, path: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || integer && !Number.isInteger(value)) {
    throw new CatalogueUsageError(`${path}: expected ${integer ? 'an integer' : 'a number'} in ${min}…${max}`);
  }
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 240 || /[\u0000-\u001f\u007f]/u.test(value)) throw new CatalogueUsageError(`${path}: expected nonempty text, at most 240 characters`);
  return value;
}

function parseApprovedCropAnchors(value: unknown, sizes: PresentationSpec['sizes']): Record<string, ApprovedCropAnchor> {
  const path = 'spec.framing.approvedCropAnchors';
  if (!isRecord(value)) throw new CatalogueUsageError(`${path}: expected an object keyed by original SHA-256`);
  const anchors: Record<string, ApprovedCropAnchor> = {};
  for (const [digest, raw] of Object.entries(value)) {
    if (!/^[a-f0-9]{64}$/u.test(digest)) throw new CatalogueUsageError(`${path}: expected a lowercase SHA-256 key`);
    const key = `${path}.${digest}`;
    const anchor = object(raw, key, ['reference', 'sourceX', 'sourceY', 'outputX', 'outputY', 'scale', 'allowPadding']);
    const reference = text(anchor.reference, `${key}.reference`);
    if (!sizes.some(size => size.name === reference)) throw new CatalogueUsageError(`${key}.reference: expected a name from spec.sizes`);
    if (typeof anchor.allowPadding !== 'boolean') throw new CatalogueUsageError(`${key}.allowPadding: expected a boolean`);
    anchors[digest] = {
      reference,
      sourceX: number(anchor.sourceX, `${key}.sourceX`, 0, 1),
      sourceY: number(anchor.sourceY, `${key}.sourceY`, 0, 1),
      outputX: number(anchor.outputX, `${key}.outputX`, 0, 1),
      outputY: number(anchor.outputY, `${key}.outputY`, 0, 1),
      scale: number(anchor.scale, `${key}.scale`, Number.MIN_VALUE, Number.MAX_VALUE),
      allowPadding: anchor.allowPadding,
    };
  }
  return anchors;
}

export function parseSpec(value: unknown): PresentationSpec {
  const s = object(value, 'spec', ['version', 'background', 'sizes', 'format', 'quality', 'framing', 'mark', 'filename', 'blockingQc'], ['stages', 'shadow', 'maxEnlargement']);
  if (s.version !== 1) throw new CatalogueUsageError('spec.version: expected 1');
  const stagesRaw = s.stages === undefined ? { separation: 'marketplace-cpu', tone: 'none' } : object(s.stages, 'spec.stages', ['separation', 'tone']);
  const separation = text(stagesRaw.separation, 'spec.stages.separation');
  const tone = text(stagesRaw.tone, 'spec.stages.tone');

  const rawBackground = text(s.background, 'spec.background').trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/u.test(rawBackground)) {
    throw new CatalogueUsageError('spec.background: expected a 6-digit hex colour (#rrggbb)');
  }
  if (separation !== 'editor' && rawBackground !== '#ffffff') {
    throw new CatalogueUsageError('spec.background: marketplace-cpu supports #ffffff only; choose white or stages.separation "editor"');
  }

  let shadow: ContactShadowPolicy | undefined;
  if (s.shadow !== undefined) {
    if (s.shadow !== 'keep' && s.shadow !== 'rebuild' && s.shadow !== 'none') {
      throw new CatalogueUsageError('spec.shadow: expected keep, rebuild or none');
    }
    shadow = s.shadow;
  }

  if (!Array.isArray(s.sizes) || !s.sizes.length || s.sizes.length > 32) throw new CatalogueUsageError('spec.sizes: expected 1…32 sizes');
  const sizes = s.sizes.map((raw, index) => {
    const path = `spec.sizes[${index}]`, size = object(raw, path, ['name', 'width', 'height']);
    const name = text(size.name, path + '.name');
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,35}$/u.test(name)) throw new CatalogueUsageError(path + '.name: expected a short ASCII identifier');
    const width = number(size.width, path + '.width', 1, 4096, true), height = number(size.height, path + '.height', 1, 4096, true);
    if (Math.max(width, height) > 4000) throw new CatalogueUsageError(path + ': longest side must be <=4000 so the intermediate square fits graphics pack’s 16 MP source bound');
    if (width * height > 8_000_000) throw new CatalogueUsageError(path + ': graphics pack supports at most 8 MP per target');
    return { name, width, height };
  });
  if (new Set(sizes.map(size => size.name.toLowerCase())).size !== sizes.length) throw new CatalogueUsageError('spec.sizes: duplicate name');
  if (s.maxEnlargement !== undefined && separation !== 'editor') throw new CatalogueUsageError('spec.maxEnlargement requires stages.separation "editor"');
  if (s.format !== 'png' && s.format !== 'jpeg') throw new CatalogueUsageError('spec.format: expected png or jpeg');
  const quality = number(s.quality, 'spec.quality', 1, 100, true);
  const framing = object(s.framing, 'spec.framing', ['rule', 'margin'], ['baseline', 'approvedCropAnchors']);
  if (framing.rule !== 'centre') throw new CatalogueUsageError('spec.framing.rule: expected centre');
  const margin = number(framing.margin, 'spec.framing.margin', 0, 0.475);
  let baseline: PresentationSpec['framing']['baseline'];
  if (framing.baseline !== undefined) {
    if (separation !== 'editor') throw new CatalogueUsageError('spec.framing.baseline requires editor separation to frame each output size directly');
    const raw = object(framing.baseline, 'spec.framing.baseline', ['fraction', 'role', 'view']);
    const fraction = number(raw.fraction, 'spec.framing.baseline.fraction', 0, 1);
    if (fraction === 0) throw new CatalogueUsageError('spec.framing.baseline.fraction must be greater than zero');
    baseline = { fraction, role: text(raw.role, 'spec.framing.baseline.role'), view: text(raw.view, 'spec.framing.baseline.view') };
  }
  const approvedCropAnchors = framing.approvedCropAnchors === undefined ? undefined : parseApprovedCropAnchors(framing.approvedCropAnchors, sizes);
  if (approvedCropAnchors && hasAspectVariants(sizes) && separation !== 'editor') {
    throw new CatalogueUsageError('spec.framing.approvedCropAnchors: aspect variants require stages.separation "editor"');
  }
  let mark: PresentationSpec['mark'] = null;
  if (s.mark !== null) {
    const relative = isRecord(s.mark) && s.mark.mode === 'relative';
    const m = object(s.mark, 'spec.mark', ['file', 'anchor', 'opacity',
      ...(relative ? ['mode', 'widthFraction', 'insetFraction', 'minHeightPx'] : ['inset'])]);
    if (!['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(String(m.anchor))) throw new CatalogueUsageError('spec.mark.anchor: expected a corner anchor');
    const common = { file: text(m.file, 'spec.mark.file'), anchor: m.anchor as Anchor, opacity: number(m.opacity, 'spec.mark.opacity', 1, 100) };
    mark = relative ? {
      ...common, mode: 'relative',
      widthFraction: number(m.widthFraction, 'spec.mark.widthFraction', Number.MIN_VALUE, 1),
      insetFraction: number(m.insetFraction, 'spec.mark.insetFraction', 0, 0.5),
      minHeightPx: number(m.minHeightPx, 'spec.mark.minHeightPx', 1, 4000, true),
    } : { file: common.file, anchor: common.anchor, inset: number(m.inset, 'spec.mark.inset', 0, 8192, true), opacity: common.opacity };
  }
  const filename = text(s.filename, 'spec.filename');
  if (/[\\/]/u.test(filename) || /\{([^{}]+)\}/gu.test(filename.replace(/\{(sku|listingId|imageId|n|slug|size|ext)\}/gu, '')) || /[{}]/u.test(filename.replace(/\{(sku|listingId|imageId|n|slug|size|ext)\}/gu, ''))) {
    throw new CatalogueUsageError('spec.filename: use a basename with fields ' + FILENAME_FIELDS.join(', '));
  }
  if (!Array.isArray(s.blockingQc) || s.blockingQc.some(rule => typeof rule !== 'string' || !(QC_RULES as readonly string[]).includes(rule)) || new Set(s.blockingQc).size !== s.blockingQc.length) {
    throw new CatalogueUsageError('spec.blockingQc: expected unique rules from ' + QC_RULES.join(', '));
  }
  return {
    version: 1,
    background: rawBackground,
    ...(shadow !== undefined ? { shadow } : {}),
    sizes,
    format: s.format,
    quality,
    framing: { rule: 'centre', margin, ...(baseline ? { baseline } : {}), ...(approvedCropAnchors ? { approvedCropAnchors } : {}) },
    mark,
    filename,
    blockingQc: s.blockingQc as string[],
    ...(s.maxEnlargement !== undefined ? { maxEnlargement: number(s.maxEnlargement, 'spec.maxEnlargement', 1, 64) } : {}),
    stages: { separation, tone },
  };
}
