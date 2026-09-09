import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import {
  DOCUMENT_BYTE_ADMISSION_CEILING_BYTES,
  admitDocumentByteGrowth,
  admitPredictedDocumentByteGrowth,
  type DocumentByteAdmissionRefusalCode,
  type DocumentByteAdmissionVerdict,
} from './documentByteAdmission';
import { MAX_DOCUMENT_TABS_SESSION_BYTES, estimateDocumentRetainedBytes } from './documentTabs';

function singleLayerDocument(width: number, height: number): Document {
  const layer = createRasterLayer({ name: 'Pixels', width, height });

  return createDocument({ name: `Fixture ${width}x${height}`, width, height, layers: [layer] });
}

function refusalOf(verdict: DocumentByteAdmissionVerdict) {
  expect(verdict.admitted).toBe(false);

  if (verdict.admitted) {
    throw new Error('expected a refusal');
  }

  return verdict.refusal;
}

// 8 B/px RGBA16F: 16,384×16,384 = 2 GiB (over), 16,384×8,192 = exactly the
// 1 GiB session ceiling, 12,288×16,384 = 1.5 GiB (over, but a shrink from 2 GiB).
const OVER_CEILING = singleLayerDocument(16384, 16384);
const AT_CEILING = singleLayerDocument(16384, 8192);
const OVER_BUT_SMALLER = singleLayerDocument(12288, 16384);
const SMALL = singleLayerDocument(100, 100);

describe('admitDocumentByteGrowth', () => {
  it('admits geometry from predicted bytes and includes newly retained history at the ceiling', () => {
    const input = {
      beforeDocument: SMALL,
      predictedAfterRetainedBytes: DOCUMENT_BYTE_ADMISSION_CEILING_BYTES - 16,
      historyBytes: 8,
      additionalCommandHistoryBytes: 8,
    };
    expect(admitPredictedDocumentByteGrowth(input)).toEqual({ admitted: true });
    const refusal = refusalOf(admitPredictedDocumentByteGrowth({ ...input, additionalCommandHistoryBytes: 9 }));
    expect(refusal.code).toBe('document-bytes-over-ceiling');
    expect(refusal.predictedBytes).toBe(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES + 1);
  });

  it('compares total retained growth for an already oversized document', () => {
    const input = {
      beforeDocument: OVER_CEILING,
      predictedAfterRetainedBytes: estimateDocumentRetainedBytes(OVER_CEILING) - 8,
      historyBytes: 0,
      additionalCommandHistoryBytes: 8,
    };
    expect(admitPredictedDocumentByteGrowth(input)).toEqual({ admitted: true });
    expect(refusalOf(admitPredictedDocumentByteGrowth({ ...input, additionalCommandHistoryBytes: 9 })).code)
      .toBe('document-bytes-over-ceiling');
  });

  it('refuses invalid predictions and command retention before resource allocation', () => {
    const input = { beforeDocument: SMALL, predictedAfterRetainedBytes: 8, historyBytes: 0, additionalCommandHistoryBytes: 0 };
    for (const invalid of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(refusalOf(admitPredictedDocumentByteGrowth({ ...input, predictedAfterRetainedBytes: invalid })).code)
        .toBe('document-bytes-not-estimable');
      expect(refusalOf(admitPredictedDocumentByteGrowth({ ...input, additionalCommandHistoryBytes: invalid })).code)
        .toBe('document-bytes-not-estimable');
    }
  });

  it('derives its ceiling from the session constant by identity, not a new number', () => {
    expect(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES).toBe(MAX_DOCUMENT_TABS_SESSION_BYTES);
    expect(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES).toBe(1024 * 1024 * 1024);
  });

  it('refuses growth past the ceiling with a coded, size-naming refusal', () => {
    const verdict = admitDocumentByteGrowth({ beforeDocument: SMALL, afterDocument: OVER_CEILING, historyBytes: 0 });
    const refusal = refusalOf(verdict);

    expect(refusal.code).toBe('document-bytes-over-ceiling');
    expect(refusal.predictedBytes).toBe(16384 * 16384 * 8);
    expect(refusal.ceilingBytes).toBe(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);
    expect(refusal.message).toContain('2048 MB');
    expect(refusal.message).toContain('1024 MB');
    expect(refusal.message).toContain('in-session safety limit');
  });

  it('refuses a New Document (null before-document) past the ceiling and admits a small one', () => {
    expect(refusalOf(
      admitDocumentByteGrowth({ beforeDocument: null, afterDocument: OVER_CEILING, historyBytes: 0 }),
    ).code).toBe('document-bytes-over-ceiling');
    expect(admitDocumentByteGrowth({ beforeDocument: null, afterDocument: SMALL, historyBytes: 0 })).toEqual({ admitted: true });
  });

  it('always admits a shrink, even when the document stays above the ceiling', () => {
    expect(estimateDocumentRetainedBytes(OVER_BUT_SMALLER)).toBeGreaterThan(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);
    expect(admitDocumentByteGrowth({
      beforeDocument: OVER_CEILING,
      afterDocument: OVER_BUT_SMALLER,
      historyBytes: 0,
    })).toEqual({ admitted: true });
  });

  it('admits equal bytes regardless of how far over the ceiling the session already is', () => {
    expect(admitDocumentByteGrowth({
      beforeDocument: OVER_CEILING,
      afterDocument: OVER_CEILING,
      historyBytes: 5 * 1024 * 1024 * 1024,
    })).toEqual({ admitted: true });
  });

  it('admits exactly at the ceiling and refuses one step past it', () => {
    expect(estimateDocumentRetainedBytes(AT_CEILING)).toBe(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);
    expect(admitDocumentByteGrowth({ beforeDocument: SMALL, afterDocument: AT_CEILING, historyBytes: 0 })).toEqual({ admitted: true });
    expect(refusalOf(
      admitDocumentByteGrowth({ beforeDocument: SMALL, afterDocument: AT_CEILING, historyBytes: 8 }),
    ).code).toBe('document-bytes-over-ceiling');
  });

  it('refuses when the estimator clamps to MAX_SAFE_INTEGER instead of comparing fictions', () => {
    const unrepresentable = singleLayerDocument(2 ** 26, 2 ** 26);
    expect(estimateDocumentRetainedBytes(unrepresentable)).toBe(Number.MAX_SAFE_INTEGER);

    const asAfter = refusalOf(admitDocumentByteGrowth({ beforeDocument: SMALL, afterDocument: unrepresentable, historyBytes: 0 }));
    expect(asAfter.code).toBe('document-bytes-not-estimable');
    expect(asAfter.predictedBytes).toBe(0);

    const asBefore = refusalOf(admitDocumentByteGrowth({ beforeDocument: unrepresentable, afterDocument: SMALL, historyBytes: 0 }));
    expect(asBefore.code).toBe('document-bytes-not-estimable');
  });

  it('refuses non-safe-integer history bytes fail-closed', () => {
    for (const historyBytes of [Number.NaN, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.POSITIVE_INFINITY]) {
      expect(refusalOf(
        admitDocumentByteGrowth({ beforeDocument: SMALL, afterDocument: SMALL, historyBytes }),
      ).code).toBe('document-bytes-not-estimable');
    }
  });

  it('carries complete toast-ready copy for every refusal code', () => {
    const byCode = new Map<DocumentByteAdmissionRefusalCode, string>([
      [
        'document-bytes-over-ceiling',
        refusalOf(admitDocumentByteGrowth({ beforeDocument: SMALL, afterDocument: OVER_CEILING, historyBytes: 0 })).message,
      ],
      [
        'document-bytes-not-estimable',
        refusalOf(admitDocumentByteGrowth({ beforeDocument: SMALL, afterDocument: SMALL, historyBytes: Number.NaN })).message,
      ],
    ]);

    const codes: DocumentByteAdmissionRefusalCode[] = ['document-bytes-over-ceiling', 'document-bytes-not-estimable'];

    for (const code of codes) {
      const message = byCode.get(code);
      expect(message, `copy for ${code}`).toBeTruthy();
      expect(message?.endsWith('.'), `copy for ${code} is a complete sentence`).toBe(true);
    }
  });
});
