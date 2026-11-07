/** Private, inert identity grammar. Standalone verification never loads a recorded renderer or path. */
import { isRecord } from '@/lib/guards';
import { exactKeys } from '../../graphicsPack/contract';
import { array, CHANNELS, digest, hash, integer, json, literal, requireThat, sha256, text, type Plan, type SourceRecord } from './contract';
import type { ChannelId } from '../types';

export interface NativeIdentity { renderer: string; browser: string; platform: string; arch: string; osRelease: string; flags: string[]; behaviorSha256: string }
export interface InstallationIdentity {
  version: 1; source: string; dependencies: string; native: string; node: string; versions: Record<string, string>;
  platform: string; arch: string; os: { release: string; version: string; system: string; cpu: string }; loader: string; fingerprint: string;
}
export interface ProducerIdentity { version: 1; installation: InstallationIdentity; native: NativeIdentity; fontSha256: string }
export interface CellInput {
  version: 1; id: string; channel: ChannelId;
  values: { brand: string; product: string; price: string; priceLabel: string; sku: string };
  fontSha256: string; photoSha256: string;
  recipe: string;
}
export const REASONS = ['cold', 'current-producer-unqualified', 'legacy-previous-plan', 'previous-producer-unqualified',
  'producer-mismatch', 'previous-cell-unavailable', 'input-mismatch', 'exact-match', 'current-held'] as const;
export type ReuseReason = typeof REASONS[number];
export interface CellRecord {
  row: number; id: string; channel: ChannelId; input: CellInput | null; key: string | null;
  outcome: 'rendered' | 'reused' | 'held'; reason: ReuseReason; previousSha256: string | null;
}
export interface RenderRecord {
  version: 1; producer: ProducerIdentity | null; unavailable: string | null;
  previous: { approval: string; manifestSha256: string } | null; cells: CellRecord[];
}
export function nativeIdentity(value: unknown): NativeIdentity {
  exactKeys(value, ['renderer', 'browser', 'platform', 'arch', 'osRelease', 'flags', 'behaviorSha256']);
  return { renderer: text(value.renderer, 80), browser: text(value.browser, 80), platform: text(value.platform, 40), arch: text(value.arch, 40),
    osRelease: text(value.osRelease, 80), flags: array(value.flags, 16).map(v => text(v, 256)), behaviorSha256: hash(value.behaviorSha256) };
}
export function installationIdentity(value: unknown): InstallationIdentity {
  exactKeys(value, ['version', 'source', 'dependencies', 'native', 'node', 'versions', 'platform', 'arch', 'os', 'loader', 'fingerprint']);
  requireThat(value.version === 1 && isRecord(value.versions) && Object.keys(value.versions).length <= 64, 'invalid-installation');
  const versions = Object.fromEntries(Object.entries(value.versions).map(([k, v]) => [text(k, 64), text(v, 128, true)]));
  for (const key of ['node', 'v8', 'icu', 'unicode', 'zlib']) requireThat(versions[key], 'missing-runtime-identity');
  exactKeys(value.os, ['release', 'version', 'system', 'cpu']);
  const descriptor = { version: 1 as const, source: hash(value.source), dependencies: hash(value.dependencies), native: hash(value.native), node: hash(value.node), versions,
    platform: text(value.platform, 40), arch: text(value.arch, 40), os: { release: text(value.os.release, 80), version: text(value.os.version, 256), system: hash(value.os.system), cpu: text(value.os.cpu, 80) }, loader: text(value.loader, 80) };
  requireThat(value.fingerprint === sha256(JSON.stringify(descriptor)), 'installation-fingerprint-mismatch');
  return { ...descriptor, fingerprint: hash(value.fingerprint) };
}
export function cellKey(producer: ProducerIdentity, input: CellInput): string {
  return digest(['campaign-exact-cell-v1', producer, input]);
}
function cellInput(value: unknown, row: SourceRecord['rows'][number], channel: ChannelId, plan: Plan, source: SourceRecord): CellInput {
  exactKeys(value, ['version', 'id', 'channel', 'values', 'fontSha256', 'photoSha256', 'recipe']);
  const values = { brand: plan.request.brand.name, product: row.product, price: row.price, priceLabel: plan.request.brand.priceLabel, sku: row.sku };
  requireThat(value.version === 1 && value.id === row.id && value.channel === channel && json(value.values) === json(values)
    && value.fontSha256 === source.fontSha256 && value.photoSha256 === row.photoSha256, 'render-input-source-binding');
  requireThat(typeof value.recipe === 'string' && value.recipe.length <= 16384, 'render-recipe-cap');
  const recipe: unknown = JSON.parse(value.recipe);
  requireThat(isRecord(recipe) && json(recipe) === value.recipe, 'noncanonical-render-recipe');
  exactKeys(recipe, ['design', 'photo', 'fit', 'photoRules', 'layoutCaps', 'rasterLimits', 'encoding', 'text']);
  return { version: 1, id: row.id, channel, values, fontSha256: source.fontSha256, photoSha256: row.photoSha256, recipe: value.recipe };
}
export function renderRecord(value: unknown, plan: Plan, source: SourceRecord): RenderRecord {
  exactKeys(value, ['version', 'producer', 'unavailable', 'previous', 'cells']); requireThat(value.version === 1, 'unknown-render-identity-version');
  let producer: ProducerIdentity | null = null;
  if (value.producer !== null) {
    exactKeys(value.producer, ['version', 'installation', 'native', 'fontSha256']);
    requireThat(value.producer.version === 1 && value.producer.fontSha256 === source.fontSha256 && value.unavailable === null, 'producer-font-binding');
    producer = { version: 1, installation: installationIdentity(value.producer.installation), native: nativeIdentity(value.producer.native), fontSha256: source.fontSha256 };
  }
  const unavailable = producer ? null : text(value.unavailable, 128);
  let previous: RenderRecord['previous'] = null;
  if (value.previous !== null) {
    exactKeys(value.previous, ['approval', 'manifestSha256']);
    previous = { approval: hash(value.previous.approval), manifestSha256: hash(value.previous.manifestSha256) };
  }
  const cells = array(value.cells, 384).map((v, i): CellRecord => {
    exactKeys(v, ['row', 'id', 'channel', 'input', 'key', 'outcome', 'reason', 'previousSha256']);
    const row = source.rows[Math.floor(i / 3)], channel = CHANNELS[i % 3]!;
    requireThat(row && v.row === row.row && v.id === row.id && v.channel === channel, 'render-cell-order-binding');
    const held = plan.rows[Math.floor(i / 3)]!.cells[i % 3]!.status === 'held';
    requireThat(held ? v.outcome === 'held' : v.outcome === 'rendered' || v.outcome === 'reused', 'render-cell-outcome-binding');
    requireThat(REASONS.includes(v.reason as ReuseReason), 'unknown-reuse-reason');
    const input = v.input === null ? null : cellInput(v.input, row, channel, plan, source);
    const key = v.key === null ? null : hash(v.key);
    requireThat((input !== null) === (key !== null) && (!key || (producer && key === cellKey(producer, input!))), 'render-cell-key-mismatch');
    requireThat(held ? v.reason === 'current-held' : producer ? !!key : input === null && key === null && v.reason === 'current-producer-unqualified', 'render-cell-identity-required');
    const previousSha256 = v.previousSha256 === null ? null : hash(v.previousSha256);
    requireThat(v.outcome === 'reused' ? previous && producer && key && v.reason === 'exact-match' && previousSha256
      && plan.files.some(f => f.channel === channel && f.rowId === row.id && f.sha256 === previousSha256)
      : previousSha256 === null && v.reason !== 'exact-match', 'render-reuse-evidence-binding');
    requireThat(previous || ['cold', 'current-producer-unqualified', 'current-held'].includes(v.reason as string), 'render-previous-required');
    return { row: integer(v.row, 1, 200), id: literal(v.id), channel, input, key, outcome: v.outcome as CellRecord['outcome'], reason: v.reason as ReuseReason, previousSha256 };
  });
  requireThat(cells.length === source.rows.length * 3, 'render-cell-accounting');
  return { version: 1, producer, unavailable, previous, cells };
}
export function reuseSummary(record: RenderRecord) {
  return { hits: record.cells.filter(c => c.outcome === 'reused').length, renders: record.cells.filter(c => c.outcome === 'rendered').length,
    held: record.cells.filter(c => c.outcome === 'held').length,
    reasons: Object.fromEntries(REASONS.map(reason => [reason, record.cells.filter(c => c.reason === reason).length]).filter(([, n]) => n)) };
}
