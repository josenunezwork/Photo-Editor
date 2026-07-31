import { describe, expect, it } from "vitest";
import {
  PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND,
  PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION,
  PROJECT_VISUAL_ANALYSIS_DEFAULT_QUALITY,
  PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES,
  PROJECT_VISUAL_ANALYSIS_MAX_DECODED_DIMENSION,
  PROJECT_VISUAL_ANALYSIS_MAX_DECODED_PIXELS,
  PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS,
  PROJECT_VISUAL_ANALYSIS_MAX_DIMENSION,
  PROJECT_VISUAL_ANALYSIS_MAX_SHEET_ENCODED_BYTES,
  createProjectVisualAnalysisBundle,
  createProjectVisualAnalysisSelection,
  parseProjectVisualAnalysisBundle,
  projectVisualAnalysisProviderMetadata,
  projectVisualAnalysisTokenForIndex,
  renderProjectVisualAnalysisBundle,
} from "./projectVisualAnalysis";
import type { ProjectVisualAnalysisBundle } from "./projectVisualAnalysis";

const image = "data:image/png;base64,AA==";
const target = (id: string) => ({ id, thumbnail: image });
const bundle = (tokens = ["S1-A1"]): ProjectVisualAnalysisBundle => ({
  details: [],
  kind: PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND,
  sheets: [{ imageDataUrl: image, tokens }],
  version: PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION,
});

describe("project visual analysis", () => {
  it("pins the representative, samples project-order quantiles, and assigns exact opaque tokens", () => {
    const selection = createProjectVisualAnalysisSelection({
      representativeDocumentRefId: "pinned",
      selectedTargets: [
        target("before"),
        target("pinned"),
        ...Array.from({ length: 100 }, (_, index) => target(`later-${index}`)),
      ],
    });
    expect(selection?.samples).toHaveLength(
      PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES,
    );
    expect(selection?.samples[0]).toMatchObject({
      documentRefId: "pinned",
      token: "S1-A1",
    });
    expect(selection?.samples[selection.samples.length - 1]).toMatchObject({
      documentRefId: "later-99",
      token: "S2-F6",
    });
    expect(selection?.samples.map((sample) => sample.token)).toEqual(
      Array.from({ length: 72 }, (_, index) =>
        projectVisualAnalysisTokenForIndex(index),
      ),
    );
    expect(projectVisualAnalysisTokenForIndex(-1)).toBeNull();
    expect(projectVisualAnalysisTokenForIndex(72)).toBeNull();
  });

  it("uses only thumbnail-bearing targets and rejects duplicate or hostile local inputs", () => {
    expect(
      createProjectVisualAnalysisSelection({
        representativeDocumentRefId: "a",
        selectedTargets: [target("a"), { id: "no-preview", thumbnail: null }],
      }),
    ).toMatchObject({ samples: [{ documentRefId: "a" }] });
    expect(
      createProjectVisualAnalysisSelection({
        representativeDocumentRefId: "a",
        selectedTargets: [target("a"), target("a")],
      }),
    ).toBeNull();
    const getter = { id: "a", thumbnail: image };
    Object.defineProperty(getter, "id", {
      enumerable: true,
      get: () => {
        throw new Error("never read");
      },
    });
    expect(
      createProjectVisualAnalysisSelection({
        representativeDocumentRefId: "a",
        selectedTargets: [getter],
      }),
    ).toBeNull();
    const sparse = [target("a")] as unknown[];
    sparse.length = 2;
    expect(
      createProjectVisualAnalysisSelection({
        representativeDocumentRefId: "a",
        selectedTargets: sparse as never,
      }),
    ).toBeNull();
  });

  it("parses only exact plain data, exact contiguous tokens, and bounded image material", () => {
    const expected = ["S1-A1", "S1-B1"];
    expect(
      parseProjectVisualAnalysisBundle(
        { ...bundle(expected), extra: true },
        { expectedTokens: expected },
      ).bundle,
    ).toBeNull();
    expect(
      parseProjectVisualAnalysisBundle(bundle(["S1-A1", "S1-C1"]), {
        expectedTokens: expected,
      }).bundle,
    ).toBeNull();
    expect(
      parseProjectVisualAnalysisBundle(bundle(["S1-A1", "S1-A1"])).bundle,
    ).toBeNull();
    expect(
      parseProjectVisualAnalysisBundle(bundle(), { expectedTokens: expected })
        .bundle,
    ).toBeNull();
    expect(
      parseProjectVisualAnalysisBundle({
        ...bundle(),
        details: [
          { imageDataUrl: image, token: "S1-A1" },
          { imageDataUrl: image, token: "S1-A1" },
        ],
      }).bundle,
    ).toBeNull();
    const fullFirstSheet = Array.from({ length: 36 }, (_, index) =>
      projectVisualAnalysisTokenForIndex(index)!,
    );
    expect(
      parseProjectVisualAnalysisBundle({
        ...bundle(),
        sheets: [
          { imageDataUrl: image, tokens: ["S1-A1"] },
          { imageDataUrl: image, tokens: ["S1-B1"] },
        ],
      }).bundle,
    ).toBeNull();
    expect(
      parseProjectVisualAnalysisBundle({
        ...bundle(),
        sheets: [
          { imageDataUrl: image, tokens: fullFirstSheet },
          { imageDataUrl: image, tokens: ["S1-A1"] },
        ],
      }).bundle,
    ).toBeNull();
    expect(
      parseProjectVisualAnalysisBundle({
        ...bundle(),
        sheets: [
          {
            imageDataUrl: `data:image/png;base64,${"A".repeat(PROJECT_VISUAL_ANALYSIS_MAX_SHEET_ENCODED_BYTES)}`,
            tokens: ["S1-A1"],
          },
        ],
      }).bundle,
    ).toBeNull();
    const prototype = Object.create({ inherited: true });
    Object.assign(prototype, bundle());
    expect(parseProjectVisualAnalysisBundle(prototype).bundle).toBeNull();
    const sparse = [bundle().sheets[0]] as unknown[];
    sparse.length = 2;
    expect(
      parseProjectVisualAnalysisBundle({ ...bundle(), sheets: sparse }).bundle,
    ).toBeNull();
  });

  it("keeps source identity, titles, and authority out of provider material", () => {
    const parsed = createProjectVisualAnalysisBundle(bundle());
    const provider = {
      ...parsed,
      metadata: projectVisualAnalysisProviderMetadata(parsed),
    };
    const serialized = JSON.stringify(provider);
    expect(serialized).not.toMatch(
      /documentRefId|title|source|projectId|representative|authority|execute/i,
    );
    expect(serialized).toContain("S1-A1");
    expect(
      projectVisualAnalysisProviderMetadata(parsed).transferableCoordinates,
    ).toBe(false);
  });

  it("fails closed when browser thumbnail decode or derivative rendering fails", async () => {
    const selection = createProjectVisualAnalysisSelection({
      representativeDocumentRefId: "a",
      selectedTargets: [target("a")],
    })!;
    const failingDocument = {
      createElement: (tag: string) =>
        tag === "img"
          ? {
              set src(_value: string) {
                queueMicrotask(() => this.onerror?.());
              },
              onerror: null as (() => void) | null,
            }
          : null,
    };
    await expect(
      renderProjectVisualAnalysisBundle(selection, {
        documentRef: failingDocument as never,
      }),
    ).resolves.toBeNull();

    const noContextDocument = {
      createElement: (tag: string) =>
        tag === "canvas"
          ? { getContext: () => null }
          : {
              height: 100,
              naturalHeight: 100,
              naturalWidth: 100,
              onerror: null as (() => void) | null,
              onload: null as (() => void) | null,
              set src(_value: string) {
                queueMicrotask(() => this.onload?.());
              },
              width: 100,
            },
    };
    await expect(
      renderProjectVisualAnalysisBundle(selection, {
        documentRef: noContextDocument as never,
      }),
    ).resolves.toBeNull();

    const neverFiringDocument = {
      createElement: () => ({
        height: 100,
        naturalHeight: 100,
        naturalWidth: 100,
        onerror: null as (() => void) | null,
        onload: null as (() => void) | null,
        width: 100,
      }),
    };
    const controller = new AbortController();
    const aborted = renderProjectVisualAnalysisBundle(selection, {
      documentRef: neverFiringDocument as never,
      signal: controller.signal,
    });
    controller.abort();
    await expect(aborted).resolves.toBeNull();
    await expect(
      renderProjectVisualAnalysisBundle(selection, {
        documentRef: neverFiringDocument as never,
        timeoutMs: 1,
      }),
    ).resolves.toBeNull();
  });

  it("renders deterministic 1024-pixel labeled contact sheets with optional bounded detail reveals", async () => {
    const selection = createProjectVisualAnalysisSelection({
      representativeDocumentRefId: "a",
      selectedTargets: [target("a"), target("b")],
    })!;
    const calls: string[] = [];
    const dimensions: [number, number][] = [];
    const qualities: (number | undefined)[] = [];
    const context = {
      drawImage: () => calls.push("draw"),
      fillRect: () => calls.push("rect"),
      fillText: (label: string) => calls.push(label),
      fillStyle: "",
      font: "",
      textBaseline: "top",
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toDataURL: (_mimeType: string, quality?: number) => {
        dimensions.push([canvas.width, canvas.height]);
        qualities.push(quality);
        return image;
      },
    };
    const documentRef = {
      createElement: (tag: string) =>
        tag === "canvas"
          ? canvas
          : {
              width: 100,
              height: 100,
              naturalWidth: 100,
              naturalHeight: 100,
              onload: null as (() => void) | null,
              onerror: null as (() => void) | null,
              set src(_value: string) {
                queueMicrotask(() => this.onload?.());
              },
            },
    };
    const rendered = await renderProjectVisualAnalysisBundle(selection, {
      detailTokens: ["S1-B1"],
      documentRef: documentRef as never,
    });
    expect(rendered?.sheets[0]?.tokens).toEqual(["S1-A1", "S1-B1"]);
    expect(rendered?.details).toEqual([
      { imageDataUrl: image, token: "S1-B1" },
    ]);
    expect(dimensions[0]).toEqual([
      PROJECT_VISUAL_ANALYSIS_MAX_DIMENSION,
      PROJECT_VISUAL_ANALYSIS_MAX_DIMENSION,
    ]);
    expect(qualities).toEqual([
      PROJECT_VISUAL_ANALYSIS_DEFAULT_QUALITY,
      PROJECT_VISUAL_ANALYSIS_DEFAULT_QUALITY,
    ]);
    expect(calls).toEqual(expect.arrayContaining(["S1-A1", "S1-B1"]));
    expect(calls.filter((label) => label === "S1-B1")).toHaveLength(2);
    expect(calls.join(" ")).not.toMatch(/documentRefId|title|path|source/i);
    expect(
      await renderProjectVisualAnalysisBundle(selection, {
        detailTokens: Array.from(
          { length: PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS + 1 },
          () => "S1-A1",
        ),
        documentRef: documentRef as never,
      }),
    ).toBeNull();
    const overridden = await renderProjectVisualAnalysisBundle(selection, {
      detailTokens: ["S1-A1"],
      documentRef: documentRef as never,
      quality: 0.5,
    });
    expect(overridden).not.toBeNull();
    expect(qualities.slice(-2)).toEqual([0.5, 0.5]);
    await expect(
      renderProjectVisualAnalysisBundle(selection, {
        documentRef: documentRef as never,
        quality: Number.NaN,
      }),
    ).resolves.toBeNull();
    await expect(
      renderProjectVisualAnalysisBundle(selection, {
        documentRef: documentRef as never,
        quality: 1.01,
      }),
    ).resolves.toBeNull();
  });

  it("rejects decoded dimension bombs, aggregate decoded pixels, cancellation, and an expired deadline", async () => {
    const selection = createProjectVisualAnalysisSelection({
      representativeDocumentRefId: "a",
      selectedTargets: [target("a")],
    })!;
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: () => undefined,
        fillRect: () => undefined,
        fillText: () => undefined,
        fillStyle: "",
        font: "",
        textBaseline: "top",
      }),
      toDataURL: () => image,
    };
    const withImage = (width: number, height: number) => ({
      createElement: (tag: string) =>
        tag === "canvas"
          ? canvas
          : {
              width,
              height,
              naturalWidth: width,
              naturalHeight: height,
              onload: null as (() => void) | null,
              onerror: null as (() => void) | null,
              set src(_value: string) {
                queueMicrotask(() => this.onload?.());
              },
            },
    });
    await expect(
      renderProjectVisualAnalysisBundle(selection, {
        documentRef: withImage(
          PROJECT_VISUAL_ANALYSIS_MAX_DECODED_DIMENSION + 1,
          1,
        ) as never,
      }),
    ).resolves.toBeNull();
    const many = createProjectVisualAnalysisSelection({
      representativeDocumentRefId: "0",
      selectedTargets: Array.from({ length: 31 }, (_, index) =>
        target(String(index)),
      ),
    })!;
    await expect(
      renderProjectVisualAnalysisBundle(many, {
        documentRef: withImage(512, 512) as never,
      }),
    ).resolves.toBeNull();
    expect(31 * 512 * 512).toBeGreaterThan(
      PROJECT_VISUAL_ANALYSIS_MAX_DECODED_PIXELS,
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      renderProjectVisualAnalysisBundle(selection, {
        documentRef: withImage(100, 100) as never,
        signal: controller.signal,
      }),
    ).resolves.toBeNull();
    await expect(
      renderProjectVisualAnalysisBundle(selection, {
        documentRef: withImage(100, 100) as never,
        timeoutMs: 0,
      }),
    ).resolves.toBeNull();
  });
});
