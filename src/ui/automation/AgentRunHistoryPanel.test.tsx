// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRunHistoryEntryV1 } from "@/lib/automation/agent/agentRunHistoryStore";

import {
  AgentRunHistoryPanel,
  type AgentRunHistoryPanelStore,
} from "./AgentRunHistoryPanel";

const download = vi.hoisted(() => vi.fn());
vi.mock("@/lib/export/encode", () => ({ downloadBlob: download }));

const copyText = vi.hoisted(() => vi.fn(async (_text: string) => undefined));
vi.mock("@/lib/clipboardText", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/clipboardText")>();
  return { ...actual, copyTextToClipboard: copyText };
});

const NOW = 1_750_000_000_000;

function makeReceipt(
  overrides: Partial<Record<string, unknown>> = {},
): AgentRunHistoryEntryV1["receipt"] {
  return {
    version: "agent-run-receipt-v1",
    model: "gemini-3.6-flash",
    profile: "agent-run-profile-v1",
    budget: { maxTurns: 12, maxMutations: 4, maxVisualObservations: 3 },
    counts: {
      turns: 4,
      provenMutations: 2,
      mutationAuthorityConsumed: 2,
      visualObservations: 1,
    },
    terminal: { stage: "finished", status: "agent-completed" },
    journal: [
      {
        turn: 1,
        kind: "execution",
        tool: "gimpshop.set_layer_properties",
        outcome: "ok",
        sideEffect: "mutation",
        revisionBefore: 3,
        revisionAfter: 4,
        summaryCode: "executed",
        errorCode: null,
      },
    ],
    inspections: [
      {
        documentRevision: 4,
        scope: "image",
        sampleCount: 4096,
        metrics: { meanLuma: 128 },
      },
    ],
    ...overrides,
  } as unknown as AgentRunHistoryEntryV1["receipt"];
}

function makeEntry(
  overrides: Partial<AgentRunHistoryEntryV1> &
    Pick<AgentRunHistoryEntryV1, "id" | "endedAt">,
): AgentRunHistoryEntryV1 {
  return {
    schemaVersion: 1,
    terminalStatus: "agent-completed",
    receipt: makeReceipt(),
    goalText: "Brighten the sky",
    telemetry: {
      version: "agent-run-telemetry-summary-v1",
      elapsedMs: 65_000,
      provider: {
        requestCount: 3,
        totalLatencyMs: 2_400,
        maxLatencyMs: 1_200,
        lastLatencyMs: 800,
        recentLatenciesMs: [400, 1_200, 800],
      },
      turns: { used: 4, cap: 12 },
      mutationAuthority: { used: 2, cap: 4 },
      provenMutations: 2,
      visualObservations: { used: 1, cap: 3 },
    } as AgentRunHistoryEntryV1["telemetry"],
    ...overrides,
  };
}

type FakeStore = AgentRunHistoryPanelStore & {
  readonly listMock: ReturnType<typeof vi.fn>;
  readonly deleteMock: ReturnType<typeof vi.fn>;
  readonly clearMock: ReturnType<typeof vi.fn>;
};

function fakeStore(
  initial: readonly AgentRunHistoryEntryV1[],
  options: { corruptCount?: number } = {},
): FakeStore {
  const state = [...initial];
  const listMock = vi.fn(async () => ({
    status: "listed" as const,
    entries: Object.freeze(
      [...state].sort(
        (left, right) =>
          right.endedAt - left.endedAt || left.id.localeCompare(right.id),
      ),
    ),
    corruptCount: options.corruptCount ?? 0,
  }));
  const deleteMock = vi.fn(async (id: string) => {
    const index = state.findIndex((entry) => entry.id === id);
    if (index < 0) return { status: "missing" as const };
    state.splice(index, 1);
    return { status: "deleted" as const };
  });
  const clearMock = vi.fn(async () => {
    const deleted = state.length;
    state.length = 0;
    return { status: "cleared" as const, deleted };
  });
  return {
    list: listMock,
    deleteEntry: deleteMock,
    clearAll: clearMock,
    listMock,
    deleteMock,
    clearMock,
  } as FakeStore;
}

afterEach(() => {
  cleanup();
  download.mockReset();
  copyText.mockClear();
});

describe("AgentRunHistoryPanel", () => {
  it("lists stored runs newest-first with timeline-consistent tone, relative time, proven edits, and a bounded goal prefix", async () => {
    const longGoal = "g".repeat(120);
    const store = fakeStore([
      makeEntry({
        id: "run-old",
        endedAt: NOW - 3 * 3_600_000,
        terminalStatus: "run-stopped",
        goalText: longGoal,
        telemetry: {
          ...makeEntry({ id: "x", endedAt: 0 }).telemetry,
          provenMutations: 1,
        } as AgentRunHistoryEntryV1["telemetry"],
      }),
      makeEntry({ id: "run-new", endedAt: NOW - 5 * 60_000 }),
    ]);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    const list = await screen.findByRole("list", { name: "Stored Agent Runs" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);

    // Newest first with the completed tone and relative end time.
    expect(rows[0]!.textContent).toContain("Completed");
    expect(rows[0]!.textContent).toContain("5 minutes ago");
    expect(rows[0]!.textContent).toContain("2 proven edits");
    expect(rows[0]!.textContent).toContain("Brighten the sky");

    // Stopped runs use the timeline's yellow "Stopped Safely" tone.
    expect(rows[1]!.textContent).toContain("Stopped Safely");
    expect(rows[1]!.textContent).toContain("3 hours ago");
    expect(rows[1]!.textContent).toContain("1 proven edit");
    const stoppedButton = within(rows[1]!).getByRole("button");
    expect(stoppedButton.getAttribute("data-run-tone")).toBe("stopped");

    // Goal prefix is bounded to 80 chars including the ellipsis.
    expect(rows[1]!.textContent).toContain(`${"g".repeat(79)}…`);
    expect(rows[1]!.textContent).not.toContain("g".repeat(80));

    // No cost or price figures anywhere.
    expect(screen.queryByText(/\$|price|cost/i)).toBeNull();
  });

  it("uses the danger tone for terminal statuses that need attention", async () => {
    const store = fakeStore([
      makeEntry({
        id: "run-bad",
        endedAt: NOW - 60_000,
        terminalStatus: "commit-state-uncertain",
      }),
    ]);
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    const list = await screen.findByRole("list", { name: "Stored Agent Runs" });
    const button = within(list).getByRole("button");
    expect(button.textContent).toContain("Needs Attention");
    expect(button.getAttribute("data-run-tone")).toBe("attention");
  });

  it("opens a keyboard-focused detail view that renders the stored receipt and supports copy and download", async () => {
    const store = fakeStore([makeEntry({ id: "run-new", endedAt: NOW - 60_000 })]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    await user.click(
      within(
        await screen.findByRole("list", { name: "Stored Agent Runs" }),
      ).getByRole("button"),
    );

    const back = screen.getByRole("button", { name: "Back to Stored Runs" });
    await waitFor(() => expect(document.activeElement).toBe(back));

    // Receipt detail: counts, journal, and inspections in the workspace idiom.
    expect(screen.getByText(/4\/12 turns/)).toBeTruthy();
    expect(screen.getByText(/2\/4 mutation authority/)).toBeTruthy();
    const journal = screen.getByRole("list", { name: "Stored run journal" });
    expect(journal.textContent).toContain(
      "Turn 1 · execution · gimpshop.set_layer_properties",
    );
    expect(journal.textContent).toContain("revision 3 → 4 · executed");
    expect(
      screen.getByRole("list", { name: "Stored run numeric inspections" })
        .textContent,
    ).toContain("Revision 4: image, 4096 samples");
    expect(screen.getByText(/Elapsed 1m 05s · 3 provider requests/)).toBeTruthy();
    expect(screen.getByText("Brighten the sky")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Copy Run Receipt" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(
        /Run receipt copied locally/,
      ),
    );
    expect(copyText).toHaveBeenCalledTimes(1);
    const copied = copyText.mock.calls[0]?.[0] as string;
    expect(copied).toContain('"version":"agent-run-receipt-v1"');
    expect(copied).not.toContain("Brighten the sky");

    await user.click(
      screen.getByRole("button", { name: "Download Run Receipt" }),
    );
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]?.[1]).toBe(
      "gimpshop-agent-run-receipt-run-new.json",
    );

    // Back returns focus to the list heading.
    await user.click(back);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Agent Run History" }),
      ),
    );
  });

  it("returns only the stored goal text through the Use as New Goal callback", async () => {
    const store = fakeStore([
      makeEntry({
        id: "run-new",
        endedAt: NOW - 60_000,
        goalText: "Add gentle warmth to the portrait",
      }),
    ]);
    const onUseAsGoal = vi.fn();
    const user = userEvent.setup();
    render(
      <AgentRunHistoryPanel
        now={() => NOW}
        onUseAsGoal={onUseAsGoal}
        store={store}
      />,
    );

    await user.click(
      within(
        await screen.findByRole("list", { name: "Stored Agent Runs" }),
      ).getByRole("button"),
    );
    await user.click(screen.getByRole("button", { name: "Use as New Goal" }));

    expect(onUseAsGoal).toHaveBeenCalledExactlyOnceWith(
      "Add gentle warmth to the portrait",
    );
    expect(store.deleteMock).not.toHaveBeenCalled();
    expect(store.clearMock).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(
      /No run started and no consent was granted/,
    );
  });

  it("hides the Use as New Goal action when no callback is provided", async () => {
    const store = fakeStore([makeEntry({ id: "run-new", endedAt: NOW - 60_000 })]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await user.click(
      within(
        await screen.findByRole("list", { name: "Stored Agent Runs" }),
      ).getByRole("button"),
    );
    expect(screen.queryByRole("button", { name: "Use as New Goal" })).toBeNull();
  });

  it("deletes one stored run only after an explicit confirmation", async () => {
    const store = fakeStore([
      makeEntry({ id: "run-new", endedAt: NOW - 60_000 }),
      makeEntry({ id: "run-old", endedAt: NOW - 3_600_000 }),
    ]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    const list = await screen.findByRole("list", { name: "Stored Agent Runs" });
    await user.click(within(list).getAllByRole("button")[0]!);
    await user.click(screen.getByRole("button", { name: "Delete Stored Run" }));

    const dialog = screen.getByRole("alertdialog", {
      name: "Delete Stored Run?",
    });
    expect(dialog.textContent).toContain("goal text are removed permanently");

    // Cancelling deletes nothing.
    await user.click(screen.getByRole("button", { name: "Keep Stored Run" }));
    expect(store.deleteMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete Stored Run" }));
    await user.click(screen.getByRole("button", { name: "Delete Run" }));

    await waitFor(() =>
      expect(store.deleteMock).toHaveBeenCalledExactlyOnceWith("run-new"),
    );
    const refreshed = await screen.findByRole("list", {
      name: "Stored Agent Runs",
    });
    expect(within(refreshed).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toMatch(
      /Deleted the stored run, including its goal text/,
    );
  });

  it("clears all stored runs only after an explicit confirmation", async () => {
    const store = fakeStore([
      makeEntry({ id: "run-new", endedAt: NOW - 60_000 }),
      makeEntry({ id: "run-old", endedAt: NOW - 3_600_000 }),
    ]);
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    await screen.findByRole("list", { name: "Stored Agent Runs" });
    await user.click(
      screen.getByRole("button", { name: "Clear All Stored Runs" }),
    );
    expect(store.clearMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete All Runs" }));

    await waitFor(() => expect(store.clearMock).toHaveBeenCalledTimes(1));
    await screen.findByText(/No stored runs yet/);
    expect(screen.getByRole("status").textContent).toMatch(
      /Deleted all stored runs/,
    );
  });

  it("shows a calm History unavailable state instead of an error and can retry", async () => {
    const entries = [makeEntry({ id: "run-new", endedAt: NOW - 60_000 })];
    const listMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: "unavailable" as const,
        reason: "IndexedDB is unavailable",
      })
      .mockResolvedValue({
        status: "listed" as const,
        entries,
        corruptCount: 0,
      });
    const store: AgentRunHistoryPanelStore = {
      list: listMock,
      deleteEntry: vi.fn(),
      clearAll: vi.fn(),
    } as unknown as AgentRunHistoryPanelStore;
    const user = userEvent.setup();
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);

    await screen.findByText(/History unavailable/);
    expect(screen.queryByRole("alert")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    const list = await screen.findByRole("list", { name: "Stored Agent Runs" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  });

  it("counts undecodable rows without rendering them", async () => {
    const store = fakeStore(
      [makeEntry({ id: "run-new", endedAt: NOW - 60_000 })],
      { corruptCount: 2 },
    );
    render(<AgentRunHistoryPanel now={() => NOW} store={store} />);
    await screen.findByText(/2 stored runs could not be read and were skipped/);
  });
});
