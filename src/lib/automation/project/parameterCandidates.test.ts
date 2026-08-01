import { describe, expect, it } from "vitest";

import {
  PARAMETER_CANDIDATE_MAX_TOTAL_BYTES,
  parseAdvisoryParameterCandidateRanking,
  parseParameterCandidateRequestV1,
  readParameterCandidatePreviewBytes,
  renderParameterCandidates,
  revokeParameterCandidateSelection,
  selectParameterCandidate,
  type ParameterCandidateDocumentIdentity,
} from "./parameterCandidates";

function fixture() {
  const document = {};
  let currentDocument: object | null = document;
  let current: ParameterCandidateDocumentIdentity | null = {
    id: "document-1",
    revision: 4,
    generation: 2,
  };
  let branches = 0;
  let restores = 0;
  const request = parseParameterCandidateRequestV1({
    kind: "parameter-candidate-request",
    version: 1,
    operation: "tone-adjustment",
    parameter: "exposure",
    values: [-1, 0, 1],
  })!;
  return {
    binding: {
      document,
      identity: current,
      readCurrentDocument: () => currentDocument,
      readCurrentIdentity: () => current,
    },
    branches: () => branches,
    restores: () => restores,
    request,
    setCurrent: (value: ParameterCandidateDocumentIdentity | null) => { current = value; },
    setCurrentDocument: (value: object | null) => { currentDocument = value; },
    withRevertedDocumentState: async <T>(callback: () => Promise<T>) => {
      branches += 1;
      try {
        return await callback();
      } finally {
        restores += 1;
      }
    },
  };
}

function image(value: number, byteLength = 10) {
  return {
    bytes: new Uint8Array(byteLength).fill(value + 2),
    height: 64,
    mimeType: "image/webp" as const,
    width: 64,
  };
}

describe("parameter candidate contact sheets", () => {
  it("renders bounded isolated variants and binds each digest to the exact source identity", async () => {
    const subject = fixture();
    const result = await renderParameterCandidates({
      binding: subject.binding,
      request: subject.request,
      withRevertedDocumentState: subject.withRevertedDocumentState,
      renderPreview: async ({ value, maxEdge }) => {
        expect(maxEdge).toBe(512);
        return image(value as number);
      },
    });
    expect(subject.branches()).toBe(3);
    expect(subject.restores()).toBe(3);
    expect(result.contactSheet.totalByteLength).toBe(30);
    expect(result.contactSheet.previews.map((preview) => preview.digest)).toHaveLength(3);
    expect(new Set(result.contactSheet.previews.map((preview) => preview.digest)).size).toBe(3);
    expect(JSON.stringify(result.contactSheet)).not.toContain("document-1");
    const displayBytes = readParameterCandidatePreviewBytes(result.selectionToken, 0);
    expect(displayBytes).toEqual(new Uint8Array(10).fill(1));
    displayBytes![0] = 99;
    expect(readParameterCandidatePreviewBytes(result.selectionToken, 0)).toEqual(new Uint8Array(10).fill(1));
  });

  it("fails closed on stale and ABA document identities", async () => {
    const subject = fixture();
    await expect(renderParameterCandidates({
      binding: subject.binding,
      request: subject.request,
      withRevertedDocumentState: subject.withRevertedDocumentState,
      renderPreview: async ({ value }) => {
        if (value === 0) subject.setCurrent({ id: "document-1", revision: 5, generation: 2 });
        return image(value as number);
      },
    })).rejects.toThrow(/no longer match/i);
    expect(subject.restores()).toBe(2);

    const aba = fixture();
    const complete = await renderParameterCandidates({
      binding: aba.binding,
      request: aba.request,
      withRevertedDocumentState: aba.withRevertedDocumentState,
      renderPreview: async ({ value }) => image(value as number),
    });
    aba.setCurrent({ id: "document-1", revision: 5, generation: 2 });
    aba.setCurrent({ id: "document-1", revision: 4, generation: 3 });
    expect(selectParameterCandidate(complete.selectionToken, 1)).toBeNull();

    const sameIdentityDifferentObject = fixture();
    const sameIdentity = await renderParameterCandidates({
      binding: sameIdentityDifferentObject.binding,
      request: sameIdentityDifferentObject.request,
      withRevertedDocumentState: sameIdentityDifferentObject.withRevertedDocumentState,
      renderPreview: async ({ value }) => image(value as number),
    });
    sameIdentityDifferentObject.setCurrentDocument({});
    expect(readParameterCandidatePreviewBytes(sameIdentity.selectionToken, 0)).toBeNull();
    expect(selectParameterCandidate(sameIdentity.selectionToken, 0)).toBeNull();
  });

  it("does not issue a selection token after cancellation, a failed renderer, or an oversized image; every branch restores", async () => {
    const cancelled = fixture();
    const controller = new AbortController();
    let calls = 0;
    await expect(renderParameterCandidates({
      binding: cancelled.binding,
      request: cancelled.request,
      signal: controller.signal,
      withRevertedDocumentState: cancelled.withRevertedDocumentState,
      renderPreview: async ({ value }) => {
        calls += 1;
        if (calls === 2) controller.abort();
        return image(value as number);
      },
    })).rejects.toThrow(/cancelled/i);
    expect(cancelled.restores()).toBe(2);

    const failed = fixture();
    await expect(renderParameterCandidates({
      binding: failed.binding,
      request: failed.request,
      withRevertedDocumentState: failed.withRevertedDocumentState,
      renderPreview: async ({ value }) => {
        if (value === 0) throw new Error("render broke");
        return image(value as number);
      },
    })).rejects.toThrow("render broke");
    expect(failed.restores()).toBe(2);

    const oversized = fixture();
    await expect(renderParameterCandidates({
      binding: oversized.binding,
      request: oversized.request,
      withRevertedDocumentState: oversized.withRevertedDocumentState,
      renderPreview: async () => image(1, PARAMETER_CANDIDATE_MAX_TOTAL_BYTES + 1),
    })).rejects.toThrow(/budget/i);
    expect(oversized.restores()).toBe(1);
  });

  it("keeps ranking advisory and consumes exactly one human selection", async () => {
    const subject = fixture();
    const result = await renderParameterCandidates({
      binding: subject.binding,
      request: subject.request,
      withRevertedDocumentState: subject.withRevertedDocumentState,
      renderPreview: async ({ value }) => image(value as number),
    });
    expect(parseAdvisoryParameterCandidateRanking([2, 1, 0], result.contactSheet)).toEqual([2, 1, 0]);
    expect(parseAdvisoryParameterCandidateRanking([2, 2, 0], result.contactSheet)).toBeNull();
    // A ranking is inert; the explicit human index determines the outcome.
    expect(selectParameterCandidate(result.selectionToken, 0)).toMatchObject({ value: -1, index: 0 });
    expect(selectParameterCandidate(result.selectionToken, 2)).toBeNull();
    expect(readParameterCandidatePreviewBytes(result.selectionToken, 0)).toBeNull();

    const revocable = fixture();
    const pending = await renderParameterCandidates({
      binding: revocable.binding,
      request: revocable.request,
      withRevertedDocumentState: revocable.withRevertedDocumentState,
      renderPreview: async ({ value }) => image(value as number),
    });
    expect(readParameterCandidatePreviewBytes(pending.selectionToken, 1)).toEqual(new Uint8Array(10).fill(2));
    expect(revokeParameterCandidateSelection(pending.selectionToken)).toBe(true);
    expect(revokeParameterCandidateSelection(pending.selectionToken)).toBe(false);
    expect(readParameterCandidatePreviewBytes(pending.selectionToken, 1)).toBeNull();
  });

  it("rejects hostile input, duplicate values, arbitrary parameters, and accessors without reading them", () => {
    const base = { kind: "parameter-candidate-request", version: 1, operation: "tone", parameter: "exposure", values: [-1, 0] };
    const invalid = [
      { ...base, values: [-1, -1] },
      { ...base, parameter: "arbitrary-authority" },
      { ...base, operation: "not safe" },
      { ...base, values: [-1, Number.NaN] },
      { ...base, values: [-1] },
      { ...base, values: [-2, 0], extra: true },
    ];
    invalid.forEach((entry) => expect(parseParameterCandidateRequestV1(entry)).toBeNull());
    let reads = 0;
    const accessor = { ...base };
    Object.defineProperty(accessor, "values", { enumerable: true, get() { reads += 1; return base.values; } });
    expect(parseParameterCandidateRequestV1(accessor)).toBeNull();
    expect(reads).toBe(0);
    const nestedAccessor = { ...base, values: [-1, 0] };
    Object.defineProperty(nestedAccessor.values, "0", { enumerable: true, get() { reads += 1; return -1; } });
    expect(parseParameterCandidateRequestV1(nestedAccessor)).toBeNull();
    expect(reads).toBe(0);
  });
});
