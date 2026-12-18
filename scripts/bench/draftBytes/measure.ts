// Hand-run (in no gate): npx vite-node scripts/bench/draftBytes/measure.ts [label]
// Measures compressed staged-candidate storage bytes (via encodeStoredCandidate) at 2, 4 and 12 MP
// for both a smooth synthetic scene (typical) and the noisy synthetic photo from methodOutputs/measure.ts (worst case),
// and computes how many drafts fit in MAX_CANDIDATE_STORAGE_BYTES (4 GiB).
// Uses only pictures generated in code; writes numbers only to .tmp/bench/draftBytes/<label>.json.
import { existsSync, linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { localMethodCatalog, localMethodIdentity } from '@/lib/automation/generalImage/methodLocalCatalog';
import {
  LOCAL_METHOD_REVIEW_EDGE,
  localMethodReviewSize,
  runLocalMethod,
  type LocalMethodCandidate,
  type LocalMethodReceipt,
  type LocalMethodSource,
} from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { createMethodCandidateRecord, methodCandidateByteLength } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { encodeStoredCandidate } from '@/lib/automation/project/jobs/projectMethodCandidateCodec';
import type { ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import { drawScene, REFUSED } from '../../laneCheck/photoScenes.mjs';

const MAX_CANDIDATE_STORAGE_BYTES = 4 * 1024 ** 3; // matches MAX_CANDIDATE_STORAGE_BYTES in projectMethodStorage.ts
const PASS_BAR_4MP_MIN_COUNT = 1500;
const PASS_BAR_4MP_MAX_BYTES = Math.floor(MAX_CANDIDATE_STORAGE_BYTES / PASS_BAR_4MP_MIN_COUNT); // 2,863,311 bytes

const ACCOUNTING_SENTENCE =
  'Confirmed from projectMethodStorage.ts (lines 179, 345-355, 398-405) and projectMethodCandidateCodec.ts (lines 126-166): '
  + 'the shared 4 GiB limit (MAX_CANDIDATE_STORAGE_BYTES = 4,294,967,296 bytes) counts encoded.storedBytes, which is the sum of '
  + 'deflate-raw compressed byte lengths across the present pixel planes (source.rgba, mask, shadowAlpha, logo.rgba, preview.rgba, '
  + 'deferredRaster.cleanedRgba, nativePixels.foreground, nativePixels.alpha); JSON metadata is not counted. '
  + 'A review-draft (>640 px output) omits nativePixels and shadowAlpha and caps preview.rgba at 640 px longest edge, so it counts '
  + 'deflate-raw(source.rgba) + deflate-raw(mask) + deflate-raw(preview.rgba) (+ cleanedRgba/logo if used).';

const SIZES: ReadonlyArray<readonly [string, number, number]> = [
  ['2MP', 1600, 1200],
  ['4MP', 2400, 1700],
  ['12MP', 4000, 3000],
];

/** Exact noisy synthetic photo generator from scripts/bench/methodOutputs/measure.ts. */
function noisyPhoto(width: number, height: number, seed: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let s = seed;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const o = (y * width + x) * 4;
      const n = (s >> 16) & 7;
      data[o] = ((x >> 2) + (y >> 3) + n) & 255;
      data[o + 1] = ((y >> 2) + (x >> 4) + n) & 255;
      data[o + 2] = (((x + y) >> 3) + n) & 255;
      data[o + 3] = 255;
    }
  }
  return data;
}

/** Exact circular feathered mask from scripts/bench/methodOutputs/measure.ts. */
function noisyMask(width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.min(width, height) * 0.4;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const d = Math.hypot(x - cx, y - cy);
      mask[y * width + x] = d < r - 6 ? 255 : d > r + 6 ? 0 : Math.round(((r + 6 - d) / 12) * 255);
    }
  }
  return mask;
}

/** Places a smooth drawScene render of height `h` centered on a w x h studio white frame with matching subtle grain. */
function buildSmoothSceneCanvas(width: number, height: number): Uint8Array {
  const scale = height / 512;
  const drawn = drawScene('handle gap', 'white', scale);
  const out = new Uint8Array(width * height * 4);
  let seed = 17;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  for (let y = 0; y < height; y += 1) {
    const shade = 1 - 0.06 * (y / height);
    const bgVal = Math.round(254 * shade);
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const g = Math.round(rand() * 3);
      const v = Math.max(0, Math.min(255, bgVal + g));
      out[p] = v;
      out[p + 1] = v;
      out[p + 2] = v;
      out[p + 3] = 255;
    }
  }
  const offsetX = Math.floor((width - drawn.w) / 2);
  const offsetY = Math.floor((height - drawn.h) / 2);
  const copyW = Math.min(drawn.w, width - Math.max(0, offsetX));
  const copyH = Math.min(drawn.h, height - Math.max(0, offsetY));
  for (let y = 0; y < copyH; y += 1) {
    const dstY = Math.max(0, offsetY) + y;
    const srcStart = y * drawn.w * 4;
    const dstStart = (dstY * width + Math.max(0, offsetX)) * 4;
    out.set(drawn.d.subarray(srcStart, srcStart + copyW * 4), dstStart);
  }
  return out;
}

/** Same smooth scene without per-pixel synthetic sensor grain, to show how much sensor noise drives deflate size. */
function buildNoiseFreeSmoothCanvas(width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const cx = width * 0.5;
  const cy = height * 0.52;
  const rx = width * 0.24;
  const ry = height * 0.30;
  for (let y = 0; y < height; y += 1) {
    const bg = Math.max(230, Math.min(255, Math.round(254 - 12 * (y / height))));
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy < 1) {
        const t = Math.max(0, (x - (cx - rx)) / (2 * rx));
        const shade = 1 - 0.35 * (t ** 1.5);
        out[p] = Math.round(176 * shade);
        out[p + 1] = Math.round(96 * shade);
        out[p + 2] = Math.round(66 * shade);
      } else {
        out[p] = bg;
        out[p + 1] = bg;
        out[p + 2] = bg;
      }
      out[p + 3] = 255;
    }
  }
  return out;
}

async function buildLookForSize(width: number, height: number): Promise<GeneralImageMethodDefinition> {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6',
    name: 'E11 Draft Bytes Look',
    purpose: 'Synthetic draft storage measurement',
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
        width,
        height,
        background: '#ffffff',
        tone: { mode: 'preserve' },
        shadow: 'keep',
      },
      limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.21 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ],
      recipe: { id: 'e11', name: 'E11', description: 'E11', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ],
      onCheckFailure: 'needs-check',
      maxEnlargement: 1.5,
      whenTooSmall: 'keep-size',
    },
  };
}

function buildNoisyReviewDraftRecord(width: number, height: number): ProjectMethodCandidateRecord {
  const previewSize = localMethodReviewSize({ width, height });
  const candidate = {
    source: {
      width,
      height,
      rgba: noisyPhoto(width, height, 7),
      identity: `noisy-${width}x${height}`,
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb',
    },
    width,
    height,
    mask: noisyMask(width, height),
    transform: { scale: 1, translateX: 0, translateY: 0 },
    background: [255, 255, 255] as const,
    shadow: 'none' as const,
    shadowAlpha: null,
    effects: [],
    preview: {
      width: previewSize.width,
      height: previewSize.height,
      rgba: noisyPhoto(previewSize.width, previewSize.height, 11),
    },
    deferredRaster: {
      margin: 0.21,
      requiresSubject: true,
      maxMainPieces: 1,
    },
  } as unknown as LocalMethodCandidate;
  const receipt = { methodDigest: 'a'.repeat(64), failures: [], checks: [] } as unknown as LocalMethodReceipt;
  return {
    id: `method:e11:${width}x${height}`,
    jobId: 'e11',
    ordinal: 0,
    payloadDigest: 'b'.repeat(64),
    candidate,
    receipt,
    nativePixels: null,
  };
}

async function measureRecord(record: ProjectMethodCandidateRecord) {
  const rawBytes = methodCandidateByteLength(record);
  const encoded = await encodeStoredCandidate(record, { yieldBetweenSlices: false });
  const row = encoded.row;
  return {
    rawBytes,
    storedBytes: encoded.storedBytes,
    fitsIn4GiB: Math.floor(MAX_CANDIDATE_STORAGE_BYTES / encoded.storedBytes),
    exactFitRatio: Number((MAX_CANDIDATE_STORAGE_BYTES / encoded.storedBytes).toFixed(2)),
    planes: {
      source: row.candidate.source.rgba.deflateRaw.byteLength,
      mask: row.candidate.mask.deflateRaw.byteLength,
      preview: row.candidate.preview.rgba.deflateRaw.byteLength,
      shadowAlpha: row.candidate.shadowAlpha?.deflateRaw.byteLength ?? 0,
      cleaned: row.candidate.deferredRaster?.cleanedRgba?.deflateRaw.byteLength ?? 0,
      nativeForeground: row.nativePixels?.foreground.deflateRaw.byteLength ?? 0,
      nativeAlpha: row.nativePixels?.alpha.deflateRaw.byteLength ?? 0,
    },
  };
}

function parseLabel(argv: readonly string[]): string {
  const flag = argv.indexOf('--label');
  const label = flag >= 0 ? argv[flag + 1] ?? 'run' : argv[0] ?? 'run';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label) || label.includes('..') || REFUSED.test(label)) {
    console.error(`measure.ts: invalid label "${label}" (use letters, digits, dot, dash, underscore; no held-out names)`);
    process.exit(2);
  }
  return label;
}

function writeReceiptAtomic(outFile: string, payload: unknown): void {
  const resolved = resolve(outFile);
  if (REFUSED.test(outFile) || REFUSED.test(resolved)) {
    throw new Error(`measure.ts: refusing held-out output path "${outFile}"`);
  }
  if (existsSync(outFile)) {
    console.error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
    process.exit(2);
  }
  mkdirSync(join(outFile, '..'), { recursive: true });
  const tmpFile = `${outFile}.${process.pid}.tmp`;
  writeFileSync(tmpFile, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
  try { linkSync(tmpFile, outFile); } finally { unlinkSync(tmpFile); }
}

async function main(): Promise<void> {
  const label = parseLabel(process.argv.slice(2));
  const outFile = `.tmp/bench/draftBytes/${label}.json`;
  if (existsSync(outFile)) {
    console.error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
    process.exit(2);
  }

  const rows: Array<Record<string, unknown>> = [];
  const noiseFreeComparison: Array<Record<string, unknown>> = [];

  for (const [sizeLabel, w, h] of SIZES) {
    // 1. Typical: smooth drawScene staged through the real runLocalMethod('review') -> createMethodCandidateRecord -> encodeStoredCandidate pipeline.
    const smoothRgba = buildSmoothSceneCanvas(w, h);
    const look = await buildLookForSize(w, h);
    const source: LocalMethodSource = {
      width: w,
      height: h,
      rgba: smoothRgba,
      identity: `smooth-${sizeLabel}`,
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb',
    };
    const draft = await runLocalMethod(look, source, {}, undefined, undefined, 'review');
    if (draft.status !== 'review-draft') {
      throw new Error(`Expected review-draft for smooth ${sizeLabel}, got ${draft.status} (${draft.receipt.failures.join(', ')})`);
    }
    const smoothRecord = await createMethodCandidateRecord('e11', 0, draft, undefined, undefined, true);
    const smoothStats = await measureRecord(smoothRecord);
    rows.push({ size: sizeLabel, width: w, height: h, kind: 'typical-smooth-scene', stagedAs: draft.status, ...smoothStats });

    // 2. Worst case: noisy photo from methodOutputs/measure.ts packaged in the exact review-draft layout.
    const noisyRecord = buildNoisyReviewDraftRecord(w, h);
    const noisyStats = await measureRecord(noisyRecord);
    rows.push({ size: sizeLabel, width: w, height: h, kind: 'worst-case-noisy', stagedAs: 'review-draft-layout', ...noisyStats });

    // 3. Diagnostic: noise-free smooth scene (to separate sensor-grain entropy from flat studio pixels).
    const cleanRgba = buildNoiseFreeSmoothCanvas(w, h);
    const cleanDraft = await runLocalMethod(look, { ...source, rgba: cleanRgba, identity: `clean-${sizeLabel}` }, {}, undefined, undefined, 'review');
    if (cleanDraft.status === 'review-draft') {
      const cleanRecord = await createMethodCandidateRecord('e11-clean', 0, cleanDraft, undefined, undefined, true);
      const cleanStats = await measureRecord(cleanRecord);
      noiseFreeComparison.push({ size: sizeLabel, width: w, height: h, kind: 'noise-free-smooth', stagedAs: cleanDraft.status, ...cleanStats });
    }
  }

  const typical4MP = rows.find(r => r.size === '4MP' && r.kind === 'typical-smooth-scene')!;
  const pass = (typical4MP.fitsIn4GiB as number) >= PASS_BAR_4MP_MIN_COUNT
    && (typical4MP.storedBytes as number) <= PASS_BAR_4MP_MAX_BYTES;

  const receipt = {
    label,
    experiment: 'E11-draftBytes',
    maxCandidateStorageBytes: MAX_CANDIDATE_STORAGE_BYTES,
    reviewEdgePx: LOCAL_METHOD_REVIEW_EDGE,
    accountingConfirmed: ACCOUNTING_SENTENCE,
    bar: {
      targetCase: '4MP typical-smooth-scene',
      minFitsIn4GiB: PASS_BAR_4MP_MIN_COUNT,
      maxStoredBytes: PASS_BAR_4MP_MAX_BYTES,
    },
    pass,
    typical4MPStoredBytes: typical4MP.storedBytes,
    typical4MPFitsIn4GiB: typical4MP.fitsIn4GiB,
    rows,
    noiseFreeComparison,
  };

  writeReceiptAtomic(outFile, receipt);

  console.log(`E11 draftBytes [${label}] 4MP typical=${typical4MP.storedBytes} B -> ${typical4MP.fitsIn4GiB} drafts in 4 GiB (${pass ? 'PASS' : 'FAIL'}; bar >=${PASS_BAR_4MP_MIN_COUNT} drafts, <=${PASS_BAR_4MP_MAX_BYTES} B)`);
  console.log('size | kind                 | storedBytes | fitsIn4GiB | sourceB   | maskB   | previewB | rawBytes');
  for (const r of rows) {
    const pl = r.planes as { source: number; mask: number; preview: number };
    console.log(
      `${String(r.size).padEnd(4)} | ${String(r.kind).padEnd(20)} | ${String(r.storedBytes).padStart(11)} | ${String(r.fitsIn4GiB).padStart(10)} | `
      + `${String(pl.source).padStart(9)} | ${String(pl.mask).padStart(7)} | ${String(pl.preview).padStart(8)} | ${r.rawBytes}`,
    );
  }
  for (const r of noiseFreeComparison) {
    console.log(`  [diagnostic] ${r.size} ${r.kind}: ${r.storedBytes} B -> ${r.fitsIn4GiB} drafts in 4 GiB`);
  }
  console.log(`wrote ${outFile}`);
}

void main();
