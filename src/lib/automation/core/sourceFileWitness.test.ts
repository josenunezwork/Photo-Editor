import { describe, expect, it } from 'vitest';

import {
  captureSourceFileContentWitness,
  isSourceFileContentWitness,
  isSourceFileWitness,
  sourceFileContentWitnessMatches,
  sourceFileContentWitnessesEqual,
} from './sourceFileWitness';

describe('source file content witnesses', () => {
  it('binds identical bytes with metadata and a lowercase SHA-256 digest only', async () => {
    const file = new File(['same bytes'], 'original.png', { lastModified: 42, type: 'image/png' });
    const witness = await captureSourceFileContentWitness(file);

    expect(witness).toMatchObject({ kind: 'file-content-v2', byteLength: 10, lastModified: 42 });
    expect(witness.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await sourceFileContentWitnessMatches(new File(['same bytes'], 'renamed.png', { lastModified: 42 }), witness)).toBe(true);
    expect(JSON.stringify(witness)).not.toContain('same bytes');
    expect(JSON.stringify(witness)).not.toContain('original.png');
  });

  it('rejects a same-size, same-mtime replacement with different bytes', async () => {
    const witness = await captureSourceFileContentWitness(new File(['aaaa'], 'original.png', { lastModified: 7 }));
    expect(await sourceFileContentWitnessMatches(new File(['bbbb'], 'replacement.png', { lastModified: 7 }), witness)).toBe(false);
  });

  it('compares already-captured witnesses without reading the source again', async () => {
    const original = await captureSourceFileContentWitness(new File(['same'], 'original.png', { lastModified: 7 }));
    const replacement = await captureSourceFileContentWitness(new File(['same'], 'replacement.png', { lastModified: 7 }));
    const changed = await captureSourceFileContentWitness(new File(['diff'], 'replacement.png', { lastModified: 7 }));

    expect(sourceFileContentWitnessesEqual(replacement, original)).toBe(true);
    expect(sourceFileContentWitnessesEqual(changed, original)).toBe(false);
  });

  it('accepts only the closed v2 shape and keeps v1 readable for compatibility', () => {
    expect(isSourceFileContentWitness({ kind: 'file-content-v2', byteLength: 4, lastModified: 7, sha256: 'a'.repeat(64) })).toBe(true);
    expect(isSourceFileContentWitness({ kind: 'file-content-v2', byteLength: 4, lastModified: 7, sha256: 'A'.repeat(64) })).toBe(false);
    expect(isSourceFileContentWitness({ kind: 'file-content-v2', byteLength: 4, lastModified: 7, sha256: 'a'.repeat(64), extra: true })).toBe(false);
    expect(isSourceFileWitness({ kind: 'file-metadata-v1', byteLength: 4, lastModified: 7 })).toBe(true);
  });
});
