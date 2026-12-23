import { describe, expect, it } from 'vitest';
import { parseArgs } from './args';
import { canonical, imageId, parseListings, planImages, selectImages, shouldResume } from './identity';
import { parseSpec, QC_RULES } from './spec';

export const exampleSpec = {
  version: 1, background: '#ffffff', sizes: [{ name: 'shop', width: 256, height: 256 }], format: 'png', quality: 95,
  framing: { rule: 'centre', margin: 0.075 }, mark: null, filename: '{sku}-{n}-{slug}.{ext}', blockingQc: ['segmentation', 'drift'],
};
const listings = (count: number) => parseListings({ listings: Array.from({ length: count }, (_, i) => ({ id: 'sku-' + i, sku: 'same sku', title: 'Same title', pageUrl: 'https://example.invalid/' + i,
  arbitraryMetadata: { keep: true }, images: [{ path: `inputs/${i}.png` }, { path: `inputs/${i}-b.png` }] })) });

describe('closed shop presentation', () => {
  it('accepts an explicit short-edge mark policy and keeps the legacy policy in pixels', () => {
    const pixels = { file: 'mark.png', anchor: 'bottom-right', inset: 12, opacity: 75 };
    const relative = { file: 'mark.png', anchor: 'bottom-right', opacity: 75,
      mode: 'relative', widthFraction: 0.2, insetFraction: 0.04, minHeightPx: 10 };
    expect(parseSpec({ ...exampleSpec, mark: pixels }).mark).toEqual(pixels);
    expect(parseSpec({ ...exampleSpec, mark: relative }).mark).toEqual(relative);
    expect(() => parseSpec({ ...exampleSpec, mark: { ...relative, inset: 12 } })).toThrow('spec.mark.inset');
    expect(() => parseSpec({ ...exampleSpec, mark: { ...relative, widthFraction: 0 } })).toThrow('spec.mark.widthFraction');
    expect(() => parseSpec({ ...exampleSpec, mark: { ...relative, insetFraction: 1 } })).toThrow('spec.mark.insetFraction');
    expect(() => parseSpec({ ...exampleSpec, mark: { ...relative, minHeightPx: 2.5 } })).toThrow('spec.mark.minHeightPx');
  });

  it('requires an approved role and view and a valid line on the per-size framing path', () => {
    const baseline = { fraction: 0.9, role: 'product', view: 'front' };
    const optIn = { ...exampleSpec, framing: { ...exampleSpec.framing, baseline } };
    const stages = { separation: 'editor', tone: 'none' };
    expect(parseSpec({ ...optIn, stages }).framing.baseline).toEqual(baseline);
    expect(() => parseSpec(optIn)).toThrow('requires editor separation');
    expect(() => parseSpec({ ...optIn, stages, framing: { ...optIn.framing, baseline: { fraction: 0.9, role: 'product' } } })).toThrow('baseline.view');
    expect(() => parseSpec({ ...optIn, stages, framing: { ...optIn.framing, baseline: { ...baseline, fraction: 0 } } })).toThrow('baseline.fraction');
  });
  it('admits explicit supported policy and rejects misspellings with field paths', () => {
    expect(parseSpec(exampleSpec).stages).toEqual({ separation: 'marketplace-cpu', tone: 'none' });
    expect(() => parseSpec({ ...exampleSpec, backgroud: '#ffffff' })).toThrow('spec.backgroud');
    expect(() => parseSpec({ ...exampleSpec, framing: { rule: 'groundline', margin: 0.1 } })).toThrow('framing.rule');
    expect(() => parseSpec({ ...exampleSpec, background: '#000000' })).toThrow('background');
    expect(parseSpec({
      ...exampleSpec,
      background: '#F4F6F8',
      shadow: 'rebuild',
      stages: { separation: 'editor', tone: 'match' },
    })).toMatchObject({
      background: '#f4f6f8',
      shadow: 'rebuild',
      stages: { separation: 'editor', tone: 'match' },
    });
    expect(() => parseSpec({ ...exampleSpec, shadow: 'floating' })).toThrow('spec.shadow');
    expect(() => parseSpec({ ...exampleSpec, quality: 101 })).toThrow('quality');
    expect(() => parseSpec({ ...exampleSpec, blockingQc: ['made-up'] })).toThrow('blockingQc');
    expect(QC_RULES).toContain('debris');
    expect(parseSpec(exampleSpec)).not.toHaveProperty('maxEnlargement');
    const editor = { ...exampleSpec, stages: { separation: 'editor', tone: 'none' } };
    expect(parseSpec({ ...editor, maxEnlargement: 1.5 }).maxEnlargement).toBe(1.5);
    expect(() => parseSpec({ ...editor, maxEnlargement: 0.5 })).toThrow('spec.maxEnlargement');
    expect(() => parseSpec({ ...exampleSpec, stages: { separation: 'marketplace-cpu', tone: 'none' }, maxEnlargement: 1.5 })).toThrow('requires stages.separation');
    expect(parseSpec({ ...exampleSpec, blockingQc: [...QC_RULES] }).blockingQc).toEqual(QC_RULES);
    expect(() => parseSpec({ ...exampleSpec, sizes: [{ name: 'shop', width: 4000, height: 4000 }] })).toThrow('8 MP');
    expect(() => parseSpec({ ...exampleSpec, sizes: [{ name: 'shop', width: 4096, height: 1024 }] })).toThrow('intermediate square');
    expect(() => parseSpec({ ...exampleSpec, mark: { file: 'mark.png', anchor: 'centre', inset: 0, opacity: 75 } })).toThrow('anchor');
  });
  it('closes filename tokens and does not admit path traversal', () => {
    expect(() => parseSpec({ ...exampleSpec, filename: '../{sku}.png' })).toThrow('filename');
    expect(() => parseSpec({ ...exampleSpec, filename: '{secret}.png' })).toThrow('filename');
  });
  it('binds approved crop anchors to original bytes and a named editor output', () => {
    const digest = 'a'.repeat(64);
    const anchor = { reference: 'shop', sourceX: 0.43, sourceY: 0.56, outputX: 0.39, outputY: 0.55, scale: 0.5, allowPadding: false };
    const spec = {
      ...exampleSpec,
      sizes: [...exampleSpec.sizes, { name: 'portrait', width: 180, height: 256 }],
      stages: { separation: 'editor', tone: 'none' },
      framing: { ...exampleSpec.framing, approvedCropAnchors: { [digest]: anchor } },
    };
    expect(parseSpec(spec).framing).toEqual(spec.framing);
    expect(() => parseSpec({ ...spec, stages: undefined })).toThrow('editor');
    expect(() => parseSpec({ ...spec, framing: { ...spec.framing, approvedCropAnchors: { wrong: anchor } } })).toThrow('SHA-256');
    expect(() => parseSpec({ ...spec, framing: { ...spec.framing, approvedCropAnchors: { [digest]: { ...anchor, reference: 'absent' } } } })).toThrow('reference');
  });
});

describe('listing continuity and selection', () => {
  it('preserves all listing facts, image order, collision-safe filenames and stable ids for 500 listings', () => {
    const input = listings(500), spec = parseSpec(exampleSpec), planned = planImages(input, spec);
    expect(planned).toHaveLength(1000);
    expect(new Set(planned.flatMap(row => row.filenames)).size).toBe(1000);
    expect(planned[0]!.listing.arbitraryMetadata).toEqual({ keep: true });
    expect(planned.slice(0, 2).map(row => row.index)).toEqual([0, 1]);
    const reversed = planImages([...input].reverse(), spec);
    expect(reversed.find(row => row.id === planned[0]!.id)?.filenames).toEqual(planned[0]!.filenames);
    expect(imageId('one', { path: 'a.png' })).toBe(imageId('one', { path: 'a.png' }));
    expect(imageId('one', { path: 'a.png', id: 'front' })).toBe(imageId('one', { path: 'renamed.png', id: 'front' }));
    expect(imageId('one', { path: 'a.png' })).not.toBe(imageId('two', { path: 'a.png' }));
    expect(canonical({ z: 1, a: 2 })).toBe(canonical({ a: 2, z: 1 }));
    const sizes = [{ name: 'same_name', width: 128, height: 128 }, { name: 'same-name', width: 128, height: 128 }];
    expect(new Set(planImages(listings(1), { ...spec, filename: 'item.png', sizes }).flatMap(row => row.filenames)).size).toBe(4);
  });
  it('keeps each listing together across disjoint stable shards and validates only', () => {
    const planned = planImages(listings(500), parseSpec(exampleSpec));
    const shards = [1, 2, 3].map(index => selectImages(planned, { only: [], shard: { index, count: 3 } }));
    expect(new Set(shards.flat().map(row => row.id)).size).toBe(planned.length);
    for (const shard of shards) expect(shard.length % 2).toBe(0);
    expect(selectImages(planned, { only: ['sku-1'], shard: null }).map(row => row.index)).toEqual([0, 1]);
    expect(() => selectImages(planned, { only: ['missing'], shard: null })).toThrow('unknown listing');
  });
  it('reuses unchanged candidates, retries errors and lets --only force a fresh attempt', () => {
    const identity = { fingerprint: 'same', renderFingerprint: 'render' };
    const previous = { ...identity, complete: true, status: 'prepared' };
    const legacy = { fingerprint: 'same', complete: true, status: 'prepared' };
    expect(shouldResume(true, [], 'a', identity, previous, true)).toBe(true);
    expect(shouldResume(true, ['a'], 'a', identity, previous, true)).toBe(false);
    expect(shouldResume(true, [], 'a', identity, { ...previous, renderFingerprint: 'changed' }, true)).toBe(false);
    expect(shouldResume(true, [], 'a', identity, { ...previous, complete: false }, true)).toBe(false);
    expect(shouldResume(true, [], 'a', identity, { ...previous, fingerprint: 'old', status: 'held' }, true)).toBe(true);
    expect(shouldResume(true, [], 'a', identity, { ...previous, status: 'error' }, true)).toBe(false);
    expect(shouldResume(true, [], 'a', identity, legacy, true)).toBe(true);
    expect(shouldResume(true, [], 'a', identity, legacy, false)).toBe(false);
    expect(shouldResume(true, [], 'a', { ...identity, fingerprint: 'changed' }, legacy, true)).toBe(false);
    expect(() => parseListings({ listings: [{ id: 'a', title: 'a', images: [{ path: '../secret' }] }] })).toThrow('relative asset');
    expect(() => parseListings({ listings: [{ id: 'a', title: 'a', images: [{ path: 'a.png' }, { path: 'a.png' }] }] })).toThrow('duplicate image');
    expect(() => parseListings({ listings: [{ id: 'a', title: 'a', images: [{ path: 'folder/a.png' }, { path: 'folder\\a.png' }] }] })).toThrow('forward slashes');
  });
  it('requires explicit local-only and report-and-continue and parses selective retries', () => {
    const args = ['--listings', 'l.json', '--assets', 'assets', '--spec', 's.json', '--out', 'out', '--local-only', '--on-error', 'report-and-continue'];
    expect(parseArgs([...args, '--only', 'a', 'b', '--shard', '1/2', '--resume']).only).toEqual(['a', 'b']);
    expect(parseArgs(args).toneScope).toBe('product-groups');
    expect(parseArgs([...args, '--tone-scope=whole-set']).toneScope).toBe('whole-set');
    expect(() => parseArgs([...args, '--tone-scope=unknown'])).toThrow('Unknown');
    expect(() => parseArgs(args.filter(arg => arg !== '--local-only'))).toThrow('--local-only');
    expect(() => parseArgs([...args, '--live'])).toThrow('Unknown');
    expect(() => parseArgs([...args, '--shard', '3/2'])).toThrow('i/n');
  });
});
