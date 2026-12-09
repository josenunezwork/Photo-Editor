import { describe, expect, it } from 'vitest';
import { shortenName } from '@/lib/shell/copyFormat';
import { shortenCardNames } from './projectMethodCardNames';

const MAX = 36;
const bank = (n: number) => `storefront-locker-bank-${n}-front-view-final.jpg`;

describe('shortenCardNames', () => {
  it('keeps the part that tells long sibling names apart', () => {
    const names = [100, 101, 102].map(bank);
    const short = shortenCardNames(names, MAX);
    expect(new Set(short).size).toBe(3);
    expect(short[0]).toBe('storefront-locke…100…-view-final.jpg');
    expect(short[1]).toContain('101');
    for (const name of short) expect(name.length).toBeLessThanOrEqual(MAX);
  });

  it('leaves names that fit, or that shorten to distinct forms, as shortenName gives them', () => {
    const names = ['mailbox-1.jpg', 'a-very-long-photo-name-that-is-unique-one.jpg', bank(7)];
    expect(shortenCardNames(names, MAX)).toEqual(names.map(name => shortenName(name, MAX)));
  });

  it('shortens identical names the same way rather than inventing a difference', () => {
    expect(shortenCardNames([bank(5), bank(5)], MAX)).toEqual([shortenName(bank(5), MAX), shortenName(bank(5), MAX)]);
  });
});
