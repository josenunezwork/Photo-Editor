import { describe, expect, it } from 'vitest';
import { HOLD_GLYPH_FAMILIES } from '@/ui/projects/projectHoldGlyphs';
import { NEED_YOU_COPY, NEED_YOU_REASON_COPY } from './needYouCopy';
import { groupNeedYouPhotos, resolveNeedYouReason, type NeedYouHeldPhoto, type NeedYouPhotoRef } from './needYouGroups';

const ref = (id: string): NeedYouPhotoRef => ({ id });
const wordCount = (label: string) => label.trim().split(/\s+/).filter(Boolean).length;

describe('needYouGroups', () => {
  it('groups eight held photos with three reasons into three groups, largest first, preserving run order inside', () => {
    const held: NeedYouHeldPhoto<NeedYouPhotoRef>[] = [
      { ref: ref('p0'), reason: 'overlay-text', ordinal: 0 },
      { ref: ref('p1'), reason: 'cropped-at-edge', ordinal: 1 },
      { ref: ref('p2'), reason: 'busy-background', ordinal: 2 },
      { ref: ref('p3'), reason: 'cropped-at-edge', ordinal: 3 },
      { ref: ref('p4'), reason: 'busy-background', ordinal: 4 },
      { ref: ref('p5'), reason: 'cropped-at-edge', ordinal: 5 },
      { ref: ref('p6'), reason: 'busy-background', ordinal: 6 },
      { ref: ref('p7'), reason: 'cropped-at-edge', ordinal: 7 },
    ];

    const groups = groupNeedYouPhotos(held);
    expect(groups).toHaveLength(3);

    expect(groups[0]).toEqual({
      reason: 'cropped-at-edge',
      label: NEED_YOU_REASON_COPY['cropped-at-edge'].label,
      glyph: 'edge',
      refs: [ref('p1'), ref('p3'), ref('p5'), ref('p7')],
    });
    expect(groups[1]).toEqual({
      reason: 'busy-background',
      label: NEED_YOU_REASON_COPY['busy-background'].label,
      glyph: 'outline',
      refs: [ref('p2'), ref('p4'), ref('p6')],
    });
    expect(groups[2]).toEqual({
      reason: 'overlay-text',
      label: NEED_YOU_REASON_COPY['overlay-text'].label,
      glyph: 'text',
      refs: [ref('p0')],
    });
  });

  it('orders photos inside a group by run ordinal even when items arrive out of order, and breaks size ties by earliest run order', () => {
    const held: NeedYouHeldPhoto<NeedYouPhotoRef>[] = [
      { ref: ref('late-a'), reason: 'would-enlarge', ordinal: 10 },
      { ref: ref('early-b'), reason: 'person-or-animal', ordinal: 2 },
      { ref: ref('early-a'), reason: 'would-enlarge', ordinal: 5 },
      { ref: ref('late-b'), reason: 'person-or-animal', ordinal: 8 },
    ];

    const groups = groupNeedYouPhotos(held);
    expect(groups.map(group => group.reason)).toEqual(['person-or-animal', 'would-enlarge']);
    expect(groups[0]!.refs.map(photo => photo.id)).toEqual(['early-b', 'late-b']);
    expect(groups[1]!.refs.map(photo => photo.id)).toEqual(['early-a', 'late-a']);
  });

  it('gives an unknown or missing reason a plain fallback label of at most four words', () => {
    const groups = groupNeedYouPhotos([
      { ref: ref('u1'), reason: 'brand-new-internal-reason-code' },
      { ref: ref('u2'), reason: '' },
      { ref: ref('u3'), reason: null },
    ]);

    expect(groups).toHaveLength(1);
    const [fallback] = groups;
    expect(fallback!.reason).toBe('other-check');
    expect(fallback!.label).toBe(NEED_YOU_COPY.fallbackReason);
    expect(fallback!.label).not.toContain('brand-new-internal-reason-code');
    expect(wordCount(fallback!.label)).toBeGreaterThanOrEqual(1);
    expect(wordCount(fallback!.label)).toBeLessThanOrEqual(4);
    expect(fallback!.glyph).toBe('changed');
    expect(fallback!.refs.map(photo => photo.id)).toEqual(['u1', 'u2', 'u3']);
  });

  it('normalises raw run failure tokens into their canonical groups', () => {
    expect(resolveNeedYouReason('cropped-at-source-frame')).toBe('cropped-at-edge');
    expect(resolveNeedYouReason('source-enlargement-required')).toBe('would-enlarge');
    expect(resolveNeedYouReason('not-separated; low-contrast')).toBe('low-contrast');
    expect(resolveNeedYouReason('background-residual:outside-method-threshold')).toBe('background-check');
    expect(resolveNeedYouReason('capability-verdict:No glare')).toBe('capability-held');
    expect(resolveNeedYouReason('totally-unknown')).toBe('other-check');
  });

  it('keeps every reason label at most four words and paired with a shared hold glyph', () => {
    for (const [kind, entry] of Object.entries(NEED_YOU_REASON_COPY)) {
      const words = wordCount(entry.label);
      expect(words, `${kind}: "${entry.label}"`).toBeGreaterThanOrEqual(1);
      expect(words, `${kind}: "${entry.label}"`).toBeLessThanOrEqual(4);
      expect(HOLD_GLYPH_FAMILIES, kind).toContain(entry.glyph);
    }
  });

  it('returns an empty list when no photos are held', () => {
    expect(groupNeedYouPhotos([])).toEqual([]);
  });
});
