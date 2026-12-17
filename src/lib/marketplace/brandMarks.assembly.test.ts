import { describe, expect, it } from 'vitest';
import { serializeBrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import {
  assembleBrandMarkSetFromSummaries,
  BRAND_MARK_PATCH,
  BRAND_MARK_RULES,
  brandMarkAssemblyTestHooks,
  deriveBrandMarkTemplateInk,
  summarizePhotoForBrandMarks,
  validateBrandMarkTemplatePatch,
  type BrandMarkCorner,
  type BrandMarkPhotoSummary,
  type BrandMarkRaster,
  type BrandMarkScaleAnchor,
  type BrandMarkSet,
  type BrandMarkTemplate,
} from './brandMarks';

const {
  sameProduct, shiftedAgreement, patchAgreement, patchAgreementForBox, median, compareBytes, channelDistance, learnRepeatedOverlays,
} = brandMarkAssemblyTestHooks;
const PW = BRAND_MARK_PATCH.width, PH = BRAND_MARK_PATCH.height;
type Candidate = BrandMarkPhotoSummary['candidates'][number] & { readonly photo: number };

/** The assembly as it stood before pn2-brandmark-assembly, copied verbatim apart from this name. */
function referenceAssemble(
  entries: readonly BrandMarkPhotoSummary[], options: { readonly minimumWitnesses?: number } = {},
): BrandMarkSet {
  const minimumWitnesses = Math.max(BRAND_MARK_RULES.minimumWitnesses, options.minimumWitnesses ?? BRAND_MARK_RULES.minimumWitnesses);
  const ordered = [...entries].sort((a, b) =>
    a.key.localeCompare(b.key)
    || (a.width - b.width)
    || (a.height - b.height)
    || compareBytes(a.fingerprint, b.fingerprint),
  );
  const fingerprints = ordered.map(entry => entry.fingerprint);
  // Count distinct products across the whole set so callers know when fewer than `minimumWitnesses` distinct photos were seen.
  const setParent = Int32Array.from({ length: fingerprints.length }, (_, i) => i);
  const findSet = (x: number): number => { while (setParent[x] !== x) { setParent[x] = setParent[setParent[x]!]!; x = setParent[x]!; } return x; };
  for (let i = 0; i < fingerprints.length; i++) {
    for (let j = i + 1; j < fingerprints.length; j++) {
      if (findSet(i) !== findSet(j) && sameProduct(fingerprints[i]!, fingerprints[j]!)) {
        setParent[findSet(j)] = findSet(i);
      }
    }
  }
  const distinctPhotos = new Set(Array.from({ length: fingerprints.length }, (_, i) => findSet(i))).size;
  if (entries.length < minimumWitnesses || distinctPhotos < minimumWitnesses) {
    return { templates: [], photos: entries.length, distinctPhotos };
  }
  const candidates: Candidate[] = [];
  ordered.forEach((entry, i) => {
    for (const c of entry.candidates) candidates.push({ ...c, photo: i });
  });
  const parent = Int32Array.from({ length: candidates.length }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (let i = 0; i < candidates.length; i++) for (let j = i + 1; j < candidates.length; j++) {
    if (find(i) === find(j) || candidates[i]!.corner !== candidates[j]!.corner) continue;
    const agreement = shiftedAgreement(candidates[i]!.patch, candidates[j]!.patch);
    if (agreement.correlation >= BRAND_MARK_RULES.learnCorrelation && agreement.difference <= BRAND_MARK_RULES.learnDifference) parent[find(j)] = find(i);
  }
  const groups = new Map<number, Candidate[]>();
  candidates.forEach((c, i) => { const root = find(i); groups.set(root, [...(groups.get(root) ?? []), c]); });
  const templates: BrandMarkTemplate[] = [];
  const countDistinctProducts = (items: readonly Candidate[]): number => {
    const prodParent = Int32Array.from({ length: items.length }, (_, i) => i);
    const findProd = (x: number): number => { while (prodParent[x] !== x) { prodParent[x] = prodParent[prodParent[x]!]!; x = prodParent[x]!; } return x; };
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        if (findProd(i) !== findProd(j) && sameProduct(fingerprints[items[i]!.photo]!, fingerprints[items[j]!.photo]!)) {
          prodParent[findProd(j)] = findProd(i);
        }
      }
    }
    return new Set(Array.from({ length: items.length }, (_, i) => findProd(i))).size;
  };
  const buildClusterTemplate = (
    items: readonly Candidate[],
    corner: BrandMarkCorner,
    witnesses: number,
    memberCount: number,
    scaleAnchors: readonly BrandMarkScaleAnchor[],
  ): BrandMarkTemplate | null => {
    // Align each member patch within ±1 px to the cluster medoid so 1-px crop jitter never smears the median.
    let medoid = items[0]!;
    if (items.length > 2) {
      let bestSum = -Infinity;
      for (const a of items) {
        let sum = 0;
        for (const b of items) sum += patchAgreement(a.patch, b.patch, 0, 0).correlation;
        if (sum > bestSum) { bestSum = sum; medoid = a; }
      }
    }
    const aligned = items.map(m => {
      const base = patchAgreement(medoid.patch, m.patch, 0, 0).correlation;
      let bestDx = 0, bestDy = 0, bestCorr = base;
      if (base < 0.96) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const c = patchAgreement(medoid.patch, m.patch, dx, dy).correlation;
            if (c > bestCorr + 0.015) { bestCorr = c; bestDx = dx; bestDy = dy; }
          }
        }
      }
      return { m, dx: bestDx, dy: bestDy };
    });
    const patchRgba = new Uint8Array(PW * PH * 4);
    for (let py = 0; py < PH; py++) {
      for (let px = 0; px < PW; px++) {
        const p = py * PW + px;
        for (let c = 0; c < 3; c++) {
          patchRgba[p * 4 + c] = Math.round(median(aligned.map(({ m, dx, dy }) => {
            const sx = px - dx, sy = py - dy;
            return sx >= 0 && sx < PW && sy >= 0 && sy < PH ? m.patch[(sy * PW + sx) * 4 + c]! : m.backdrop[c]!;
          })));
        }
      }
    }
    const derived = deriveBrandMarkTemplateInk(patchRgba);
    if (!derived.ok) return null;
    const patchInk = derived.derivedInk;
    for (let p = 0; p < PW * PH; p++) {
      if (!patchInk[p]) {
        patchRgba[p * 4 + 3] = 0;
        continue;
      }
      const difference = channelDistance(patchRgba, p * 4, derived.patchBg);
      patchRgba[p * 4 + 3] = Math.min(255, Math.max(1, Math.round((difference - 8) * 255 / 48)));
    }
    if (!validateBrandMarkTemplatePatch(patchRgba, patchInk).ok) return null;
    const best = items.reduce((a, b) => {
      const areaDiff = b.box.width * b.box.height - a.box.width * a.box.height;
      return areaDiff > 0 ? b : areaDiff < 0 ? a : b.photo < a.photo ? b : a;
    });
    const sample = best.sample!;
    return {
      id: '',
      corner,
      witnesses,
      members: memberCount,
      patchRgba,
      patchInk,
      scaleAnchors,
      sample: { width: sample.width, height: sample.height, rgba: sample.rgba.slice() },
    };
  };
  const itemResolutionScale = (m: Candidate) => Math.sqrt(m.box.width * m.box.height);
  const partitionScaleBands = (items: readonly Candidate[]): Candidate[][] => {
    const sorted = [...items].sort((a, b) => (itemResolutionScale(b) - itemResolutionScale(a)) || (a.photo - b.photo));
    const bands: Candidate[][] = [];
    for (const item of sorted) {
      const s = itemResolutionScale(item);
      const current = bands.at(-1);
      if (current && s >= itemResolutionScale(current[0]!) * 0.72) {
        current.push(item);
      } else {
        bands.push([item]);
      }
    }
    return bands;
  };
  const pickSharpestWitnessBand = (bands: readonly (readonly Candidate[])[]): { readonly items: readonly Candidate[]; readonly usedBands: number } => {
    for (let i = 0; i < bands.length; i++) {
      if (countDistinctProducts(bands[i]!) >= minimumWitnesses) {
        return { items: bands[i]!, usedBands: i + 1 };
      }
    }
    const merged: Candidate[] = [];
    for (let i = 0; i < bands.length; i++) {
      merged.push(...bands[i]!);
      if (countDistinctProducts(merged) >= minimumWitnesses) {
        return { items: merged, usedBands: i + 1 };
      }
    }
    return { items: merged, usedBands: bands.length };
  };
  const sampleAgreementWithTemplate = (templatePatchRgba: Uint8Array, m: Candidate): number => {
    if (!m.sample) return patchAgreement(templatePatchRgba, m.patch, 0, 0).correlation;
    return patchAgreementForBox(
      templatePatchRgba,
      m.sample,
      { x: 0, y: 0, width: m.sample.width, height: m.sample.height },
    ).correlation;
  };
  for (const members of groups.values()) {
    // Transitive connected components over `sameProduct` keep witness counting independent of member order.
    const distinctCount = countDistinctProducts(members);
    if (distinctCount < minimumWitnesses) continue;
    const clusters: { w: number[]; h: number[]; ix: number[]; iy: number[]; items: Candidate[] }[] = [];
    for (const m of members) {
      const hit = clusters.find(c => Math.abs(median(c.w) - m.widthFraction) <= 0.018 && Math.abs(median(c.h) - m.heightFraction) <= 0.012);
      if (hit) { hit.w.push(m.widthFraction); hit.h.push(m.heightFraction); hit.ix.push(m.insetXFraction); hit.iy.push(m.insetYFraction); hit.items.push(m); }
      else clusters.push({ w: [m.widthFraction], h: [m.heightFraction], ix: [m.insetXFraction], iy: [m.insetYFraction], items: [m] });
    }
    clusters.sort((a, b) => (b.items.length - a.items.length) || (median(b.w) - median(a.w)) || (median(b.h) - median(a.h)) || (median(a.ix) - median(b.ix)) || (median(a.iy) - median(b.iy)));
    const anchorOf = (items: readonly Candidate[]): BrandMarkScaleAnchor => ({
      widthFraction: median(items.map(m => m.widthFraction)),
      heightFraction: median(items.map(m => m.heightFraction)),
      insetXFraction: median(items.map(m => m.insetXFraction)),
      insetYFraction: median(items.map(m => m.insetYFraction)),
      count: items.length,
    });
    const allAnchors = clusters.map(c => anchorOf(c.items));
    // Never average across very different source resolutions (for example 320 px thumbnails mixed with 1000 px
    // photos): build the primary template from the sharpest resolution band that meets `minimumWitnesses`.
    const primaryBands = partitionScaleBands(clusters[0]!.items);
    const primaryPick = pickSharpestWitnessBand(primaryBands);
    const sharpAnchor = anchorOf(primaryPick.items);
    const sameAnchor = (a: BrandMarkScaleAnchor, b: BrandMarkScaleAnchor) =>
      Math.abs(a.widthFraction - b.widthFraction) <= 0.003
      && Math.abs(a.heightFraction - b.heightFraction) <= 0.003
      && Math.abs(a.insetXFraction - b.insetXFraction) <= 0.003
      && Math.abs(a.insetYFraction - b.insetYFraction) <= 0.003;
    const primaryAnchors = allAnchors.some(a => sameAnchor(a, sharpAnchor))
      ? allAnchors
      : [sharpAnchor, ...allAnchors];
    const primary = buildClusterTemplate(primaryPick.items, members[0]!.corner, distinctCount, members.length, primaryAnchors);
    if (!primary) continue;
    templates.push(primary);
    // If a lower-resolution band inside the primary fractional-size cluster still diverges from the sharp primary
    // template even after scale-matched comparison, keep a dedicated band template so small photos stay matched.
    for (let bi = primaryPick.usedBands; bi < primaryBands.length; bi++) {
      const band = primaryBands[bi]!;
      const bandWitnesses = countDistinctProducts(band);
      if (bandWitnesses < minimumWitnesses) continue;
      const medianAgree = median(band.map(m => sampleAgreementWithTemplate(primary.patchRgba, m)));
      if (medianAgree >= 0.92) continue;
      const sub = buildClusterTemplate(band, members[0]!.corner, bandWitnesses, band.length, [anchorOf(band)]);
      if (sub) templates.push(sub);
    }
    // When a secondary size/resolution tier has its own >= minimumWitnesses distinct products and its aspect or
    // resampling shifts relative to the primary tier, emit a dedicated template so adding high-res photos never
    // degrades matching on a smaller-resolution tier.
    for (let ci = 1; ci < clusters.length; ci++) {
      const cluster = clusters[ci]!;
      const clusterWitnesses = countDistinctProducts(cluster.items);
      if (clusterWitnesses < minimumWitnesses) continue;
      const medianAgree = median(cluster.items.map(m => sampleAgreementWithTemplate(primary.patchRgba, m)));
      if (medianAgree >= 0.94) continue;
      const clusterBands = partitionScaleBands(cluster.items);
      const clusterPick = pickSharpestWitnessBand(clusterBands);
      const sub = buildClusterTemplate(clusterPick.items, members[0]!.corner, clusterWitnesses, cluster.items.length, [allAnchors[ci]!]);
      if (sub) templates.push(sub);
    }
  }
  templates.sort((a, b) => (b.witnesses - a.witnesses) || (b.members - a.members) || a.corner.localeCompare(b.corner) || compareBytes(a.patchRgba, b.patchRgba));
  const namedTemplates = templates.map((t, i) => ({ ...t, id: `mark-${i + 1}-${t.corner}` }));
  const overlayTemplates = learnRepeatedOverlays(
    ordered.map(e => e.overlayGrid),
    fingerprints,
    namedTemplates,
    minimumWitnesses,
  );
  return {
    templates: namedTemplates,
    ...(overlayTemplates.length ? { overlayTemplates } : {}),
    photos: entries.length,
    distinctPhotos,
  };
}

/** Deterministic PRNG (mulberry32) so every case is reproducible from its seed. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CORNER_NAMES: readonly BrandMarkCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];

/** A plain product shot with an optional four-glyph corner mark; every pixel is generated here. */
function syntheticPhoto(
  width: number, height: number, product: number, corner: BrandMarkCorner | null, design: number,
): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const put = (x: number, y: number, c: readonly number[]) => {
    if (x >= 0 && y >= 0 && x < width && y < height) rgba.set([c[0]!, c[1]!, c[2]!, 255], (y * width + x) * 4);
  };
  const tone = [(product * 53) % 200, (product * 97) % 200, (product * 31) % 200];
  for (let y = Math.floor(height * 0.25); y < Math.floor(height * 0.7); y++) {
    for (let x = Math.floor(width * 0.3); x < Math.floor(width * 0.7); x++) put(x, y, tone);
  }
  if (corner) {
    const ink = design % 2 ? [150, 20, 30] : [20, 30, 120];
    const mw = Math.round(width * (design >= 2 ? 0.2 : 0.16)), mh = Math.round(mw * 0.3);
    const inset = Math.round(width * 0.03);
    const x0 = corner.endsWith('right') ? width - inset - mw : inset;
    const y0 = corner.startsWith('bottom') ? height - inset - mh : inset;
    const stroke = Math.max(2, Math.round(mh / 5));
    for (let k = 0; k < 4; k++) {
      const gx = x0 + Math.round(k * mw / 4), gw = Math.round(mw / 4) - 2;
      for (let y = y0; y < y0 + mh; y++) for (let x = gx; x < gx + gw; x++) {
        const on = x - gx < stroke || y - y0 < stroke || ((k + design) % 2 === 0 && y - y0 >= mh - stroke) || (k === 3 && x - gx >= gw - stroke);
        if (on) put(x, y, ink);
      }
    }
  }
  return { width, height, rgba };
}

/** Real summaries of synthetic photos: several sizes (so scale bands split), corners, two designs, and unmarked shots. */
const POOL: readonly BrandMarkPhotoSummary[] = (() => {
  const pool: BrandMarkPhotoSummary[] = [];
  const sizes = [[150, 150], [170, 160], [240, 240], [260, 250], [300, 280], [400, 380]] as const;
  let product = 1;
  for (const [w, h] of sizes) {
    for (const corner of [CORNER_NAMES[0]!, CORNER_NAMES[3]!]) {
      for (const design of [0, 1, 2]) pool.push(summarizePhotoForBrandMarks(syntheticPhoto(w, h, product++, corner, design)));
    }
    pool.push(summarizePhotoForBrandMarks(syntheticPhoto(w, h, product++, null, 0)));
  }
  return pool;
})();

const jitterBytes = (bytes: Uint8Array, radius: number, share: number, rand: () => number) => {
  const out = bytes.slice();
  if (radius <= 0) return out;
  for (let i = 0; i < out.length; i++) {
    if (rand() < share) out[i] = Math.max(0, Math.min(255, out[i]! + Math.round((rand() * 2 - 1) * radius)));
  }
  return out;
};

/** One seeded set of summaries: duplicated photos and patches, near-threshold product fingerprints, empty photos. */
function seededSummaries(seed: number): { readonly summaries: BrandMarkPhotoSummary[]; readonly minimumWitnesses?: number } {
  const rand = prng(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(rand() * items.length)]!;
  const count = seed % 10 === 0 ? 0 : Math.floor(rand() * (seed % 7 === 0 ? 28 : 14));
  const summaries: BrandMarkPhotoSummary[] = [];
  const productBases = Array.from({ length: 1 + Math.floor(rand() * 6) }, () => pick(POOL).fingerprint);
  for (let i = 0; i < count; i++) {
    if (summaries.length && rand() < 0.2) { summaries.push(pick(summaries)); continue; }
    const base = pick(POOL);
    const fingerprintRadius = pick([0, 0, 1, 3, 5, 7, 9, 30]);
    const fingerprint = jitterBytes(rand() < 0.6 ? pick(productBases) : base.fingerprint, fingerprintRadius, rand(), rand);
    const dropAll = rand() < 0.12;
    const candidates = dropAll ? [] : base.candidates.map(c => {
      const roll = rand();
      const corner = roll < 0.05 ? pick(CORNER_NAMES) : c.corner;
      const patch = roll < 0.55 ? c.patch : jitterBytes(c.patch, pick([2, 6, 20, 90]), pick([0.01, 0.1, 0.5]), rand);
      return { ...c, corner, patch };
    });
    const key = rand() < 0.05 && summaries.length ? pick(summaries).key : `${seed}-${i}-${Math.floor(rand() * 1e9).toString(16)}`;
    summaries.push({ ...base, key, fingerprint, candidates });
  }
  return { summaries, ...(seed % 5 === 3 ? { minimumWitnesses: 4 } : {}) };
}

const countCalls = (run: () => BrandMarkSet) => {
  const before = brandMarkAssemblyTestHooks.probe.patchAgreementCalls;
  const set = run();
  return { set, calls: brandMarkAssemblyTestHooks.probe.patchAgreementCalls - before };
};

describe('brand-mark set assembly', () => {
  it('serializes byte-identically to the previous assembly across 200 seeded cases', () => {
    let withTemplates = 0, withoutCandidates = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const { summaries, minimumWitnesses } = seededSummaries(seed);
      const options = minimumWitnesses === undefined ? {} : { minimumWitnesses };
      const expected = serializeBrandMarkSet(referenceAssemble(summaries, options));
      const actual = serializeBrandMarkSet(assembleBrandMarkSetFromSummaries(summaries, options));
      expect(actual, `seed ${seed}`).toBe(expected);
      if (JSON.parse(expected).templates?.length) withTemplates++;
      if (summaries.every(s => !s.candidates.length)) withoutCandidates++;
    }
    // The cases must reach template building, not only the early returns.
    expect(withTemplates).toBeGreaterThan(30);
    expect(withoutCandidates).toBeGreaterThan(10);
  });

  it('still merges marks whose colour gap sits exactly on the learn-difference limit', () => {
    // Same mark, uniformly brightened by exactly `learnDifference`: correlation 1, difference exactly at the limit, so
    // the old assembly merges all three. A plain border wider than every shift makes the mean-colour gap exactly the
    // limit at all shifts too, so a bound without its rounding margin would split the pair and leave no template.
    const base = POOL.find(s => s.candidates.length && s.candidates[0]!.corner === 'bottom-right')!;
    const soft = Uint8Array.from(base.candidates[0]!.patch, (v, i) => {
      const x = (i >> 2) % PW, y = Math.floor((i >> 2) / PW);
      const border = x < 3 || x >= PW - 3 || y < 2 || y >= PH - 2;
      return i % 4 === 3 ? v : border ? 193 : 40 + Math.round(v * 0.6);
    });
    const lift = BRAND_MARK_RULES.learnDifference;
    const brighter = Uint8Array.from(soft, (v, i) => (i % 4 === 3 ? v : v + lift));
    const summaries = [soft, brighter, brighter.slice()].map((patch, i) => ({
      ...base,
      key: `edge-${i}`,
      fingerprint: Uint8Array.from({ length: base.fingerprint.length }, (_, k) => (k * (i + 3) * 37) % 256),
      candidates: [{ ...base.candidates[0]!, patch }],
    }));
    const expected = referenceAssemble(summaries);
    expect(expected.templates.length).toBe(1);
    expect(serializeBrandMarkSet(assembleBrandMarkSetFromSummaries(summaries))).toBe(serializeBrandMarkSet(expected));
  });

  it('halves patch comparisons for 300 photos sharing one recurring mark', () => {
    const rand = prng(300);
    const stamped = POOL.filter(s => s.candidates.length && s.candidates[0]!.corner === 'bottom-right');
    const summaries: BrandMarkPhotoSummary[] = Array.from({ length: 300 }, (_, i) => {
      // Catalogue shots of one size carry the mark stamped identically, so their canonical patches are byte-identical;
      // every tenth photo was re-encoded and differs slightly.
      const base = stamped[i % stamped.length]!;
      const fingerprint = Uint8Array.from({ length: base.fingerprint.length }, () => Math.floor(rand() * 256));
      const candidates = base.candidates.map(c => (i % 10 === 9 ? { ...c, patch: jitterBytes(c.patch, 3, 0.05, rand) } : c));
      return { ...base, key: `photo-${String(i).padStart(3, '0')}`, fingerprint, candidates };
    });
    const old = countCalls(() => referenceAssemble(summaries));
    const now = countCalls(() => assembleBrandMarkSetFromSummaries(summaries));
    expect(serializeBrandMarkSet(now.set)).toBe(serializeBrandMarkSet(old.set));
    expect(old.set.templates.length).toBeGreaterThan(0);
    expect(now.calls).toBeLessThanOrEqual(old.calls / 2);
    // It counts comparisons, not time; the reference assembly alone takes ~10 s here and over 30 s on a CI runner.
  }, 120_000);
});
