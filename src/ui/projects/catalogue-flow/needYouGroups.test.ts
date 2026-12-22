import { describe, expect, it } from 'vitest';
import { CONTEXT_HOLD_REASONS } from '@/lib/automation/project/context/contextTypes';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { classifyNeedCheckRow } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { NEED_YOU_COPY, NEED_YOU_REASON_COPY } from './needYouCopy';
import {
  groupNeedYouPhotos, NEED_YOU_SHOWN_REASONS, NEED_YOU_THUMBS, needYouShownGroups, needYouThumbs, needYouUsesLines, resolveNeedYouReason,
  type NeedYouHeldPhoto, type NeedYouPhotoRef,
} from './needYouGroups';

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

  it('returns an empty list when no photos are held', () => {
    expect(groupNeedYouPhotos([])).toEqual([]);
  });

  it('names the same group as the board model for every closed hold token', () => {
    // Tokens both answer `other-check` for: no named group fits yet, so "Needs a look" is the honest answer.
    const bothOtherCheck: Readonly<Record<string, string>> = {
      'local-object-model-unavailable': 'the on-device model is missing, not something the photo shows',
      'local-segmenter-unavailable': 'the on-device cutout model is missing, not something the photo shows',
      'invalid-margin-marks': 'the saved margin marks are unusable, a Look problem not a photo problem',
      'native-tone-node-unavailable': 'a tone step could not run on this device',
      'product-body-altered': 'the result changed the product itself, which only a look can judge',
      'reference-profile-required': 'the Look has no reference profile to match',
      'shadow-policy-conflict': 'the Look shadow settings contradict each other',
      'method-check-failed': 'a general check failed without saying which',
      'duplicate-helper': 'the saved method is malformed',
      'editing-plan-incomplete': 'the saved method is malformed',
      'invalid-baseline': 'the saved method is malformed',
      'invalid-local-method': 'the saved method is malformed',
      'local-capability-mismatch': 'the saved method does not match this build',
      'parameter-out-of-range': 'the saved method is malformed',
      'unknown-parameter': 'the saved method is malformed',
      'unsupported-fixed-step': 'the saved method is malformed',
      'failed-checks': 'a prepare skip that names no single cause',
      unknown: 'by definition unnamed',
    };
    const disagreements: string[] = [];
    for (const token of CONTEXT_HOLD_REASONS) {
      const row: ProjectMethodResultRow = {
        ordinal: 0, documentRefId: 'a', state: 'needs-check', reason: 'Needs check', failure: { failures: [token] },
      };
      const expected = classifyNeedCheckRow(row);
      const actual = resolveNeedYouReason(token);
      if (expected === 'other-check' && actual === 'other-check') {
        expect(bothOtherCheck[token], token).toBeTruthy();
      } else if (actual !== expected) {
        disagreements.push(`${token}: model ${expected}, mapper ${actual}`);
      } else {
        expect(bothOtherCheck[token], `${token} is named now, drop it from the list`).toBeUndefined();
      }
    }
    // The mapper and the board model name one group for every token, logo-residual and stale-source included.
    expect(disagreements).toEqual([]);
    expect(resolveNeedYouReason('logo-residual')).toBe('logo-check');
    expect(resolveNeedYouReason('stale-source')).toBe('source-changed');
  });

  it('says "1 needs you" for one photo and "N need you" for more', () => {
    expect(NEED_YOU_COPY.heading(1)).toBe('1 needs you');
    expect(NEED_YOU_COPY.heading(2)).toBe('2 need you');
  });
});

describe('need-you lines', () => {
  const NINE = ['tone-check', 'would-enlarge', 'overlay-text', 'busy-background', 'cropped-at-edge', 'logo-check', 'person-or-animal',
    'multiple-products', 'low-contrast'] as const;
  const groupsOf = (sizes: readonly number[]) => groupNeedYouPhotos(sizes.flatMap((size, group) =>
    Array.from({ length: size }, (_, index) => ({ ref: ref(`${NINE[group]!}-${index}`), reason: NINE[group]!, ordinal: group * 10 + index }))));

  it('uses lines only when some reason has two or more photos', () => {
    expect(needYouUsesLines([])).toBe(false);
    expect(needYouUsesLines(groupsOf([1, 1, 1]))).toBe(false);
    expect(needYouUsesLines(groupsOf([1, 2, 1]))).toBe(true);
  });

  it('shows three reasons of nine with six more, every reason when asked for all, and folds nothing at three', () => {
    const nine = groupsOf([2, 2, 2, 2, 2, 2, 2, 2, 2]);
    expect(NEED_YOU_SHOWN_REASONS).toBe(3);
    const folded = needYouShownGroups(nine, false);
    expect(folded.shown.map(group => group.reason)).toEqual(NINE.slice(0, 3));
    expect(folded.more).toBe(6);
    expect(needYouShownGroups(nine, true)).toEqual({ shown: nine, more: 0 });
    expect(needYouShownGroups(nine.slice(0, 3), false)).toEqual({ shown: nine.slice(0, 3), more: 0 });
    expect(needYouShownGroups(nine.slice(0, 4), false).more).toBe(1);
  });

  it('draws at most six thumbnails and counts every photo it does not draw, giving the +n a seat of its own', () => {
    expect(NEED_YOU_THUMBS).toBe(6);
    // Not measured yet: the cap alone.
    expect(needYouThumbs(4, null)).toEqual({ thumbs: 4, more: 0 });
    expect(needYouThumbs(6, null)).toEqual({ thumbs: 6, more: 0 });
    expect(needYouThumbs(7, null)).toEqual({ thumbs: 6, more: 1 });
    expect(needYouThumbs(40, 12)).toEqual({ thumbs: 6, more: 34 });
    // A narrow line: thumbnails go first, and the count never comes up short.
    expect(needYouThumbs(4, 3)).toEqual({ thumbs: 2, more: 2 });
    expect(needYouThumbs(7, 6)).toEqual({ thumbs: 5, more: 2 });
    expect(needYouThumbs(3, 3)).toEqual({ thumbs: 3, more: 0 });
    expect(needYouThumbs(3, 1)).toEqual({ thumbs: 0, more: 0 });
    expect(needYouThumbs(1, 1)).toEqual({ thumbs: 1, more: 0 });
    expect(needYouThumbs(5, 0)).toEqual({ thumbs: 0, more: 0 });
  });
});
