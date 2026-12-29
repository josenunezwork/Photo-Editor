import { describe, expect, it, vi } from 'vitest';
import {
  assessProjectMethodCandidateKeepSize,
  createMethodCandidateRecord,
  methodCandidateByteLength,
  methodCandidatePayloadDigest,
  validateMethodCandidate,
} from './projectMethodCandidate';
import * as snapshots from '@/lib/library/projectDocuments';
import {
  adoptEncodedCandidate, COMPACT_CANDIDATE_ENCODING, decodeStoredCandidate, encodedCandidateTransfers, encodeStoredCandidate,
  rememberEncodedCandidate, takeEncodedCandidate, type CompactStoredCandidate,
} from './projectMethodCandidateCodec';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource } from './projectMethodTypes';

type Candidate = ProjectMethodCandidateRecord['candidate'];

function noisy(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i += 1) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x & 255; }
  return out;
}

interface Options { readonly shadow?: boolean; readonly logo?: boolean; readonly cleaned?: boolean; readonly native?: boolean; readonly flat?: boolean }

/** Synthetic record with every optional plane switchable; the background is flat and the subject square is noise. */
function syntheticRecord(width: number, height: number, options: Options = {}): ProjectMethodCandidateRecord {
  const pixels = width * height;
  const rgba = new Uint8Array(pixels * 4).fill(240);
  const mask = new Uint8Array(pixels);
  if (!options.flat) {
    const noise = noisy(pixels, 7);
    for (let y = height >> 2; y < (3 * height) >> 2; y += 1) {
      for (let x = width >> 2; x < (3 * width) >> 2; x += 1) {
        const i = y * width + x;
        mask[i] = 255;
        rgba.set([noise[i]!, noise[(i + 1) % pixels]!, noise[(i + 2) % pixels]!, 255], i * 4);
      }
    }
  }
  const alpha = new Float32Array(pixels);
  for (let i = 0; i < pixels; i += 1) alpha[i] = mask[i]! / 255;
  const candidate: Candidate = {
    source: { width, height, rgba, identity: 'photo-a', revision: 'r1', decoder: 'png', orientation: 1, profile: 'srgb' },
    width, height, mask,
    transform: { scale: 1, x: 0, y: 0 } as unknown as Candidate['transform'],
    background: [255, 255, 255], shadow: options.shadow ? 'keep' : 'none',
    shadowAlpha: options.shadow ? new Uint8Array(pixels).fill(3) : null,
    effects: [],
    ...(options.logo ? { logo: { width: 4, height: 2, rgba: noisy(32, 11), box: { x: 1, y: 1, width: 4, height: 2 } } } : {}),
    preview: { width: 8, height: 8, rgba: noisy(256, 5) },
    ...(options.cleaned ? { deferredRaster: { cleanedRgba: rgba.slice(), margin: 0.05, requiresSubject: true, maxMainPieces: 1 } } : {}),
  };
  return {
    id: 'method:job:0', jobId: 'job', ordinal: 0, candidate,
    nativePixels: options.native ? { foreground: rgba.slice(), alpha } : null,
    receipt: { pixelDigest: 'a'.repeat(64), checks: [], failures: [] } as unknown as ProjectMethodCandidateRecord['receipt'],
    payloadDigest: 'b'.repeat(64),
  };
}

const VARIANTS: readonly Options[] = [
  {},
  { shadow: true, logo: true, native: true },
  { cleaned: true },
  { shadow: true, logo: true, cleaned: true, native: true },
];

/** Structured clone stands in for the IndexedDB write and read. */
const throughStore = (row: unknown) => structuredClone(row);

describe('compact candidate rows', () => {
  for (const options of VARIANTS) {
    it(`round-trips every plane and the payload digest (${JSON.stringify(options)})`, async () => {
      const record = syntheticRecord(64, 48, options);
      const { row, storedBytes } = await encodeStoredCandidate(record);
      expect(row.encoding).toBe(COMPACT_CANDIDATE_ENCODING);
      expect(row.id).toBe(record.id);
      expect(row.payloadDigest).toBe(record.payloadDigest);
      expect(storedBytes).toBeGreaterThan(0);
      const decoded = await decodeStoredCandidate(throughStore(row));
      expect(decoded).not.toBeNull();
      expect(decoded).toEqual(record);
      expect(decoded!.candidate.source.rgba).toBeInstanceOf(Uint8Array);
      expect(decoded!.candidate.mask).toBeInstanceOf(Uint8Array);
      if (options.native) expect(decoded!.nativePixels!.alpha).toBeInstanceOf(Float32Array);
      expect(Boolean(decoded!.candidate.logo)).toBe(Boolean(options.logo));
      expect(decoded!.candidate.deferredRaster?.cleanedRgba !== undefined).toBe(Boolean(options.cleaned));
      expect(await methodCandidatePayloadDigest(decoded!.candidate, decoded!.receipt, decoded!.nativePixels))
        .toBe(await methodCandidatePayloadDigest(record.candidate, record.receipt, record.nativePixels));
    });
  }

  it('reads a row in the original raw shape as itself', async () => {
    const legacy = syntheticRecord(16, 16, { native: true });
    expect(await decodeStoredCandidate(legacy)).toBe(legacy);
  });

  it('stores a flat-background 1 MP record in under a third of its raw bytes', async () => {
    const record = syntheticRecord(1000, 1000, { native: true, flat: true });
    const raw = methodCandidateByteLength(record);
    const { storedBytes } = await encodeStoredCandidate(record);
    expect(raw).toBeGreaterThan(12_000_000);
    expect(storedBytes * 3).toBeLessThan(raw);
  });

  it('refuses a corrupt, short or long plane and an unknown encoding without throwing', async () => {
    const { row } = await encodeStoredCandidate(syntheticRecord(64, 48, { native: true }));
    const corrupt = throughStore(row) as { candidate: { mask: { deflateRaw: Uint8Array } } };
    corrupt.candidate.mask.deflateRaw = noisy(corrupt.candidate.mask.deflateRaw.length, 3);
    expect(await decodeStoredCandidate(corrupt)).toBeNull();
    for (const delta of [1, -1]) {
      const wrongLength = throughStore(row) as CompactStoredCandidate & { candidate: { mask: { byteLength: number } } };
      wrongLength.candidate.mask.byteLength += delta;
      expect(await decodeStoredCandidate(wrongLength)).toBeNull();
    }
    const longAlpha = throughStore(row) as CompactStoredCandidate & { nativePixels: { alpha: { byteLength: number } } };
    longAlpha.nativePixels.alpha.byteLength += 4;
    expect(await decodeStoredCandidate(longAlpha)).toBeNull();
    expect(await decodeStoredCandidate({ ...row, encoding: 'compact-v9' })).toBeNull();
  });

  it('gives the same payload digest whether or not validated plane digests are passed in', async () => {
    const record = syntheticRecord(32, 32, { logo: true, native: true });
    const { sha256Bytes } = await import('@/lib/automation/core/digest');
    const c = record.candidate;
    expect(await methodCandidatePayloadDigest(c, record.receipt, record.nativePixels, undefined, undefined, {
      preview: await sha256Bytes(c.preview.rgba), mask: await sha256Bytes(c.mask), logo: await sha256Bytes(c.logo!.rgba),
    })).toBe(await methodCandidatePayloadDigest(c, record.receipt, record.nativePixels));
  });

  it('round-trips a plane several feed chunks long and keeps the byte accounting', async () => {
    // 1280 x 1024 gives a 5 MiB source plane, five 1 MiB feed chunks.
    const record = syntheticRecord(1280, 1024);
    expect(record.candidate.source.rgba.byteLength).toBe(5 * 1024 * 1024);
    const { row, storedBytes } = await encodeStoredCandidate(record);
    expect(row.candidate.source.rgba.byteLength).toBe(5 * 1024 * 1024);
    expect(storedBytes).toBeGreaterThan(0);
    const back = await decodeStoredCandidate(throughStore(row));
    expect(back).not.toBeNull();
    expect(Buffer.compare(back!.candidate.source.rgba, record.candidate.source.rgba)).toBe(0);
    expect(Buffer.compare(back!.candidate.mask, record.candidate.mask)).toBe(0);
  });

  it('refuses a plane whose recorded length is absurd or beyond its dimensions without allocating', async () => {
    const { row } = await encodeStoredCandidate(syntheticRecord(16, 16));
    const absurd = throughStore(row) as CompactStoredCandidate & { candidate: { source: { rgba: { byteLength: number } } } };
    absurd.candidate.source.rgba.byteLength = 2 ** 40;
    expect(await decodeStoredCandidate(absurd)).toBeNull();
    const oversize = throughStore(row) as CompactStoredCandidate & { candidate: { mask: { byteLength: number } } };
    oversize.candidate.mask.byteLength = 16 * 16 + 1;
    expect(await decodeStoredCandidate(oversize)).toBeNull();
  });

  it('adopts a worker-encoded row for the same record as exactly the row local compression writes', async () => {
    for (const options of VARIANTS) {
      const record = syntheticRecord(32, 24, options);
      // The worker's row crosses a structured clone, as the postMessage reply does.
      const fromWorker = throughStore(await encodeStoredCandidate(record));
      const adopted = adoptEncodedCandidate(record, fromWorker);
      const local = await encodeStoredCandidate(record);
      expect(adopted).toEqual(local);
      expect(await decodeStoredCandidate(throughStore(adopted!.row))).toEqual(record);
    }
  });

  it('refuses a worker-encoded row for another candidate or with any plane out of place', async () => {
    const record = syntheticRecord(32, 24, { shadow: true, logo: true, native: true });
    const encoded = await encodeStoredCandidate(record);
    const changed = (edit: (copy: { row: Record<string, unknown> & CompactStoredCandidate }) => void) => {
      const copy = throughStore(encoded) as { row: Record<string, unknown> & CompactStoredCandidate };
      edit(copy);
      return adoptEncodedCandidate(record, copy);
    };
    expect(changed(() => undefined)).not.toBeNull();
    expect(changed(c => { (c.row as { id: string }).id = 'method:job:1'; })).toBeNull();
    expect(changed(c => { (c.row as { jobId: string }).jobId = 'other'; })).toBeNull();
    expect(changed(c => { (c.row as { ordinal: number }).ordinal = 1; })).toBeNull();
    expect(changed(c => { (c.row as { payloadDigest: string }).payloadDigest = 'c'.repeat(64); })).toBeNull();
    expect(changed(c => { (c.row as { encoding: string }).encoding = 'compact-v9'; })).toBeNull();
    expect(changed(c => { (c.row.candidate.mask as { byteLength: number }).byteLength += 1; })).toBeNull();
    expect(changed(c => { (c.row.nativePixels!.alpha as { byteLength: number }).byteLength -= 4; })).toBeNull();
    expect(changed(c => { (c.row.candidate as { shadowAlpha: unknown }).shadowAlpha = null; })).toBeNull();
    expect(changed(c => { (c.row.candidate.preview.rgba as { deflateRaw: unknown }).deflateRaw = [1, 2]; })).toBeNull();
    expect(adoptEncodedCandidate(syntheticRecord(32, 24, { shadow: true, logo: true }), encoded)).toBeNull();
    expect(adoptEncodedCandidate(record, null)).toBeNull();
    expect(adoptEncodedCandidate(record, { row: null })).toBeNull();
  });

  it('hands a remembered row to the first take for that exact record only', async () => {
    const record = syntheticRecord(16, 16);
    const encoded = await encodeStoredCandidate(record);
    rememberEncodedCandidate(record, encoded);
    expect(takeEncodedCandidate(structuredClone(record))).toBeUndefined();
    expect(takeEncodedCandidate(record)).toBe(encoded);
    expect(takeEncodedCandidate(record)).toBeUndefined();
  });

  it('lists every compressed plane buffer of a worker-encoded row for transfer', async () => {
    const { row } = await encodeStoredCandidate(syntheticRecord(16, 16, { shadow: true, logo: true, cleaned: true, native: true }));
    expect(encodedCandidateTransfers({ row, storedBytes: 0 })).toHaveLength(8);
    const plain = await encodeStoredCandidate(syntheticRecord(16, 16));
    expect(encodedCandidateTransfers(plain)).toHaveLength(3);
  });
});

describe('projectMethodCandidate.packedMutation', () => {
  describe('a candidate record is checked against its current bytes', () => {
    it('a pixel flipped after the record was created is refused', async () => {
      const s = await methodJobTestSetup();
      const plan = s.submission.plan;
      const target = plan.projectMethod!.targets[0]!;
      const prepared = await prepareProjectMethodItem({ source: s.sources[0]!, expected: projectMethodSource(target),
        definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined,
        reviewDraft: plan.projectMethod!.reviewDrafts });
      if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
      const head = projectMethodTargetHead(target);
      const record = await createMethodCandidateRecord('method-job', 0, structuredClone(prepared.result), undefined, head, true);
      expect(await validateMethodCandidate(plan, record)).toBe(true);
      record.candidate.source.rgba[0] ^= 1;
      expect(await validateMethodCandidate(plan, record)).toBe(false);
    });

    it('refuses a draft whose kept editable document exceeds the device snapshot ceiling, and reports the working size', async () => {
      // 24 MP photo at 4919 px and 50 MP photo at 8192 x 6144 fail on web (640 MiB) with working size named, pass on 16 GB+ Mac.
      const draft24 = {
        width: 4919, height: 4919, source: { width: 4919, height: 4919 }, shadow: 'keep' as const, effects: [],
      };
      const web24 = assessProjectMethodCandidateKeepSize(draft24, { deviceMemoryBytes: null });
      expect(web24.fits).toBe(false);
      expect(web24.size).not.toBeNull();
      expect(web24.size!.width).toBeLessThan(4919);
      expect(web24.message).toContain(`${web24.size!.width} px`);
      expect(assessProjectMethodCandidateKeepSize(draft24, { deviceMemoryBytes: 16 * 1024 ** 3 }).fits).toBe(true);

      const draft50 = {
        width: 8192, height: 6144, source: { width: 8192, height: 6144 }, shadow: 'keep' as const, effects: [],
      };
      const web50 = assessProjectMethodCandidateKeepSize(draft50, { deviceMemoryBytes: null });
      expect(web50.fits).toBe(false);
      expect(web50.size).not.toBeNull();
      expect(web50.message).toContain(`${web50.size!.width} × ${web50.size!.height} px`);
      expect(assessProjectMethodCandidateKeepSize(draft50, { deviceMemoryBytes: 16 * 1024 ** 3 }).fits).toBe(true);

      // End-to-end validateMethodCandidate: an unkeepable draft is never validated as ready on web, even with valid digests.
      const s = await methodJobTestSetup();
      const plan = s.submission.plan;
      const target = plan.projectMethod!.targets[0]!;
      const prepared = await prepareProjectMethodItem({ source: s.sources[0]!, expected: projectMethodSource(target),
        definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined,
        reviewDraft: plan.projectMethod!.reviewDrafts });
      if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
      const head = projectMethodTargetHead(target);
      const record = await createMethodCandidateRecord('method-job', 0, structuredClone(prepared.result), undefined, head, true);
      const overWeb = vi.spyOn(snapshots, 'estimateProjectSnapshotBytes').mockReturnValue(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES + 1);
      try {
        expect(await validateMethodCandidate(plan, record, { deviceMemoryBytes: null })).toBe(false);
        expect(await validateMethodCandidate(plan, record, { deviceMemoryBytes: 16 * 1024 ** 3 })).toBe(true);
      } finally {
        overWeb.mockRestore();
      }
    });
  });
});
