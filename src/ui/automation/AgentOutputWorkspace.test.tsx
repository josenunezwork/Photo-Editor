// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDocument } from "@/model/Document";
import { createRasterLayer } from "@/model/Layer";
import * as outputCoordinator from "@/app/agentOutputCoordinator";

import { AgentOutputWorkspace } from "./AgentOutputWorkspace";

function documentFixture(id: string) {
  const layer = createRasterLayer({ id: `${id}-layer`, name: id, width: 20, height: 10 });
  const document = createDocument({ id, name: id, width: 20, height: 10, layers: [layer], activeLayerId: layer.id });
  document.revision = 2;
  return document;
}

function runtime() {
  const target = documentFixture("target"); const source = documentFixture("source");
  let currentTarget = target;
  let targetGeneration = 3;
  return {
    actions: {
      snapshotComposite: vi.fn(async () => ({ blob: { arrayBuffer: async () => new TextEncoder().encode("pixels").buffer } as unknown as Blob, dataUrl: "data:image/png;base64,cGl4ZWxz", height: 10, sourceHeight: 10, sourceRawDigest: "6ec9c2b0eb14010746c8bce8939303b382344b296206612eb8a907a37b2b2f37", sourceWidth: 20, width: 20 })),
      prepareReviewedExport: vi.fn(async (request: { readonly fileName?: string }) => ({ byteLength: 6, digest: "a".repeat(64), fileName: request.fileName ?? "gimpshop-1.png", format: "png" as const, height: 10, preview: null, previewArtifactDigest: "a".repeat(64), previewKind: "exact-artifact" as const, receiptStatus: "prepared" as const, handle: "prepared", width: 20 })),
      downloadPreparedExport: vi.fn(async (_handle: string, before?: () => Promise<void>) => { await before?.(); return { status: "download-requested" as const, fileName: "gimpshop-1.png", digest: "a".repeat(64) }; }),
      discardPreparedExport: vi.fn(),
      placeDocumentCompositeCopy: vi.fn(async () => { currentTarget = { ...target, revision: target.revision + 1 }; targetGeneration += 1; return { status: "placed" as const, historyLabel: "Place Embedded Copy", sourceDigest: "6ec9c2b0eb14010746c8bce8939303b382344b296206612eb8a907a37b2b2f37", targetRevisionAfter: currentTarget.revision, publicationWitness: { targetAfter: currentTarget, documentId: target.id, revisionBefore: target.revision, revisionAfter: currentTarget.revision, generationBefore: targetGeneration - 1, generationAfter: targetGeneration, historyEntryId: "history-" + currentTarget.revision } }; }),
    },
    currentTarget: () => ({ label: "Current target", witness: { document: currentTarget, documentId: currentTarget.id, revision: currentTarget.revision, generation: targetGeneration } }),
    openTabs: () => [{ label: "Source tab", witness: { document: source, documentId: source.id, revision: source.revision, generation: 2 } }, { label: "Current target", witness: { document: target, documentId: target.id, revision: target.revision, generation: targetGeneration } }],
  };
}

afterEach(() => { vi.restoreAllMocks(); cleanup(); });

describe("AgentOutputWorkspace", () => {
  it("requires separate accessible local reviews for encoding, browser download, and embedded copy", async () => {
    const user = userEvent.setup(); const subject = runtime();
    render(<AgentOutputWorkspace runtime={subject} runId="output-run" />);
    expect(screen.getByText(/Provider proposals cannot select/i)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Prepare Local Export Review" }));
    expect(screen.getByRole("button", { name: "Approve Encoding Locally" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Approve Encoding Locally" }));
    expect(screen.getByRole("button", { name: "Request Browser Download" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Request Browser Download" }));
    expect(screen.getByRole("status").textContent).toMatch(/Download requested/i);
    await user.selectOptions(screen.getByLabelText("Local source tab"), "source");
    await user.click(screen.getByRole("button", { name: "Prepare Local Embedded Document Copy Review" }));
    expect(screen.getByRole("button", { name: "Place Embedded Document Copy" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Place Embedded Document Copy" }));
    expect(screen.getByRole("status").textContent).toMatch(/Embedded Document Copy placed/i);
  });

  it("recovers its controls and clears superseded reviews when coordinator calls reject", async () => {
    const user = userEvent.setup(); const subject = runtime();
    render(<AgentOutputWorkspace runtime={subject} runId="output-run" />);

    await user.click(screen.getByRole("button", { name: "Prepare Local Export Review" }));
    vi.spyOn(outputCoordinator, "approvePendingAgentExportReview").mockRejectedValueOnce(new Error("encode rejected"));
    await user.click(screen.getByRole("button", { name: "Approve Encoding Locally" }));
    expect(screen.getByRole("status").textContent).toMatch(/Encoding status is uncertain/i);
    expect((screen.getByRole("button", { name: "Prepare Local Export Review" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Approve Encoding Locally" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Prepare Local Export Review" }));
    await user.click(screen.getByRole("button", { name: "Approve Encoding Locally" }));
    vi.spyOn(outputCoordinator, "requestApprovedAgentExportDownload").mockRejectedValueOnce(new Error("download rejected"));
    await user.click(screen.getByRole("button", { name: "Request Browser Download" }));
    expect(screen.getByRole("status").textContent).toMatch(/Browser download status is uncertain/i);
    expect((screen.getByRole("button", { name: "Prepare Local Export Review" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Request Browser Download" })).toBeNull();

    await user.selectOptions(screen.getByLabelText("Local source tab"), "source");
    vi.spyOn(outputCoordinator, "createLocalCopyReview").mockRejectedValueOnce(new Error("preview rejected"));
    await user.click(screen.getByRole("button", { name: "Prepare Local Embedded Document Copy Review" }));
    expect(screen.getByRole("status").textContent).toMatch(/No copy was placed/i);
    expect((screen.getByRole("button", { name: "Prepare Local Embedded Document Copy Review" }) as HTMLButtonElement).disabled).toBe(false);

    await user.click(screen.getByRole("button", { name: "Prepare Local Embedded Document Copy Review" }));
    vi.spyOn(outputCoordinator, "approveLocalCopyReview").mockRejectedValueOnce(new Error("copy rejected"));
    await user.click(screen.getByRole("button", { name: "Place Embedded Document Copy" }));
    expect(screen.getByRole("status").textContent).toMatch(/may have changed the target/i);
    expect((screen.getByRole("button", { name: "Prepare Local Embedded Document Copy Review" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Place Embedded Document Copy" })).toBeNull();
  });

  it("declares a count and renders an exact prepared preview card for every approved artifact", async () => {
    const user = userEvent.setup(); const subject = runtime();
    let handle = 0;
    subject.actions.prepareReviewedExport.mockImplementation(async (request: { fileName?: string }) => { const digest = `${String(++handle).padStart(2, "0")}${"a".repeat(62)}`; return { byteLength: 6, digest, fileName: request.fileName ?? "file", format: "png" as const, height: 10, preview: null, previewArtifactDigest: digest, previewKind: "exact-artifact" as const, receiptStatus: "prepared" as const, handle: `prepared-${handle}`, width: 20 }; });
    render(<AgentOutputWorkspace runtime={subject} runId="output-run" />);
    await user.clear(screen.getByLabelText("Approved file count"));
    await user.type(screen.getByLabelText("Approved file count"), "2");
    await user.click(screen.getByRole("button", { name: "Prepare Local Export Review" }));
    expect(screen.getByText(/Review current target.*2 PNG files/i)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Approve Encoding Locally" }));
    expect(screen.getByText(/Prepared 2 exact PNG artifacts/i)).not.toBeNull();
    expect(screen.getByRole("button", { name: "Request 2 Browser Downloads" })).not.toBeNull();
  });

  it("releases a late prepared artifact instead of publishing it after unmount", async () => {
    const user = userEvent.setup(); const subject = runtime();
    const deferredState: { resolve: ((value: unknown) => void) | null } = { resolve: null };
    const deferred = new Promise<unknown>((resolve) => { deferredState.resolve = resolve; });
    vi.spyOn(outputCoordinator, "approvePendingAgentExportReview").mockReturnValue(deferred as ReturnType<typeof outputCoordinator.approvePendingAgentExportReview>);
    const view = render(<AgentOutputWorkspace runtime={subject} runId="output-run" />);
    await user.click(screen.getByRole("button", { name: "Prepare Local Export Review" }));
    await user.click(screen.getByRole("button", { name: "Approve Encoding Locally" }));
    view.unmount();
    deferredState.resolve?.({ code: "prepared", review: { prepared: [{ handle: "late", byteLength: 1, digest: "a".repeat(64), previewArtifactDigest: "a".repeat(64), previewKind: "exact-artifact", fileName: "late.png", format: "png", height: 1, width: 1, preview: null, receiptStatus: "prepared" }] } });
    await Promise.resolve(); await Promise.resolve();
    expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith("late");
  });
});
