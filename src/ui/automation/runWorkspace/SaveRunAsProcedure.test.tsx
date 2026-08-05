// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AGENT_RUN_PROCEDURE_FILENAME,
  AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY,
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  recordAgentRunProcedureV1,
  type AgentAcceptedMutationLedgerV1,
} from "@/lib/automation/agent/agentRunProcedureRecorder";

import { SaveRunAsProcedure } from "./SaveRunAsProcedure";

const download = vi.hoisted(() => vi.fn());
vi.mock("@/lib/export/encode", () => ({ downloadBlob: download }));

const copyText = vi.hoisted(() => vi.fn(async (_text: string) => undefined));
vi.mock("@/lib/clipboardText", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/clipboardText")>();
  return { ...actual, copyTextToClipboard: copyText };
});

afterEach(cleanup);
beforeEach(() => {
  download.mockClear();
  copyText.mockClear();
  copyText.mockResolvedValue(undefined);
});

function recordedLedger(): AgentAcceptedMutationLedgerV1 {
  const document = (revision: number) => ({
    id: "doc-1",
    revision,
    layers: [
      { id: "layer-id-one", type: "raster" },
      { id: "layer-id-two", type: "group" },
    ],
  });
  let ledger = recordAcceptedAgentMutationV1(
    EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
    {
      tool: "gimpshop.set_layer_properties",
      args: { layer: "layer-1", visible: false },
      document: document(3),
      revisionBefore: 3,
      revisionAfter: 4,
    },
  );
  ledger = recordAcceptedAgentMutationV1(ledger, {
    tool: "gimpshop.set_layer_properties",
    args: { layer: "layer-1", opacityBps: 5_000 },
    document: document(4),
    revisionBefore: 4,
    revisionAfter: 5,
  });
  return ledger;
}

describe("SaveRunAsProcedure", () => {
  it("renders nothing before the terminal action row is visible", () => {
    const { container } = render(
      <SaveRunAsProcedure
        ledger={recordedLedger()}
        mutationsUsed={2}
        visible={false}
      />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("renders the closed refusal copy for a run without accepted edits", () => {
    render(
      <SaveRunAsProcedure
        ledger={EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1}
        mutationsUsed={0}
        visible
      />,
    );
    expect(
      screen.getByRole("region", { name: "Save run as procedure" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY["no-accepted-mutations"],
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Download Procedure JSON" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Copy Procedure JSON" }),
    ).toBeNull();
  });

  it("renders refusal copy when the ledger cannot account for every mutation", () => {
    render(
      <SaveRunAsProcedure
        ledger={recordedLedger()}
        mutationsUsed={3}
        visible
      />,
    );
    expect(
      screen.getByText(
        AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY["ledger-malformed"],
      ),
    ).toBeTruthy();
  });

  it("offers download and copy for a recorded run and says nothing is imported or run", () => {
    render(
      <SaveRunAsProcedure
        ledger={recordedLedger()}
        mutationsUsed={2}
        visible
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Save Run as Procedure" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/2 accepted layer edits/, { exact: false }),
    ).toBeTruthy();
    expect(
      screen.getByText(/1\s+symbolic layer role/, { exact: false }),
    ).toBeTruthy();
    expect(
      screen.getByText(/nothing is imported or run/i, { exact: false }),
    ).toBeTruthy();
    const downloadButton = screen.getByRole("button", {
      name: "Download Procedure JSON",
    });
    const copyButton = screen.getByRole("button", {
      name: "Copy Procedure JSON",
    });
    expect(downloadButton.getAttribute("type")).toBe("button");
    expect(copyButton.getAttribute("type")).toBe("button");
  });

  it("downloads the exact canonical procedure JSON under the fixed filename", async () => {
    const ledger = recordedLedger();
    const recording = recordAgentRunProcedureV1(ledger, { mutationsUsed: 2 });
    expect(recording.status).toBe("recorded");
    if (recording.status !== "recorded") return;
    const user = userEvent.setup();
    render(<SaveRunAsProcedure ledger={ledger} mutationsUsed={2} visible />);
    await user.click(
      screen.getByRole("button", { name: "Download Procedure JSON" }),
    );
    expect(download).toHaveBeenCalledTimes(1);
    const [blob, fileName] = download.mock.calls[0] as [Blob, string];
    expect(fileName).toBe(AGENT_RUN_PROCEDURE_FILENAME);
    expect(blob.type).toBe("application/json");
    // jsdom's Blob has no .text(); read the bytes through FileReader instead.
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("read failed"));
      reader.readAsText(blob);
    });
    expect(text).toBe(recording.canonicalJson);
    const feedback = await screen.findByText(
      "Procedure download requested. Confirm it saved; nothing was imported or run.",
    );
    expect(feedback.getAttribute("role")).toBe("status");
  });

  it("copies the exact canonical procedure JSON", async () => {
    const ledger = recordedLedger();
    const recording = recordAgentRunProcedureV1(ledger, { mutationsUsed: 2 });
    if (recording.status !== "recorded") throw new Error("expected recorded");
    const user = userEvent.setup();
    render(<SaveRunAsProcedure ledger={ledger} mutationsUsed={2} visible />);
    await user.click(
      screen.getByRole("button", { name: "Copy Procedure JSON" }),
    );
    expect(copyText).toHaveBeenCalledTimes(1);
    expect(copyText).toHaveBeenCalledWith(recording.canonicalJson);
    expect(
      await screen.findByText(
        "Procedure JSON copied locally. Nothing was imported or run.",
      ),
    ).toBeTruthy();
  });

  it("surfaces a copy failure without losing the download alternative", async () => {
    copyText.mockRejectedValueOnce(new Error(""));
    const user = userEvent.setup();
    render(
      <SaveRunAsProcedure
        ledger={recordedLedger()}
        mutationsUsed={2}
        visible
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Copy Procedure JSON" }),
    );
    expect(
      await screen.findByText(
        "Could not copy the procedure JSON. You can download it instead.",
      ),
    ).toBeTruthy();
    const copyButton = screen.getByRole("button", {
      name: "Copy Procedure JSON",
    }) as HTMLButtonElement;
    const downloadButton = screen.getByRole("button", {
      name: "Download Procedure JSON",
    }) as HTMLButtonElement;
    expect(copyButton.disabled).toBe(false);
    expect(downloadButton.disabled).toBe(false);
  });
});
