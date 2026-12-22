import { exactKeys, dimensions, sha256 } from '../graphicsPack/contract';
import { json } from '../studioProof/contract';
import { validMarks, type Marks, type Box, type Point } from './geometry';
import { descriptionIssue } from './authoring';
import { COPY } from './copy';
export { json, sha256, exactKeys };
/** Photos are processed one at a time, so `sourcePixels` and `side` bound memory; the job totals bound time and disk. */
export const CAPS = { photos: 512, targets: 16, pairs: 2048, bytes: 4 * 1024 ** 3, sourcePixels: 64_000_000, side: 12_000,
  file: 128 * 1024 ** 2, json: 8 * 1024 ** 2, output: 16 * 1024 ** 3, work: 400_000_000_000, rss: 3 * 1024 ** 3, seconds: 3600 } as const;
export function demand(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
/** `parseJson` of studioProof with room for a full job: 512 photos and 2048 crops are far past its 30,000 tokens. */
export function parse(bytes: Buffer): unknown {
  demand(bytes.length <= CAPS.json, 'json-byte-limit');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes), open: (Set<string> | null)[] = [];
  let tokens = 0, key: string | null = null;
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"|[{}[\]:,]|[^\s{}[\]:,]+/gu)) {
    demand(++tokens <= 1_000_000, 'json-token-limit');
    if (token === ':' && key !== null) {
      const name = JSON.parse(key) as string, keys = open.at(-1);
      demand(!keys?.has(name), 'duplicate-json-key: ' + key); keys?.add(name);
    }
    key = token.startsWith('"') ? token : null;
    if (token === '{' || token === '[') { open.push(token === '{' ? new Set() : null); demand(open.length <= 8, 'json-depth-limit'); }
    else if (token === '}' || token === ']') open.pop();
  }
  return JSON.parse(text) as unknown;
}
export const hash = (value: unknown): string => sha256(json(value));
export interface Target { name: string; width: number; height: number }
export function targets(values: unknown): Target[] {
  demand(Array.isArray(values) && values.length > 0 && values.length <= CAPS.targets, 'target-count-limit');
  const result = values.map((v): Target => {
    exactKeys(v, ['name', 'width', 'height']);
    demand(typeof v.name === 'string' && /^[a-z][a-z0-9_-]{0,35}$/iu.test(v.name), 'invalid-target-name');
    demand(typeof v.width === 'number' && typeof v.height === 'number', 'numeric-target-size-required');
    dimensions(v.width, v.height, 'target'); return { name: v.name, width: v.width, height: v.height };
  });
  demand(new Set(result.map(t => t.name.toLowerCase())).size === result.length, 'duplicate-target-name'); return result;
}
export interface Photo { id: string; name: string; sha256: string; bytes: number; width: number; height: number;
  orientation: 1; status: 'admitted' | 'held'; reason: string | null; preview: string | null }
export interface Frame extends Marks { id: string; sourceSha256: string; width: number; height: number; orientation: 1;
  grant: boolean; scope: string }
export interface Framing { version: 1; kind: 'photo-crop-framing'; job: string; photos: Frame[] }
export function framing(value: unknown, job: string, photos: Photo[]): Framing {
  exactKeys(value, ['version', 'kind', 'job', 'photos']);
  demand(value.version === 1 && value.kind === 'photo-crop-framing' && value.job === job, 'wrong-framing-job');
  demand(Array.isArray(value.photos) && value.photos.length === photos.length, 'incomplete-framing-photo-set');
  const rows = value.photos.map((v, i): Frame => {
    exactKeys(v, ['id', 'sourceSha256', 'width', 'height', 'orientation', 'regions', 'focus', 'margin', 'grant', 'scope']);
    const p = photos[i]!;
    demand(v.id === p.id && v.sourceSha256 === p.sha256 && v.width === p.width && v.height === p.height && v.orientation === 1, 'wrong-or-reordered-framing-photo');
    demand(typeof v.grant === 'boolean', 'invalid-framing-authority');
    const issue = descriptionIssue(v.scope, v.grant);
    demand(!issue, `${p.id}: ${COPY.scope}: ${issue ? COPY[issue] : ''}`);
    demand(Array.isArray(v.regions) && v.regions.length <= 4, 'region-limit');
    const regions = v.regions.map((r): Box => {
      exactKeys(r, ['left', 'top', 'right', 'bottom']);
      demand([r.left, r.top, r.right, r.bottom].every(n => typeof n === 'number'), 'numeric-region-required');
      return r as unknown as Box;
    });
    if (v.focus !== null) { exactKeys(v.focus, ['x', 'y']); demand(typeof v.focus.x === 'number' && typeof v.focus.y === 'number', 'numeric-focus-required'); }
    demand(typeof v.margin === 'number', 'numeric-margin-required');
    const marks = { regions, focus: v.focus as Point | null, margin: v.margin };
    demand(validMarks(p, marks, true), 'invalid-native-protection');
    demand(!v.grant || (p.status === 'admitted' && regions.length > 0), 'incomplete-crop-grant');
    return { id: p.id, sourceSha256: p.sha256, width: p.width, height: p.height, orientation: 1, ...marks, grant: v.grant, scope: v.scope as string };
  });
  return { version: 1, kind: 'photo-crop-framing', job, photos: rows };
}
export interface Row { id: string; photo: string; target: Target; status: 'ready' | 'held'; reason: string | null;
  crop: Box | null; centered: Box | null; file: string | null; sha256: string | null; pixels: string | null; bytes: number; oracleMaxError: number | null }
export interface Choice { id: string; sha256: string | null; decision: 'selected' | 'rejected' | 'held' | 'undecided'; fit: boolean; native: boolean; note: string }
export interface Selection { version: 1; kind: 'photo-crop-selection'; render: string; rows: Choice[] }
export function selection(value: unknown, render: string, rows: Row[], partial = false): Selection {
  exactKeys(value, ['version', 'kind', 'render', 'rows']);
  demand(value.version === 1 && value.kind === 'photo-crop-selection' && value.render === render && Array.isArray(value.rows)
    && value.rows.length === rows.length, 'selection-render-or-count-mismatch');
  const choices = value.rows.map((v, i): Choice => {
    exactKeys(v, ['id', 'sha256', 'decision', 'fit', 'native', 'note']); const r = rows[i]!;
    demand(v.id === r.id && v.sha256 === r.sha256, 'wrong-or-reordered-selection-row');
    demand(typeof v.fit === 'boolean' && typeof v.native === 'boolean', 'invalid-selection-review');
    const issue = descriptionIssue(v.note, v.decision === 'rejected');
    demand(!issue, `${r.id}: ${COPY.reason}: ${issue ? COPY[issue] : ''}`);
    demand(r.status === 'held' ? v.decision === 'held' && !v.fit && !v.native
      : ['selected', 'rejected', ...(partial ? ['undecided'] : [])].includes(String(v.decision)), 'incomplete-or-invalid-selection');
    demand(v.decision !== 'selected' || (v.fit && v.native), 'selected-output-needs-fit-and-native-review');
    return v as unknown as Choice;
  });
  return { version: 1, kind: 'photo-crop-selection', render, rows: choices };
}
