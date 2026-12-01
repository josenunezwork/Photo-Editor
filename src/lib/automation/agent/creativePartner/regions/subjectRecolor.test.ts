import { describe, expect, it } from 'vitest';
import { prepareSubjectRecolor, readSubjectRecolor, readSubjectRecolorFollowUp } from './subjectRecolor';

it('reads a follow-up palette without asserting what on the photo it applies to', () => {
  const navy = readSubjectRecolor('recolour the product navy')!.destination;
  const adjustment = readSubjectRecolorFollowUp('a deeper, more saturated navy');
  expect(adjustment?.destination[0]).toBe(navy[0]);
  expect(adjustment?.destination[1]).toBeGreaterThan(navy[1]);
  expect(adjustment?.destination[2]).toBeLessThan(navy[2]);
  expect(adjustment?.destinationText).toBe('a deeper, more saturated navy');
  expect(readSubjectRecolorFollowUp('a lighter navy')?.destination[2]).toBeGreaterThan(navy[2]);
  expect(readSubjectRecolorFollowUp('navy instead')?.destination).toEqual(navy);
  expect(readSubjectRecolorFollowUp('blue')).toBeNull();
  expect(readSubjectRecolor('a deeper, more saturated navy')).toBeNull();
});

describe('subject recolour of a named part', () => {
  const signal = new AbortController().signal;
  const tan = [204, 183, 140, 255];
  // One solid product: every pixel is the same finish, so only a mark can tell the cap from the body.
  const sample = { width: 8, height: 8, data: new Uint8Array(Array.from({ length: 64 }, () => tan).flat()) };
  const whole = new Uint8Array(64).fill(255);

  it.each(['Recolor the cap dark green', 'recolour the lid red', 'Recolor the doors navy', 'Repaint the tan label blue'])(
    'reads %j as a part that needs a marked area', words => {
      expect(readSubjectRecolor(words)?.namesPart).toBe(true);
    });

  it.each(['Recolor the blue locker forest green', 'Recolor the red shoe green', 'Recolor the mailbox dark green', 'Recolor the product red'])(
    'reads %j as the whole product', words => {
      expect(readSubjectRecolor(words)?.namesPart).toBe(false);
    });

  it('does not spill a named part over the whole product without a mark, and recolours only the marked area', () => {
    const request = readSubjectRecolor('Make the cap dark green')!;
    expect(prepareSubjectRecolor(request, sample, whole, signal, false)).toBeNull();
    const cap = Uint8Array.from({ length: 64 }, (_, i) => i < 16 ? 255 : 0);
    const marked = prepareSubjectRecolor(request, sample, cap, signal, true)!;
    expect(marked.alpha8.slice(0, 16).every(value => value > 0)).toBe(true);
    expect(marked.alpha8.slice(16).every(value => value === 0)).toBe(true);
    const product = prepareSubjectRecolor(readSubjectRecolor('Recolor the mailbox dark green')!, sample, whole, signal, false)!;
    expect(product.alpha8.every(value => value > 0)).toBe(true);
  });
});
