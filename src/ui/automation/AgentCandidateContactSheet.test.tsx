// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ActiveLayerOpacityCandidateSession } from "@/app/parameterCandidateCoordinator";
import type { ProposalStrengthVariantEntryV1 } from "@/app/proposalPreviewCoordinator";

import { AgentCandidateContactSheet, AgentProposalVariantContactSheet } from "./AgentCandidateContactSheet";

function session(overrides: Partial<ActiveLayerOpacityCandidateSession> = {}): ActiveLayerOpacityCandidateSession {
  const applySelected = vi.fn(async (index: number) => index === 1
    ? { code: "applied" as const, opacity: 0.6, revisionAfter: 5 }
    : { code: "selection-stale" as const });
  return {
    advisoryRanking: [1, 0],
    contactSheet: {
      kind: "parameter-candidate-contact-sheet",
      operation: "active-layer-opacity",
      parameter: "opacity",
      previews: [
        { byteLength: 1, digest: "one", height: 10, index: 0, mimeType: "image/png", value: 0.4, width: 10 },
        { byteLength: 1, digest: "two", height: 10, index: 1, mimeType: "image/png", value: 0.6, width: 10 },
      ],
      totalByteLength: 2,
      version: 1,
    },
    previews: [
      { bytes: new Uint8Array([1]), mimeType: "image/png" },
      { bytes: new Uint8Array([2]), mimeType: "image/png" },
    ],
    targetLayerId: "layer-1",
    applySelected,
    discard: vi.fn(),
    ...overrides,
  };
}

afterEach(cleanup);

describe("AgentCandidateContactSheet", () => {
  it("renders keyboard-selectable local candidates, keeps advice visibly non-authoritative, and applies only after a selection", async () => {
    const createObjectUrl = vi.fn(() => "blob:preview");
    const revokeObjectUrl = vi.fn();
    Object.assign(URL, { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl });
    const candidateSession = session();
    const user = userEvent.setup();
    render(<AgentCandidateContactSheet session={candidateSession} />);

    expect((screen.getByRole("button", { name: "Apply Selected" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/advisory only/i)).not.toBeNull();
    await user.click(screen.getByRole("radio", { name: /60% opacity/i }));
    await user.click(screen.getByRole("button", { name: "Apply Selected" }));

    expect(candidateSession.applySelected).toHaveBeenCalledWith(1);
    expect(screen.getByRole("status").textContent).toMatch(/Applied 60% opacity/i);
    cleanup();
    expect(candidateSession.discard).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrl).toHaveBeenCalledTimes(2);
  });

  it("does not claim a mutation when applying a stale candidate fails", async () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => undefined });
    const candidateSession = session({ advisoryRanking: null, applySelected: async () => ({ code: "selection-stale" }) });
    const user = userEvent.setup();
    render(<AgentCandidateContactSheet session={candidateSession} />);
    await user.click(screen.getByRole("radio", { name: /40% opacity/i }));
    await user.click(screen.getByRole("button", { name: "Apply Selected" }));
    expect(screen.getByRole("status").textContent).toMatch(/document changed/i);
  });

  it("offers an explicit discard path for a stale session", async () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => undefined });
    const onDiscard = vi.fn();
    const candidateSession = session({ applySelected: async () => ({ code: "document-changed" }) });
    const user = userEvent.setup();
    render(<AgentCandidateContactSheet onDiscard={onDiscard} session={candidateSession} />);
    await user.click(screen.getByRole("radio", { name: /40% opacity/i }));
    await user.click(screen.getByRole("button", { name: "Apply Selected" }));
    await user.click(screen.getByRole("button", { name: "Discard Candidate Sheet" }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it("always exposes a non-mutating discard action before any candidate is selected", async () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => undefined });
    const onDiscard = vi.fn();
    const candidateSession = session();
    const user = userEvent.setup();
    render(<AgentCandidateContactSheet onDiscard={onDiscard} session={candidateSession} />);
    const discard = screen.getByRole("button", { name: "Discard Candidate Sheet" });
    expect((discard as HTMLButtonElement).disabled).toBe(false);
    await user.click(discard);
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(candidateSession.applySelected).not.toHaveBeenCalled();
  });
});

function variantEntry(scalePercent: 50 | 100 | 150, opacityBps: number): ProposalStrengthVariantEntryV1 {
  const proposal = Object.freeze({ layer: "layer-1", opacityBps });
  return Object.freeze({
    scalePercent,
    family: "set-layer-properties" as const,
    fingerprint: `fingerprint-${scalePercent}`,
    proposal,
    request: Object.freeze({
      family: "set-layer-properties" as const,
      layerBinding: Object.freeze({ documentId: "doc-1", revision: 4, handle: "layer-1" }),
      proposal,
    }),
    committed: false as const,
    preview: Object.freeze({
      bytes: new Uint8Array([scalePercent]),
      byteLength: 1,
      height: 10,
      mimeType: "image/png" as const,
      width: 10,
    }),
    sourceRevision: 4,
  });
}

describe("AgentProposalVariantContactSheet", () => {
  it("keeps choosing disabled until a strength is selected and hands back only the concrete variant", async () => {
    const variants = [variantEntry(50, 8_000), variantEntry(100, 6_000), variantEntry(150, 4_000)];
    const onSelectVariant = vi.fn();
    const user = userEvent.setup();
    render(<AgentProposalVariantContactSheet onSelectVariant={onSelectVariant} variants={variants} />);

    const choose = screen.getByRole("button", { name: "Choose Selected Strength" }) as HTMLButtonElement;
    expect(choose.disabled).toBe(true);
    expect(screen.getByText(/applies nothing/i)).not.toBeNull();
    // Bounded preview bytes render as local data URLs — no object-URL lifecycle.
    const preview = screen.getByRole("img", { name: "Local preview: 50% strength" }) as HTMLImageElement;
    expect(preview.src.startsWith("data:image/png;base64,")).toBe(true);

    await user.click(screen.getByRole("radio", { name: "50% strength" }));
    await user.click(choose);

    // Selection yields the exact concrete variant object; nothing is applied.
    // The host stages the swap and announces it, so this sheet stays silent.
    expect(onSelectVariant).toHaveBeenCalledTimes(1);
    expect(onSelectVariant).toHaveBeenCalledWith(variants[0]);
  });

  it("labels the unscaled variant as the proposed strength and offers an always-enabled discard", async () => {
    const onDiscard = vi.fn();
    const onSelectVariant = vi.fn();
    const user = userEvent.setup();
    render(<AgentProposalVariantContactSheet onDiscard={onDiscard} onSelectVariant={onSelectVariant} variants={[variantEntry(100, 6_000), variantEntry(150, 4_000)]} />);

    expect(screen.getByRole("radio", { name: "Proposed strength (100%)" })).not.toBeNull();
    const discard = screen.getByRole("button", { name: "Discard Strength Previews" }) as HTMLButtonElement;
    expect(discard.disabled).toBe(false);
    await user.click(discard);
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onSelectVariant).not.toHaveBeenCalled();
  });
});

describe("contact sheet grids are container-driven", () => {
  // Both sheets are mounted inside the resizable Agent Run column (380–640px),
  // where the `sm:` viewport breakpoint is always true — the old
  // `sm:grid-cols-2 lg:grid-cols-3` meant a fixed two-up even at the column's
  // 380px minimum (~166px per thumbnail). The columns must come from the
  // sheet's own container width (`.cq-grid-thumbs` + `.cq-inline`,
  // src/index.css; breakpoints pinned in containerQueryLayout.test.ts).
  it("drives the opacity candidate rail from the sheet's own width", () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => undefined });
    render(<AgentCandidateContactSheet session={session()} />);
    const rail = screen.getByRole("radiogroup", { name: "Opacity candidates" });
    expect(rail.className.split(" ")).toContain("cq-grid-thumbs");
    expect(rail.className).not.toMatch(/(?:sm|md|lg|xl):grid-cols/);
    expect(
      (rail.closest("section") as HTMLElement).className.split(" "),
    ).toContain("cq-inline");
  });

  it("drives the strength variant rail from the sheet's own width", () => {
    render(
      <AgentProposalVariantContactSheet
        onSelectVariant={() => undefined}
        variants={[variantEntry(100, 6_000)]}
      />,
    );
    const rail = screen.getByRole("radiogroup", { name: "Strength variants" });
    expect(rail.className.split(" ")).toContain("cq-grid-thumbs");
    expect(rail.className).not.toMatch(/(?:sm|md|lg|xl):grid-cols/);
    expect(
      (rail.closest("section") as HTMLElement).className.split(" "),
    ).toContain("cq-inline");
  });
});
