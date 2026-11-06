import { exactKeys, sha256 } from '../graphicsPack/contract';

export const PROOF_LIMITS = {
  items: 200, totalBytes: 512 * 1024 ** 2, totalPixels: 240_000_000,
  previewSide: 960, previewTotalBytes: 96 * 1024 ** 2,
  jsonBytes: 4_194_304, htmlOverheadBytes: 1024 ** 2, htmlBytes: 129 * 1024 ** 2, noteLength: 2000,
} as const;
export const STATES = ['undecided', 'approve', 'revise', 'reject'] as const;
export type Decision = typeof STATES[number];
export interface ProofItem {
  id: string; name: string; sourceSha256: string; sourceBytes: number;
  format: 'png' | 'jpeg'; width: number; height: number;
  previewSha256: string; previewBytes: number; previewWidth: number; previewHeight: number;
}
export interface Proof { schemaVersion: 2 | 3; kind: 'studio-proof'; edition: string; items: ProofItem[] }
export interface Region { id: string; left: number; top: number; right: number; bottom: number; instruction: string }
export interface ReturnItem { id: string; previewSha256: string; decision: Decision; note: string; regions?: Region[] }
export interface Decisions { schemaVersion: 1 | 2; kind: 'studio-decisions'; edition: string; items: ReturnItem[] }
export const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';
export const previewName = (item: ProofItem): string => item.id + '.png';
export const PRIVATE_PREVIEWS = 'private-previews';
export const previewByteLimit = (width: number, height: number): number => 5 * width * height + 65536;
export const htmlByteLimit = (proof: Proof): number => Math.min(PROOF_LIMITS.htmlBytes,
  proof.items.reduce((sum, item) => sum + 4 * Math.ceil(item.previewBytes / 3), 0) + PROOF_LIMITS.htmlOverheadBytes);
export const originalName = (item: ProofItem): string => item.id + (item.format === 'png' ? '.png' : '.jpg');
export function itemId(name: string, sourceSha256: string): string { return 'photo-' + sha256(JSON.stringify([name, sourceSha256])); }
export function digest(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)) throw new Error('invalid-sha256');
}
export function filename(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value || value.length > 255 || value === '.' || value === '..'
    || /[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/u.test(value) || /[. ]$/u.test(value)
    || !/\.(png|jpe?g)$/iu.test(value)) throw new Error('unsafe-or-unsupported-source-name');
}
export function integer(value: unknown, max: number): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('invalid-positive-size');
}

/** Duplicate JSON keys are ambiguous even when JSON.parse would silently keep the last. */
export function parseJson(text: string): unknown {
  if (text.length > 4_194_304) throw new Error('json-byte-limit');
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}[\]:,]|[^\s{}[\]:,]+/gu) ?? [];
  if (tokens.length > 30000) throw new Error('json-token-limit');
  const stack: (Set<string> | null)[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? new Set() : null);
      if (stack.length > 8) throw new Error('json-depth-limit');
    } else if (token === '}' || token === ']') stack.pop();
    else if (token.startsWith('"') && tokens[i + 1] === ':') {
      const key: unknown = JSON.parse(token);
      if (typeof key !== 'string') throw new Error('invalid-json-key');
      const keys = stack[stack.length - 1];
      if (keys?.has(key)) throw new Error('duplicate-json-key');
      keys?.add(key);
    }
  }
  return JSON.parse(text) as unknown;
}

export function parseProof(value: unknown): Proof {
  exactKeys(value, ['schemaVersion', 'kind', 'edition', 'items']);
  if (value.schemaVersion !== 2 && value.schemaVersion !== 3) throw new Error('unsupported-pre-release-proof-format: use the exact frozen implementation that prepared this edition');
  digest(value.edition);
  if (value.kind !== 'studio-proof' || !Array.isArray(value.items)
    || value.items.length < 1 || value.items.length > PROOF_LIMITS.items) throw new Error('invalid-proof');
  const names = new Set<string>(), ids = new Set<string>();
  const items = value.items.map((row): ProofItem => {
    exactKeys(row, ['id', 'name', 'sourceSha256', 'sourceBytes', 'format', 'width', 'height',
      'previewSha256', 'previewBytes', 'previewWidth', 'previewHeight']);
    filename(row.name); digest(row.sourceSha256); digest(row.previewSha256);
    integer(row.sourceBytes, 32 * 1024 ** 2);
    integer(row.width, 8192); integer(row.height, 8192);
    integer(row.previewWidth, 960); integer(row.previewHeight, 960);
    integer(row.previewBytes, previewByteLimit(row.previewWidth, row.previewHeight));
    if (row.width * row.height > 16_000_000 || row.previewWidth > row.width || row.previewHeight > row.height
      || (row.format !== 'png' && row.format !== 'jpeg') || row.id !== itemId(row.name, row.sourceSha256)) throw new Error('invalid-proof-item');
    const nameKey = row.name.normalize('NFKC').toLowerCase();
    if (names.has(nameKey) || ids.has(row.id)) throw new Error('duplicate-proof-identity');
    names.add(nameKey); ids.add(row.id);
    return { id: row.id, name: row.name, sourceSha256: row.sourceSha256, sourceBytes: row.sourceBytes,
      format: row.format, width: row.width, height: row.height, previewSha256: row.previewSha256,
      previewBytes: row.previewBytes, previewWidth: row.previewWidth, previewHeight: row.previewHeight };
  });
  if (items.reduce((n, x) => n + x.sourceBytes, 0) > PROOF_LIMITS.totalBytes
    || items.reduce((n, x) => n + x.width * x.height, 0) > PROOF_LIMITS.totalPixels
    || items.reduce((n, x) => n + x.previewBytes, 0) > PROOF_LIMITS.previewTotalBytes) throw new Error('proof-total-limit');
  return { schemaVersion: value.schemaVersion, kind: 'studio-proof', edition: value.edition, items };
}

export function parseDecisions(value: unknown, proof: Proof): Decisions {
  exactKeys(value, ['schemaVersion', 'kind', 'edition', 'items']);
  if (value.schemaVersion !== (proof.schemaVersion === 3 ? 2 : 1) || value.kind !== 'studio-decisions' || value.edition !== proof.edition
    || !Array.isArray(value.items) || value.items.length !== proof.items.length) throw new Error('return-edition-or-item-count-mismatch');
  const expected = new Map(proof.items.map(item => [item.id, item])), seen = new Set<string>();
  let regionCount = 0;
  const items = value.items.map((row): ReturnItem => {
    exactKeys(row, proof.schemaVersion === 3 ? ['id', 'previewSha256', 'decision', 'note', 'regions'] : ['id', 'previewSha256', 'decision', 'note']);
    if (typeof row.id !== 'string' || !expected.has(row.id) || seen.has(row.id)) throw new Error('return-unknown-or-duplicate-item');
    if (row.previewSha256 !== expected.get(row.id)!.previewSha256) throw new Error('return-preview-mismatch');
    if (typeof row.decision !== 'string' || !STATES.includes(row.decision as Decision)) throw new Error('return-invalid-decision');
    if (typeof row.note !== 'string' || row.note.length > PROOF_LIMITS.noteLength
      || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(row.note)) throw new Error('return-invalid-note');
    seen.add(row.id);
    const base = { id: row.id, previewSha256: row.previewSha256 as string, decision: row.decision as Decision, note: row.note };
    if (proof.schemaVersion === 2) return base;
    const item = expected.get(row.id)!;
    if (!Array.isArray(row.regions) || row.regions.length > 4 || (row.decision !== 'revise' && row.regions.length)) throw new Error('return-invalid-regions');
    regionCount += row.regions.length;
    if (regionCount > 128) throw new Error('return-region-total-limit');
    const scale = Math.min(item.previewWidth / item.width, item.previewHeight / item.height);
    const tx = Math.floor(Math.max(0, (item.previewWidth - item.width * scale) / 2));
    const ty = Math.floor(Math.max(0, (item.previewHeight - item.height * scale) / 2));
    const ids = new Set<string>();
    const regions = row.regions.map((region): Region => {
      exactKeys(region, ['id', 'left', 'top', 'right', 'bottom', 'instruction']);
      if (typeof region.id !== 'string' || !/^[a-f0-9]{32}$/u.test(region.id) || ids.has(region.id)) throw new Error('return-invalid-region-id');
      ids.add(region.id);
      const { left, top, right, bottom, instruction } = region;
      if (![left, top, right, bottom].every(n => typeof n === 'number' && Number.isSafeInteger(n))
        || (left as number) < 0 || (top as number) < 0
        || (right as number) > item.previewWidth * 1000 || (bottom as number) > item.previewHeight * 1000
        || (right as number) <= tx * 1000 || (bottom as number) <= ty * 1000
        || (left as number) >= (tx + item.width * scale) * 1000 || (top as number) >= (ty + item.height * scale) * 1000
        || (left as number) >= (right as number) || (top as number) >= (bottom as number)) throw new Error('return-invalid-region-bounds');
      if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 500 || Buffer.byteLength(instruction) > 2000
        || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(instruction)) throw new Error('return-invalid-instruction');
      return { id: region.id, left: left as number, top: top as number, right: right as number, bottom: bottom as number, instruction };
    });
    return { ...base, regions };

  });
  return { schemaVersion: proof.schemaVersion === 3 ? 2 : 1, kind: 'studio-decisions', edition: proof.edition,
    items: proof.items.map(item => items.find(row => row.id === item.id)!) };
}
