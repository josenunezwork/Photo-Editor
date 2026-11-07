import { exactKeys, sha256 } from '../graphicsPack/contract';
import { safeName, fold } from '../graphicsIntake/paths';
export { sha256 };

export const CAPS = { rows: 100, json: 1024 ** 2, photo: 32 * 1024 ** 2, font: 8 * 1024 ** 2,
  input: 512 * 1024 ** 2, output: 2 * 1024 ** 3, work: 12_000_000_000 } as const;
export const TARGETS = ['landscape', 'square'] as const;
export type Target = typeof TARGETS[number];
export const SIZES = { landscape: { width: 1600, height: 1200 }, square: { width: 1200, height: 1200 } } as const;
export interface Point { x: number; y: number }
export interface Region { left: number; top: number; right: number; bottom: number }
export interface Feature { label: string; verified: true; anchor: Point; region: Region }
export interface HeroFrame { sourceSha256: string; approved: true; bounds: Region }
export interface HeroKeepClear { sourceSha256: string; approved: true; regions: { id: string; bounds: Region }[] }
export const KEEP_CLEAR_MAX_REGIONS = 8;
export interface Row { id: string; photo: string; sha256: string; title: string; approved: true; features: [Feature, Feature]; heroFrame?: HeroFrame; heroKeepClear?: HeroKeepClear }
export interface Job { version: 1; photoRoot: string; font: { path: string; sha256: string; licensed: true; license: string };
  designer: { name: string; attestation: 'literal-visible-features-only'; approved: true };
  typography: 'editorial-v1'; rows: unknown[] }
export class Hold extends Error { constructor(message: string) { super(message); this.name = 'FeatureHold'; } }
export function demand(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
export function content(value: unknown, message: string): asserts value { if (!value) throw new Hold(message); }
export const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';
export const digest = (value: unknown): string => sha256(json(value));
export const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v);
export function literal(v: unknown, limit: number): asserts v is string {
  content(typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= limit
    && !/[\u0000-\u001f\u007f]/u.test(v), 'invalid literal text');
  content(!/\b(certif\w*|diamond|genuine|authentic|organic|waterproof|durable|leather|gold|silver|crystal|hypoallergenic|antibacterial|guarantee\w*|best|premium|eco-friendly|food-safe|bpa-free)\b/iu.test(v),
    'non-visual or promotional claim requires revised approved literal copy');
}
export function parseJob(v: unknown): Job {
  exactKeys(v, ['version', 'photoRoot', 'font', 'designer', 'typography', 'rows']);
  demand(v.version === 1 && v.typography === 'editorial-v1' && typeof v.photoRoot === 'string', 'unsupported job or typography');
  exactKeys(v.font, ['path', 'sha256', 'licensed', 'license']);
  demand(typeof v.font.path === 'string' && hash(v.font.sha256) && v.font.licensed === true
    && typeof v.font.license === 'string' && v.font.license.length > 0 && v.font.license.length <= 1000, 'font license and hash required');
  exactKeys(v.designer, ['name', 'attestation', 'approved']);
  demand(typeof v.designer.name === 'string' && v.designer.name.length > 0 && v.designer.name.length <= 120
    && v.designer.attestation === 'literal-visible-features-only' && v.designer.approved === true, 'designer attestation required');
  demand(Array.isArray(v.rows) && v.rows.length > 0 && v.rows.length <= CAPS.rows, 'row count cap');
  const ids = new Set<string>();
  for (const row of v.rows) {
    exactKeys(row, ['id', 'photo', 'sha256', 'title', 'approved', 'features'], ['heroFrame', 'heroKeepClear']);
    demand(typeof row.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/u.test(row.id), 'unsafe row id');
    demand(!ids.has(fold(row.id)), 'case-colliding row ids'); ids.add(fold(row.id));
    demand(typeof row.photo === 'string', 'photo filename required'); safeName(row.photo);
    demand(hash(row.sha256), 'photo SHA-256 required');
  }
  return v as unknown as Job;
}
export function parseRow(v: unknown, width: number, height: number): Row {
  exactKeys(v, ['id', 'photo', 'sha256', 'title', 'approved', 'features'], ['heroFrame', 'heroKeepClear']);
  content(v.approved === true, 'title and features need designer approval'); literal(v.title, 100);
  content(Array.isArray(v.features) && v.features.length === 2, 'exactly two features required');
  for (const f of v.features) {
    try { exactKeys(f, ['label', 'verified', 'anchor', 'region']); exactKeys(f.anchor, ['x', 'y']); exactKeys(f.region, ['left', 'top', 'right', 'bottom']); }
    catch { throw new Hold('feature schema: unexpected or missing fields'); }
    literal(f.label, 48); content(f.verified === true, 'feature needs designer verification');
    const a = f.anchor, r = f.region;
    content([...Object.values(a), ...Object.values(r)].every(Number.isSafeInteger), 'integer source coordinates required');
    const region = r as unknown as Region, anchor = a as unknown as Point;
    content(region.left >= 0 && region.top >= 0 && region.right <= width && region.bottom <= height
      && region.right > region.left && region.bottom > region.top, 'evidence region out of bounds');
    content(region.right - region.left >= 24 && region.bottom - region.top >= 24, 'insufficient native evidence pixels');
    content(anchor.x >= region.left && anchor.x < region.right && anchor.y >= region.top && anchor.y < region.bottom,
      'anchor must be internal to evidence region');
    content((region.right - region.left) * (region.bottom - region.top) <= width * height * 0.2, 'evidence is too broad for a detail');
  }
  const row = v as unknown as Row, [a, b] = row.features;
  content(a.label !== b.label && Math.hypot(a.anchor.x - b.anchor.x, a.anchor.y - b.anchor.y) >= 24, 'coincident or ambiguous feature markers');
  content(!(a.region.left < b.region.right && b.region.left < a.region.right && a.region.top < b.region.bottom && b.region.top < a.region.bottom),
    'overlapping feature evidence is ambiguous');
  if (Object.hasOwn(v, 'heroFrame')) {
    try { exactKeys(v.heroFrame, ['sourceSha256', 'approved', 'bounds']); exactKeys(v.heroFrame.bounds, ['left', 'top', 'right', 'bottom']); }
    catch { throw new Hold('hero frame schema: unexpected or missing fields'); }
    content(v.heroFrame.approved === true && hash(v.heroFrame.sourceSha256) && v.heroFrame.sourceSha256 === v.sha256,
      'hero frame requires approval for this exact source SHA-256');
    const r = v.heroFrame.bounds as unknown as Region;
    content(Object.values(r).every(Number.isSafeInteger), 'integer hero frame coordinates required');
    content(r.left >= 0 && r.top >= 0 && r.right <= width && r.bottom <= height
      && r.right > r.left && r.bottom > r.top, 'hero frame out of bounds');
    content(row.features.every(f => r.left <= f.region.left && r.top <= f.region.top
      && r.right >= f.region.right && r.bottom >= f.region.bottom), 'hero frame excludes approved evidence');
  }
  if (Object.hasOwn(v, 'heroKeepClear')) {
    try {
      exactKeys(v.heroKeepClear, ['sourceSha256', 'approved', 'regions']);
      content(v.heroKeepClear.approved === true && hash(v.heroKeepClear.sourceSha256)
        && v.heroKeepClear.sourceSha256 === v.sha256, 'hero keep-clear requires approval for this exact source SHA-256');
      const regions = v.heroKeepClear.regions;
      content(Array.isArray(regions) && regions.length > 0 && regions.length <= KEEP_CLEAR_MAX_REGIONS, 'hero keep-clear region count');
      const ids = new Set<string>();
      for (const region of regions) {
        exactKeys(region, ['id', 'bounds']); exactKeys(region.bounds, ['left', 'top', 'right', 'bottom']);
        content(typeof region.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/u.test(region.id)
          && !ids.has(fold(region.id)), 'hero keep-clear region identity');
        ids.add(fold(region.id));
        const r = region.bounds as unknown as Region;
        content(Object.values(r).every(Number.isSafeInteger), 'integer hero keep-clear coordinates required');
        content(r.left >= 0 && r.top >= 0 && r.right <= width && r.bottom <= height
          && r.right > r.left && r.bottom > r.top, 'hero keep-clear region out of bounds');
        const frame = row.heroFrame?.bounds;
        content(!frame || (r.left >= frame.left && r.top >= frame.top && r.right <= frame.right && r.bottom <= frame.bottom),
          'hero frame excludes a requested keep-clear region');
      }
    } catch (e) {
      if (e instanceof Hold) throw e;
      throw new Hold('hero keep-clear schema: unexpected or missing fields');
    }
  }
  return row;
}
