import { describe, expect, it } from 'vitest';

import {
  MAX_RECORD_TEXT, RECORD_DIGEST_DOMAINS, isProjectKeyParts, isRecordCount, isRecordHash, isRecordNumber, isRecordText, isRecordTime,
  isRecordToken, recordDigest, type RecordDigestDomain,
} from './recordPrimitives';

describe('record validators', () => {
  it('accepts record text at its edges and refuses the first value outside', () => {
    expect(isRecordText('a')).toBe(true);
    expect(isRecordText('a'.repeat(MAX_RECORD_TEXT))).toBe(true);
    expect(isRecordText('a'.repeat(MAX_RECORD_TEXT + 1))).toBe(false);
    expect(isRecordText('')).toBe(false);
    expect(isRecordText('abc', 3)).toBe(true);
    expect(isRecordText('abcd', 3)).toBe(false);
    expect(isRecordText(1)).toBe(false);
  });

  it('accepts tokens and refuses the first value outside', () => {
    expect(isRecordToken('a')).toBe(true);
    expect(isRecordToken(`a${'b'.repeat(63)}`)).toBe(true);
    expect(isRecordToken(`a${'b'.repeat(64)}`)).toBe(false);
    expect(isRecordToken('a-1')).toBe(true);
    expect(isRecordToken('1a')).toBe(false);
    expect(isRecordToken('Aa')).toBe(false);
    expect(isRecordToken('')).toBe(false);
  });

  it('accepts 64 lower-case hex digits only', () => {
    expect(isRecordHash('a'.repeat(64))).toBe(true);
    expect(isRecordHash('a'.repeat(63))).toBe(false);
    expect(isRecordHash('a'.repeat(65))).toBe(false);
    expect(isRecordHash('A'.repeat(64))).toBe(false);
    expect(isRecordHash('g'.repeat(64))).toBe(false);
  });

  it('accepts counts from 0 to max and refuses the first value outside', () => {
    expect(isRecordCount(0)).toBe(true);
    expect(isRecordCount(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isRecordCount(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(isRecordCount(-1)).toBe(false);
    expect(isRecordCount(1.5)).toBe(false);
    expect(isRecordCount(5, 5)).toBe(true);
    expect(isRecordCount(6, 5)).toBe(false);
    expect(isRecordCount('1')).toBe(false);
  });

  it('accepts times of 0 or more and finite numbers', () => {
    expect(isRecordTime(0)).toBe(true);
    expect(isRecordTime(-1)).toBe(false);
    expect(isRecordTime(1.5)).toBe(false);
    expect(isRecordNumber(-1.5)).toBe(true);
    expect(isRecordNumber(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isRecordNumber(Number.NaN)).toBe(false);
  });

  it('accepts project key parts up to 256 code units', () => {
    expect(isProjectKeyParts('p'.repeat(256), 0)).toBe(true);
    expect(isProjectKeyParts('p'.repeat(257), 0)).toBe(false);
    expect(isProjectKeyParts('', 0)).toBe(false);
    expect(isProjectKeyParts('p', -1)).toBe(false);
  });
});

describe('recordDigest', () => {
  it('ignores key order', async () => {
    expect(await recordDigest('intent', { a: 1, b: [1, 2] })).toBe(await recordDigest('intent', { b: [1, 2], a: 1 }));
  });

  it('gives a different answer in each of the eight domains', async () => {
    const domains = Object.keys(RECORD_DIGEST_DOMAINS) as RecordDigestDomain[];
    expect(domains).toHaveLength(8);
    const digests = await Promise.all(domains.map(domain => recordDigest(domain, { same: true })));
    expect(new Set(digests).size).toBe(8);
  });

  it('throws on a value in which one object appears twice', async () => {
    const shared = { id: 'x' };
    await expect(recordDigest('intent', { a: shared, b: shared })).rejects.toThrow();
  });
});
