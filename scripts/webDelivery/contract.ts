import { exactKeys, sha256 } from '../graphicsPack/contract';
import { type Snapshot, localPath, fold } from '../graphicsIntake/paths';
import { digest, parseJson, json } from '../studioProof/contract';
export { sha256, exactKeys, digest, parseJson, json };
export const POLICY = {
  version: 'web-delivery-v1', codec: 'jpeg-js-0.4.4', qualities: [98, 95, 92, 88],
  whole: 38, roi: 35, tile: 30, channelTile: 27, edge: 32, maxError: 64, tileSide: 16, edgeDifference: 32,
} as const;
export type ProfileMode = 'first-passing' | 'all';
const POLICY_V2 = {
  ...POLICY, version: 'web-delivery-v2', reference: 'stored-srgb-straight-rgba',
  exactRoi: 'rgba-including-hidden-rgb', dimensions: 'native', sampling: '4:4:4', byteCheck: 'actual-bytes-lte-row-cap',
} as const;
/**
 * v3 changes only the entropy coding: the same quantised data written with per-image optimised Huffman tables (mode bit
 * 8 of the Rust encoder; never bit 9, progressive, which breaks the one-interleaved-baseline-scan rule). Every
 * quality, floor and check is v2's, so v3 results are comparable with v2 ones and decode to the same pixels.
 */
const POLICY_V3 = { ...POLICY_V2, version: 'web-delivery-v3', codec: 'jpeg-encoder-wasm@0.7.1-optimized-huffman' } as const;
/**
 * v4-baseline uses MozJPEG WASM with trellis quantisation and per-image optimised Huffman tables in a single
 * interleaved baseline scan (`SOF0`, 4:4:4, IJG Annex K tables), keeping full compatibility with strict baseline
 * `inspectSource` while cutting bytes further than v3 at equal PSNR/SSIM.
 */
const POLICY_V4_BASELINE = {
  ...POLICY_V2, version: 'web-delivery-v4-baseline', codec: '@jsquash/jpeg@1.6.0-mozjpeg-baseline-trellis', scan: 'baseline',
} as const;
/**
 * v4 uses MozJPEG WASM progressive + trellis + optimised Huffman tables (`SOF2`, 4:4:4, IJG Annex K tables). Because
 * progressive JPEGs carry `SOF2` and multiple scans with inter-scan `DHT`, admission uses `inspectSource` with
 * `{ allowProgressive: true }`. Every quality step, PSNR floor, and 4:4:4 check stays identical to v2/v3.
 */
const POLICY_V4 = {
  ...POLICY_V2, version: 'web-delivery-v4', codec: '@jsquash/jpeg@1.6.0-mozjpeg-progressive-trellis', scan: 'progressive',
} as const;
export type PolicyVersion = 'web-delivery-v2' | 'web-delivery-v3' | 'web-delivery-v4-baseline' | 'web-delivery-v4';
/** True when the policy asks for Rust optimised Huffman tables; v1, v2, and v4 variants keep their own codecs. */
export const optimizesHuffman = (policy: Policy): boolean => policy.version === 'web-delivery-v3';
/** MozJPEG mode selected by a v4 policy (`'progressive'` or `'baseline'`), or `undefined` for v1/v2/v3. */
export const mozjpegModeFor = (policy: Policy): 'progressive' | 'baseline' | undefined =>
  policy.version === 'web-delivery-v4' ? 'progressive'
    : policy.version === 'web-delivery-v4-baseline' ? 'baseline'
      : undefined;
/** True only for `web-delivery-v4` progressive output, which opts into `inspectSource(..., { allowProgressive: true })`. */
export const allowsProgressiveJpeg = (policy: Policy): boolean => policy.version === 'web-delivery-v4';
export function profileMode(value: unknown): ProfileMode {
  need(value === 'first-passing' || value === 'all', 'unknown-profile-mode'); return value;
}
/** The policy a new prepare writes: v3 by default unless another version is named (v2 stays reproducible; v4 variants opt into MozJPEG). */
export function policyFor(
  profiles: ProfileMode,
  version: PolicyVersion = 'web-delivery-v3',
): (typeof POLICY_V2 | typeof POLICY_V3 | typeof POLICY_V4_BASELINE | typeof POLICY_V4) & { profiles: ProfileMode } {
  const base = version === 'web-delivery-v2' ? POLICY_V2
    : version === 'web-delivery-v4-baseline' ? POLICY_V4_BASELINE
      : version === 'web-delivery-v4' ? POLICY_V4
        : POLICY_V3;
  return { ...base, profiles: profileMode(profiles) };
}
export type Policy = typeof POLICY | ReturnType<typeof policyFor>;
/** Exact policy dispatch retains the exhaustive v1 proof ABI and refuses unknown or weakened rules. */
export function parsePolicy(value: unknown): Policy {
  const valid: Policy[] = [POLICY];
  for (const version of ['web-delivery-v2', 'web-delivery-v3', 'web-delivery-v4-baseline', 'web-delivery-v4'] as const) {
    valid.push(policyFor('first-passing', version), policyFor('all', version));
  }
  for (const policy of valid) if (json(value) === json(policy)) return policy;
  throw new Error('unsupported-quality-or-profile-policy');
}
export const profilesFor = (policy: Policy): ProfileMode => policy.version === 'web-delivery-v1' ? 'all' : policy.profiles;
export const LIMIT = {
  rows: 32, rois: 4, side: 8192, pixels: 8_000_000, totalPixels: 240_000_000,
  image: 32 * 1024 ** 2, source: 512 * 1024 ** 2, private: 1024 ** 3, public: 512 * 1024 ** 2,
  json: 4 * 1024 ** 2, response: 256 * 1024, log: 64 * 1024,
  working: 2 * 1024 ** 3, workerMs: 180_000, commandMs: 1_800_000,
} as const;
export function need(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
export function text(value: unknown, max = 160): asserts value is string {
  need(typeof value === 'string' && value.trim().length > 0 && value.length <= max
    && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value), 'invalid-text');
}
export function safe(value: unknown): asserts value is string {
  need(typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/u.test(value)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/u.test(value), 'unsafe-normalized-id-or-name');
}
export function integer(value: unknown, min: number, max: number): asserts value is number {
  need(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max, 'integer-out-of-bounds');
}
export interface Roi { name: string; kind: 'photo' | 'exact'; x: number; y: number; width: number; height: number }
export interface Row { id: string; name: string; path: string; sha256: string; colorSpace: 'srgb'; maxBytes: number; role: 'photo' | 'lossless-artwork'; rois: Roi[] }
export interface Studio { root: string; receiptSha256: string; reportSha256: string }
export interface Manifest { version: 1; kind: 'web-delivery-input'; rows: Row[]; studio: Studio | null }
export function parseRow(value: unknown): Row {
  exactKeys(value, ['id', 'name', 'path', 'sha256', 'colorSpace', 'maxBytes', 'role', 'rois']);
  safe(value.id); safe(value.name); text(value.path, 4096); digest(value.sha256); integer(value.maxBytes, 1, LIMIT.image);
  need(/\.png$/iu.test(value.path) && localPath(value.path) === value.path, 'absolute-png-path-required');
  need(value.colorSpace === 'srgb' && ['photo', 'lossless-artwork'].includes(String(value.role)), 'explicit-srgb-and-role-required');
  need(Array.isArray(value.rois) && value.rois.length <= LIMIT.rois, 'roi-count-limit');
  const names = new Set<string>();
  const rois = value.rois.map((r): Roi => {
    exactKeys(r, ['name', 'kind', 'x', 'y', 'width', 'height']); text(r.name, 80);
    need(!names.has(fold(r.name)) && (r.kind === 'photo' || r.kind === 'exact'), 'roi-name-or-kind'); names.add(fold(r.name));
    integer(r.x, 0, LIMIT.side - 1); integer(r.y, 0, LIMIT.side - 1); integer(r.width, 1, LIMIT.side); integer(r.height, 1, LIMIT.side);
    return { name: r.name, kind: r.kind, x: r.x, y: r.y, width: r.width, height: r.height };
  });
  return { id: value.id, name: value.name, path: value.path, sha256: value.sha256, colorSpace: 'srgb', maxBytes: value.maxBytes,
    role: value.role as Row['role'], rois };
}
export function parseManifest(value: unknown): Manifest {
  exactKeys(value, ['version', 'kind', 'rows', 'studio']);
  need(value.version === 1 && value.kind === 'web-delivery-input' && Array.isArray(value.rows)
    && value.rows.length > 0 && value.rows.length <= LIMIT.rows, 'manifest-version-or-row-limit');
  const rows = value.rows.map(parseRow);
  for (const field of ['id', 'name', 'path'] as const) need(new Set(rows.map(row => fold(row[field]))).size === rows.length, 'duplicate-or-case-collision-' + field);
  let studio: Studio | null = null;
  if (value.studio !== null) {
    exactKeys(value.studio, ['root', 'receiptSha256', 'reportSha256']); text(value.studio.root, 4096);
    digest(value.studio.receiptSha256); digest(value.studio.reportSha256);
    need(localPath(value.studio.root) === value.studio.root, 'absolute-studio-root-required');
    studio = { root: value.studio.root, receiptSha256: value.studio.receiptSha256, reportSha256: value.studio.reportSha256 };
  }
  return { version: 1, kind: 'web-delivery-input', rows, studio };
}
export type Score = number | 'Infinity';
export interface Accuracy {
  whole: Score; rois: { name: string; psnr: Score; exact: boolean }[];
  worstTile: { x: number; y: number; width: number; height: number; psnr: Score };
  worstChannelTile: { x: number; y: number; channel: number; psnr: Score };
  edge: Score; edgePixels: number; maxError: number; failures: string[];
}
export interface Trial { file: string; sha256: string; bytes: number; quality: number | null; sampling: '4:4:4' | 'original'; accuracy: Accuracy; failures: string[] }
export interface Result { id: string; sourceBytes: number; width: number | null; height: number | null; pixelSha256: string | null;
  opaque: boolean | null; status: 'ready' | 'held'; reason: string | null; selected: string | null; trials: Trial[];
  notAttempted?: { quality: number; reason: 'higher-passing-choice'; selected: string }[] }
export interface Scope { version: 1; kind: 'web-delivery-prepared'; manifestPath: string; inputPin: string; manifest: Manifest;
  identities: { path: string; identity: string }[]; sourceTrees: { root: string; state: Snapshot }[]; policy: Policy; results: Result[] }
export interface Review { version: 1; kind: 'web-delivery-review'; prepared: string; scopePin: string; ids: string[] }
export interface Decision { id: string; candidateSha256: string | null; decision: 'accept' | 'reject' | 'hold'; fitted: boolean; native: boolean; rois: boolean; note: string }
export interface Decisions { version: 1; kind: 'web-delivery-decisions'; scopePin: string; reviewPin: string; examiner: string; acceptance: 'local-qa' | 'operator'; items: Decision[] }
export const scoreNumber = (n: Score): number => n === 'Infinity' ? Infinity : n;
export function chosen(result: Result): Trial | undefined { return result.trials.find(t => t.file === result.selected); }
export function workingBytes(pixels: number): number { return pixels * 256 + 96 * 1024 ** 2; }
export function geometry(width: number, height: number): void {
  integer(width, 1, LIMIT.side); integer(height, 1, LIMIT.side);
  need(width * height <= LIMIT.pixels && workingBytes(width * height) <= LIMIT.working, 'decoded-pixel-or-working-set-ceiling');
}
