/**
 * The embedded ICC profile is a CPU payload the document owns for its whole
 * life, admitted at up to `MAX_EMBEDDED_ICC_PROFILE_BYTES` (16 MiB) per
 * document by the format parsers. Until this round neither the tab-capture gate
 * nor the status-bar estimate counted a byte of it, so a full tab strip could
 * hold 24 x 16 MiB = 384 MiB outside the 1 GiB live-session arithmetic that
 * advertises itself as the memory guard.
 *
 * These are *permitted payload ceilings*, not measured RSS. The point is not
 * the headline number but that a conservative gate must not omit a buffer the
 * thing it is gating owns.
 */
import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { makeRasterLayer } from '@/test/factories';
import { MAX_EMBEDDED_ICC_PROFILE_BYTES, embeddedColorProfileRetainedBytes } from '@/lib/image/colorProfile';
import { estimateDocumentMemoryBytes } from './documentStats';
import { admitDocumentByteGrowth } from './documentByteAdmission';
import {
  MAX_DOCUMENT_TABS,
  MAX_DOCUMENT_TABS_SESSION_BYTES,
  estimateDocumentRetainedBytes,
} from './documentTabs';

function docWith(profile: Uint8Array | null): Document {
  const base = createDocument({
    name: 'Profiled',
    width: 8,
    height: 8,
    layers: [makeRasterLayer({ id: 'layer-1', name: 'Pixels', width: 8, height: 8 })],
  });

  // Assigned rather than passed to `createDocument`, which copies with
  // `.slice()`. A test that only ever went through the copying constructor
  // could not tell a view charge from a buffer charge apart.
  return { ...base, embeddedColorProfile: profile };
}

const PIXEL_BYTES = 8 * 8 * 8;

describe('embedded ICC profile accounting', () => {
  it('adds the profile to the tab-capture estimate', () => {
    const profile = new Uint8Array(4096);

    expect(estimateDocumentRetainedBytes(docWith(null))).toBe(PIXEL_BYTES);
    expect(estimateDocumentRetainedBytes(docWith(profile))).toBe(PIXEL_BYTES + 4096);
  });

  it('adds the profile to the status-bar estimate', () => {
    const profile = new Uint8Array(4096);

    expect(estimateDocumentMemoryBytes(docWith(null))).toBe(PIXEL_BYTES);
    expect(estimateDocumentMemoryBytes(docWith(profile))).toBe(PIXEL_BYTES + 4096);
  });

  it('charges the retained allocation, not the view length', () => {
    // A Uint8Array pins its whole ArrayBuffer. fflate's PNG iCCP inflate
    // produces exactly this shape: a short view over a 16 MiB sentinel buffer.
    const backing = new ArrayBuffer(1024 * 1024);
    const window = new Uint8Array(backing, 512, 64);

    expect(window.byteLength).toBe(64);
    expect(embeddedColorProfileRetainedBytes(window)).toBe(1024 * 1024);
    expect(estimateDocumentRetainedBytes(docWith(window))).toBe(PIXEL_BYTES + 1024 * 1024);
  });

  it('charges a resizable buffer at what it may grow to', () => {
    // `Reflect.construct` because the ES2022 lib has no resizable-buffer
    // constructor signature; the runtime does. Matches `Selection.memory.test.ts`.
    const growable = Reflect.construct(ArrayBuffer, [64, { maxByteLength: 4096 }]) as ArrayBuffer;

    expect(embeddedColorProfileRetainedBytes(new Uint8Array(growable))).toBe(4096);
  });

  it('reports nothing for a document without an embedded profile', () => {
    expect(embeddedColorProfileRetainedBytes(null)).toBe(0);
    expect(embeddedColorProfileRetainedBytes(undefined)).toBe(0);
  });

  it('keeps a full tab strip of maximum profiles inside the session gate as a visible cost', () => {
    // The ceiling the gate could not see before: 384 MiB, 37.5% of it.
    const uncountedCeiling = MAX_EMBEDDED_ICC_PROFILE_BYTES * MAX_DOCUMENT_TABS;

    expect(uncountedCeiling).toBe(384 * 1024 * 1024);
    expect(uncountedCeiling).toBeLessThan(MAX_DOCUMENT_TABS_SESSION_BYTES);
  });

  it('leaves the growth-only admission delta unchanged, since a gesture never grows the profile', () => {
    const profile = new Uint8Array(1024 * 1024);
    const before = docWith(profile);
    const after: Document = {
      ...before,
      layers: [...before.layers, makeRasterLayer({ id: 'layer-2', name: 'Added', width: 8, height: 8 })],
    };

    expect(estimateDocumentRetainedBytes(after) - estimateDocumentRetainedBytes(before)).toBe(PIXEL_BYTES);
    expect(admitDocumentByteGrowth({ beforeDocument: before, afterDocument: after, historyBytes: 0 }))
      .toEqual({ admitted: true });
  });
});
