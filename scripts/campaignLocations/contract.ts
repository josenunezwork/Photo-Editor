import { sha256 as digestBytes } from '../graphicsPack/contract';
import { exactKeys } from '../graphicsPack/contract';
import { id, requireThat, hash, integer, json, digest, source, parsePlan, release, type SourceRecord, type Plan as EditionPlan } from '../campaignEditions/core/contract';
import { localPath } from '../graphicsIntake/paths';
import type { EditionRelease, ReleaseFile } from '../campaignEditions/types';
import { packetProof } from './proof';

export { requireThat, hash, json, digest };
export const LIMITS = { csv: 128 * 1024, json: 4 * 1024 ** 2, locations: 32, assignments: 512, fanout: 16,
  png: 16 * 1024 ** 2, assignmentBytes: 48 * 1024 ** 2, storeBytes: 128 * 1024 ** 2,
  transferBytes: 256 * 1024 ** 2, proof: 512 * 1024 } as const;
export interface Route { location: string; promotionId: string }
export interface Inputs {
  releaseRoot: string; releaseApproval: string; releaseTree: string;
  mapPath: string; mapIdentity: string; mapSha256: string; mapBytes: number;
  editionSource: SourceRecord; editionPlan: EditionPlan; routes: Route[];
}
export interface Member { path: string; sha256: string; bytes: number }
export interface Store {
  location: string; promotionIds: string[]; status: 'ready' | 'partial' | 'held';
  pngs: ReleaseFile[]; proof: Member | null; zipBytes: number;
}
export interface Plan {
  version: 1; kind: 'campaign-locations-plan'; inputs: Inputs; stores: Store[]; unmappedRows: number[];
  totals: { assignments: number; locations: number; zips: number; pngCopies: number; pngBytes: number; transferBytes: number; diskBytes: number };
}
export function location(value: unknown): string {
  requireThat(typeof value === 'string' && value.length <= 48 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)
    && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|clock)$/u.test(value), 'invalid-location-key');
  return value;
}
export function promotion(value: unknown): string {
  return id(value);
}
export function routes(values: unknown, edition: EditionRelease): Route[] {
  requireThat(Array.isArray(values) && values.length > 0 && values.length <= LIMITS.assignments, 'mapping-row-cap-or-empty');
  const seen = new Set<string>(), destinations = new Set<string>(), fans = new Map<string, number>();
  const result = values.map(value => {
    exactKeys(value, ['location', 'promotionId']);
    const key = location(value.location), promotionId = promotion(value.promotionId);
    const matches = edition.rows.filter(row => row.id === promotionId);
    requireThat(matches.length === 1 && edition.rows.filter(row => row.id.toLowerCase() === promotionId.toLowerCase()).length === 1, 'unknown-or-ambiguous-promotion-id');
    const pair = `${key}/${promotionId}`;
    requireThat(!seen.has(pair), 'duplicate-mapping-pair'); seen.add(pair); destinations.add(key);
    fans.set(promotionId, (fans.get(promotionId) ?? 0) + 1);
    requireThat(destinations.size <= LIMITS.locations && fans.get(promotionId)! <= LIMITS.fanout, 'location-or-fanout-cap');
    return { location: key, promotionId };
  });
  return result.sort((a, b) => a.location < b.location ? -1 : a.location > b.location ? 1 : a.promotionId < b.promotionId ? -1 : 1);
}
export function editionOf(inputs: Inputs): EditionRelease { return release(inputs.editionPlan, inputs.editionSource, inputs.releaseApproval); }
export function zipSize(files: Member[]): number { return files.reduce((sum, file) => sum + file.bytes + 76 + 2 * Buffer.byteLength(file.path, 'ascii'), 22); }
export function buildPlan(inputs: Inputs): Plan {
  const edition = editionOf(inputs), mapping = routes(inputs.routes, edition);
  const stores: Store[] = [...new Set(mapping.map(row => row.location))].map(key => {
    const promotionIds = mapping.filter(row => row.location === key).map(row => row.promotionId);
    const rows = promotionIds.map(id => edition.rows.find(row => row.id === id)!);
    const pngs = promotionIds.flatMap(id => edition.files.filter(file => file.kind === 'channel' && file.rowId === id));
    for (const row of rows) requireThat(pngs.filter(file => file.rowId === row.id).reduce((n, file) => n + file.bytes, 0) <= LIMITS.assignmentBytes, 'assignment-byte-cap');
    const status = !pngs.length ? 'held' : rows.some(row => row.cells.some(cell => cell.target !== 'line-sheet' && cell.status === 'held')) ? 'partial' : 'ready';
    const html = pngs.length ? Buffer.from(packetProof(key, rows, pngs)) : null;
    requireThat(!html || html.length <= LIMITS.proof, 'location-proof-byte-cap');
    const proof = html ? { path: 'proofs/index.html', bytes: html.length, sha256: digestBytes(html) } : null;
    const files = proof ? [...pngs, proof] : [], zipBytes = files.length ? zipSize(files) : 0;
    requireThat(zipBytes <= LIMITS.storeBytes, 'location-byte-cap');
    return { location: key, promotionIds, status, pngs, proof, zipBytes };
  });
  const pngBytes = stores.reduce((n, store) => n + store.pngs.reduce((n, file) => n + file.bytes, 0), 0);
  const transferBytes = stores.reduce((n, store) => n + store.zipBytes, 0);
  requireThat(transferBytes <= LIMITS.transferBytes, 'aggregate-transfer-byte-cap');
  const routed = new Set(mapping.map(row => row.promotionId));
  const result: Plan = { version: 1, kind: 'campaign-locations-plan', inputs: { ...inputs, routes: mapping }, stores,
    unmappedRows: edition.rows.filter(row => !routed.has(row.id)).map(row => row.row),
    totals: { assignments: mapping.length, locations: stores.length, zips: stores.filter(store => store.proof).length,
      pngCopies: stores.reduce((n, store) => n + store.pngs.length, 0), pngBytes, transferBytes,
      diskBytes: 2 * transferBytes + 4 * LIMITS.json } };
  requireThat(Buffer.byteLength(json(result)) <= LIMITS.json, 'plan-byte-cap');
  return result;
}
export { digestBytes };

/** Saved scope is reconstructed with the same core evidence parsers, never a substitute release verifier. */
export function parseSaved(value: unknown): Plan {
  exactKeys(value, ['version', 'kind', 'inputs', 'stores', 'unmappedRows', 'totals']);
  requireThat(value.version === 1 && value.kind === 'campaign-locations-plan', 'invalid-location-plan');
  const input = value.inputs;
  exactKeys(input, ['releaseRoot', 'releaseApproval', 'releaseTree', 'mapPath', 'mapIdentity', 'mapSha256', 'mapBytes', 'editionSource', 'editionPlan', 'routes']);
  requireThat(typeof input.releaseRoot === 'string' && typeof input.mapPath === 'string'
    && typeof input.mapIdentity === 'string' && /^[0-9:]{1,240}$/u.test(input.mapIdentity), 'invalid-input-identity');
  const editionSource = source(input.editionSource), editionPlan = parsePlan(input.editionPlan, editionSource);
  const inputs: Inputs = { releaseRoot: localPath(input.releaseRoot), releaseApproval: hash(input.releaseApproval), releaseTree: hash(input.releaseTree),
    mapPath: localPath(input.mapPath), mapIdentity: input.mapIdentity, mapSha256: hash(input.mapSha256), mapBytes: integer(input.mapBytes, 1, LIMITS.csv),
    editionSource, editionPlan, routes: routes(input.routes, release(editionPlan, editionSource, hash(input.releaseApproval))) };
  const result = buildPlan(inputs);
  requireThat(json(result) === json(value), 'location-plan-reconstruction-mismatch');
  return result;
}
