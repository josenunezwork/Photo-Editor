// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ActiveLayerOpacityCandidateSession } from "@/app/parameterCandidateCoordinator";

import { AgentCandidateContactSheet } from "./AgentCandidateContactSheet";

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
