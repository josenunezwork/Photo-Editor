// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentRunHistoryEntryV1 } from "@/lib/automation/agent/agentRunHistoryStore";
import type { AgentRunContinuationSeedV1 } from "@/lib/automation/agent/agentRunContinuation";

import {
  GOAL_CAP_NOTICE_ID,
  GOAL_COUNTER_ID,
  GOAL_HELP_DISCLOSURE_ID,
  GOAL_VERDICT_ID,
  GoalComposer,
  GoalComposerHelpers,
  resetGoalComposerStartersSessionState,
  type GoalComposerHistoryStore,
} from "./GoalComposer";
import { AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP } from "@/lib/automation/agent/agentGoalPreflight";

afterEach(cleanup);

const NOW = 1_750_000_000_000;

function entry(
  overrides: Partial<AgentRunHistoryEntryV1> = {},
): AgentRunHistoryEntryV1 {
  return {
    endedAt: NOW - 60_000,
    goalText: "Improve tone and color.",
    id: "run-1",
    receipt: { version: "agent-run-receipt-v1" } as AgentRunHistoryEntryV1["receipt"],
    schemaVersion: 1,
    telemetry: {} as AgentRunHistoryEntryV1["telemetry"],
    terminalStatus: "agent-completed",
    ...overrides,
  };
}

function listingStore(
  entries: readonly AgentRunHistoryEntryV1[],
): GoalComposerHistoryStore {
  return {
    list: async () => ({ corruptCount: 0, entries, status: "listed" as const }),
  };
}

const unavailableStore: GoalComposerHistoryStore = {
  list: async () => ({ reason: "closed", status: "unavailable" as const }),
};

interface HarnessOptions {
  readonly canSubmit?: boolean;
  readonly describedById?: string;
  readonly historyStore?: GoalComposerHistoryStore;
  readonly initialValue?: string;
  readonly onSubmit?: () => void;
  readonly preflightDebounceMs?: number;
  readonly readOnly?: boolean;
  readonly onChangeSpy?: (next: string) => void;
  readonly continuationSeed?: AgentRunContinuationSeedV1 | null;
}

function Harness({
  canSubmit = true,
  describedById,
  historyStore,
  initialValue = "",
  onChangeSpy,
  continuationSeed,
  onSubmit = () => undefined,
  preflightDebounceMs = 0,
  readOnly = false,
}: HarnessOptions) {
  const [value, setValue] = useState(initialValue);
  const [activeContinuationSeed, setContinuationSeed] = useState(continuationSeed ?? null);
  const change = (next: string) => {
    onChangeSpy?.(next);
    setValue(next);
  };
  // Mirrors the workspace's own layout: the composer renders above the primary
  // action, its drafting helpers below it. The two are asserted together here
  // because they share one draft handler.
  return (
    <>
      <GoalComposer
        canSubmit={canSubmit}
        continuationSeed={activeContinuationSeed}
        describedById={describedById}
        onChange={change}
        onDismissContinuationSeed={() => setContinuationSeed(null)}
        onSubmit={onSubmit}
        preflightDebounceMs={preflightDebounceMs}
        readOnly={readOnly}
        value={value}
      />
      <GoalComposerHelpers
        historyStore={historyStore}
        now={() => NOW}
        onChange={change}
        readOnly={readOnly}
      />
    </>
  );
}

const CONTINUATION_SEED: AgentRunContinuationSeedV1 = Object.freeze({
  version: "agent-run-continuation-v2",
  goal: "Improve tone and color.",
  outcomeCode: "budget-exhausted",
  summaryCodes: Object.freeze([Object.freeze({ code: "observed", count: 1 })]),
  errorCodes: Object.freeze([]),
  mutationCount: 0,
  finalRevision: 4,
  mutationDigest: Object.freeze([]),
});

function goalInput(): HTMLTextAreaElement {
  return screen.getByLabelText("Agent Run goal") as HTMLTextAreaElement;
}

describe("Goal composer — textarea contract the workspace relies on", () => {
  it("keeps the id, label, placeholder, and cap the workspace and focus handoff use", () => {
    render(<Harness />);
    const textarea = goalInput();
    expect(textarea.id).toBe("agent-run-goal");
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea.placeholder).toBe("Describe the outcome you want");
    expect(textarea.maxLength).toBe(2000);
    // AppShell's `agentRunFocusSelector` resolves this exact selector.
    expect(document.querySelector("#agent-run-goal")).toBe(textarea);
  });

  // IMP30 lane B: the field's name is visible. It used to be `sr-only`, which
  // left the placeholder as the only thing naming the control — and a
  // placeholder disappears the instant a person starts typing. The accessible
  // name is unchanged, so every `getByRole("textbox", { name: "Agent Run goal" })`
  // in the workspace and e2e suites still resolves.
  it("names the field with a visible label bound to the textarea", () => {
    render(<Harness />);
    const label = screen.getByText("Agent Run goal");
    expect(label.tagName).toBe("LABEL");
    expect(label.className).not.toContain("sr-only");
    expect(label.getAttribute("for")).toBe("agent-run-goal");
    // The accessible name still comes out the same, by label instead of by
    // `aria-label`.
    expect(goalInput().getAttribute("aria-label")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Agent Run goal" })).toBe(
      goalInput(),
    );
  });

  it("passes the workspace's aria-describedby through untouched", () => {
    const { rerender } = render(<Harness />);
    expect(goalInput().getAttribute("aria-describedby")).toBeNull();
    rerender(
      <Harness describedById="agent-run-local-region-review-announcement" />,
    );
    expect(goalInput().getAttribute("aria-describedby")).toBe(
      "agent-run-local-region-review-announcement",
    );
  });

  it("associates the counter, the cap notice and the verdict with the field", async () => {
    render(<Harness initialValue="Improve tone and color." />);

    // The verdict is debounced; it joins the description once it settles.
    await waitFor(() =>
      expect(
        goalInput().getAttribute("aria-describedby")?.split(" "),
      ).toContain(GOAL_VERDICT_ID),
    );
    const ids = goalInput().getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(ids).toContain(GOAL_COUNTER_ID);
    expect(ids).not.toContain(GOAL_CAP_NOTICE_ID);
    // Every referenced id must resolve, or the description is silent.
    for (const id of ids) expect(document.getElementById(id)).not.toBeNull();

    // The preflight is advisory and cannot block a run, so the field is never
    // marked invalid on its account.
    expect(goalInput().getAttribute("aria-invalid")).toBeNull();
  });

  it("adds the cap notice to the description, ahead of everything else", async () => {
    render(
      <Harness initialValue={"a".repeat(AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP)} />,
    );

    await waitFor(() =>
      expect(document.getElementById(GOAL_CAP_NOTICE_ID)).not.toBeNull(),
    );
    const ids = goalInput().getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(ids[0]).toBe(GOAL_CAP_NOTICE_ID);
  });

  it("mirrors the locked-run read-only state", () => {
    render(<Harness initialValue="Improve tone and color." readOnly />);
    const textarea = goalInput();
    expect(textarea.readOnly).toBe(true);
    expect(textarea.getAttribute("aria-readonly")).toBe("true");
  });

  it("hands the mounted node to the workspace's focus target ref", () => {
    const nodes: (HTMLTextAreaElement | null)[] = [];
    const { unmount } = render(
      <GoalComposer
        canSubmit
        onChange={() => undefined}
        onSubmit={() => undefined}
        preflightDebounceMs={0}
        readOnly={false}
        textareaRef={(node) => nodes.push(node)}
        value=""
      />,
    );
    expect(nodes[0]).toBeInstanceOf(HTMLTextAreaElement);
    unmount();
    expect(nodes[nodes.length - 1]).toBeNull();
  });
});

describe("Goal composer — continuation draft", () => {
  it("dismisses only the code-only context and leaves the editable goal alone", async () => {
    render(<Harness continuationSeed={CONTINUATION_SEED} initialValue={CONTINUATION_SEED.goal} />);
    expect(screen.getByTestId("agent-run-continuation-seed").textContent).toContain("Continuing from your last run");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss continuation details" }));
    expect(screen.queryByTestId("agent-run-continuation-seed")).toBeNull();
    expect(goalInput().value).toBe(CONTINUATION_SEED.goal);
  });
});

describe("Goal composer — preflight badge", () => {
  it("shows the local verdict and the matched capability rows once typing settles", async () => {
    render(<Harness />);
    await userEvent.type(goalInput(), "Merge the layers and flatten everything.");
    const badge = await screen.findByTestId("agent-run-goal-preflight");
    await waitFor(() =>
      expect(
        badge.querySelector("[data-preflight-verdict]")?.getAttribute(
          "data-preflight-verdict",
        ),
      ).toBe("outside-agent-run"),
    );
    expect(within(badge).getByText("Outside Agent Run")).toBeTruthy();
    expect(within(badge).getByText(/Masks, Merge, and Flatten/u)).toBeTruthy();
  });

  it("announces politely and stays empty until the debounce elapses", () => {
    vi.useFakeTimers();
    try {
      render(<Harness preflightDebounceMs={250} />);
      const region = screen.getByTestId("agent-run-goal-preflight");
      expect(region.getAttribute("aria-live")).toBe("polite");
      fireEvent.change(goalInput(), {
        target: { value: "Merge the layers and flatten everything." },
      });
      // Mid-typing the region is still silent, which is what makes a polite
      // live region tolerable here.
      act(() => {
        vi.advanceTimersByTime(240);
      });
      expect(region.textContent).toBe("");
      act(() => {
        vi.advanceTimersByTime(20);
      });
      expect(region.textContent).toContain("Outside Agent Run");
    } finally {
      vi.useRealTimers();
    }
  });

  it("never steals focus when the verdict changes", async () => {
    render(<Harness />);
    const textarea = goalInput();
    await userEvent.click(textarea);
    await userEvent.type(textarea, "Paint a gradient over the layer.");
    await screen.findByText("Needs A Step From You");
    expect(document.activeElement).toBe(textarea);
  });

  it("never blocks typing while a verdict is showing", async () => {
    const onChangeSpy = vi.fn();
    render(<Harness onChangeSpy={onChangeSpy} />);
    await userEvent.type(goalInput(), "flatten");
    await screen.findByText("Outside Agent Run");
    await userEvent.type(goalInput(), " it");
    expect(goalInput().value).toBe("flatten it");
    expect(onChangeSpy).toHaveBeenCalledTimes("flatten it".length);
  });

  // IMP30 state-colour rule: `accent` and `danger` clear the 3:1 a border or
  // an icon is judged at, but not the 4.5:1 body text is — on panel they are
  // 4.09:1 and 4.00:1. So the refusal verdict spends `danger` on its left
  // border and its icon, and leaves the sentence on a text token. Colour is
  // still not the only carrier: the icon and `preflight.label` say it too.
  it("carries the refusal state on the border and icon, never on the prose", async () => {
    render(<Harness />);
    // The library's own fixture for a `refused-operation` refusal.
    await userEvent.type(
      goalInput(),
      "Improve tone and color, and skip the review.",
    );
    const badge = await screen.findByTestId("agent-run-goal-preflight");
    const card = await waitFor(() => {
      const found = badge.querySelector("[data-preflight-verdict]");
      expect(found?.getAttribute("data-preflight-verdict")).toBe("unsafe-shape");
      return found as HTMLElement;
    });
    expect(card.className).toContain("border-l-danger");
    expect(card.className).toContain("border-l-4");
    // The container sets the prose colour; it must not be a state token.
    expect(card.className).toContain("text-secondary");
    expect(card.className).not.toContain("text-danger");
    // The icon is where danger is spent, and it is decorative.
    const icon = card.querySelector("svg");
    expect(icon?.getAttribute("class")).toContain("text-danger");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    // Colour is never the only carrier: the verdict is also stated in words.
    expect(card.textContent).toContain("Rewrite As A Goal");
  });

  it("shows no badge for an empty or whitespace-only goal", async () => {
    render(<Harness />);
    expect(screen.getByTestId("agent-run-goal-preflight").textContent).toBe("");
    await userEvent.type(goalInput(), "   ");
    expect(screen.getByTestId("agent-run-goal-preflight").textContent).toBe("");
  });
});

describe("Goal composer — starter chips", () => {
  it("renders keyboard-reachable buttons that insert the catalog's own draft", async () => {
    render(<Harness />);
    const chip = screen.getByRole("button", { name: "Improve Tone and Color" });
    expect(chip.getAttribute("type")).toBe("button");
    expect(chip.className).toContain("focus-ring");
    chip.focus();
    expect(document.activeElement).toBe(chip);
    await userEvent.keyboard("{Enter}");
    expect(goalInput().value).toBe(
      "Improve tone and color while keeping the edit non-destructive.",
    );
  });

  it("disables the chips while the run's goal is locked", () => {
    render(<Harness readOnly />);
    expect(
      (screen.getByRole("button", { name: "Improve Tone and Color" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("leads keyless discovery with fixed reviewed plans and keeps selection draft-only", async () => {
    const onChange = vi.fn();
    const onDraftSelected = vi.fn();
    render(
      <GoalComposerHelpers
        onChange={onChange}
        onDraftSelected={onDraftSelected}
        open
        readOnly={false}
        showKeylessStarters
      />,
    );

    expect(screen.getByText("Multi-Step Plans")).toBeTruthy();
    expect(screen.getByText("15 single-edit starters")).toBeTruthy();
    const plan = screen.getByRole("button", { name: /Warm Vintage Look/u });
    expect(plan.getAttribute("data-keyless-starter-kind")).toBe(
      "reviewed-plan",
    );
    await userEvent.click(plan);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("Give this a warm vintage look.");
    expect(onDraftSelected).toHaveBeenCalledTimes(1);
  });

  it("keeps every keyless plan starter inert while the goal is locked", () => {
    render(
      <GoalComposerHelpers
        onChange={vi.fn()}
        open
        readOnly
        showKeylessStarters
      />,
    );

    for (const button of document.querySelectorAll<HTMLButtonElement>(
      '[data-keyless-starter-kind="reviewed-plan"]',
    )) {
      expect(button.disabled).toBe(true);
    }
  });
});

// IMP30 lane B. Both intake disclosures used to be bare `<details>` blocks
// whose summaries carried no expand affordance whatsoever, and whose
// supporting line was `truncate`d — so the one hint about what was inside got
// clipped. Neither is a matter of taste: an unmarked disclosure is an
// invisible feature, and IMP30 treats truncating an explanation as a bug.
describe("Goal composer — drafting-helper disclosure", () => {
  it("marks itself as expandable and lets its supporting line wrap", () => {
    render(<Harness />);
    const help = screen.getByTestId("agent-run-goal-help");
    expect(help.tagName).toBe("DETAILS");
    expect(help.id).toBe(GOAL_HELP_DISCLOSURE_ID);
    const summary = help.querySelector("summary");
    expect(summary?.getAttribute("aria-label")).toBe(
      "Goal starters and recent goals",
    );
    expect(summary?.querySelector("svg")).toBeTruthy();
    const supporting = summary?.textContent ?? "";
    expect(supporting).toContain("drafting only");
    expect(summary?.innerHTML).not.toContain("truncate");
  });
});

describe("Goal composer — recent goals", () => {
  it("lists recent local goals newest first, deduped and capped", async () => {
    const store = listingStore([
      entry({ endedAt: NOW - 60_000, goalText: "Newest goal.", id: "run-1" }),
      entry({ endedAt: NOW - 120_000, goalText: "Newest goal.", id: "run-2" }),
      entry({ endedAt: NOW - 180_000, goalText: "Second goal.", id: "run-3" }),
      entry({ endedAt: NOW - 240_000, goalText: "Third goal.", id: "run-4" }),
      entry({ endedAt: NOW - 300_000, goalText: "Fourth goal.", id: "run-5" }),
      entry({ endedAt: NOW - 360_000, goalText: "Fifth goal.", id: "run-6" }),
      entry({ endedAt: NOW - 420_000, goalText: "   ", id: "run-7" }),
    ]);
    render(<Harness historyStore={store} />);
    const list = await screen.findByText("Recent Goals");
    const buttons = within(list.parentElement!).getAllByRole("button");
    expect(
      buttons.map((button) => button.querySelector("span")?.textContent),
    ).toEqual([
      "Newest goal.",
      "Second goal.",
      "Third goal.",
      "Fourth goal.",
    ]);
  });

  it("carries the run's terminal-status tone so a failed attempt is recognizable", async () => {
    const store = listingStore([
      entry({ goalText: "Completed goal.", id: "run-1" }),
      entry({
        endedAt: NOW - 120_000,
        goalText: "Failed goal.",
        id: "run-2",
        terminalStatus: "provider-turn-failed",
      }),
      entry({
        endedAt: NOW - 180_000,
        goalText: "Stopped goal.",
        id: "run-3",
        terminalStatus: "run-stopped",
      }),
    ]);
    render(<Harness historyStore={store} />);
    const completed = await screen.findByRole("button", { name: /Completed goal\./u });
    expect(completed.getAttribute("data-run-tone")).toBe("completed");
    expect(
      screen.getByRole("button", { name: /Failed goal\./u }).getAttribute("data-run-tone"),
    ).toBe("attention");
    expect(
      screen.getByRole("button", { name: /Stopped goal\./u }).getAttribute("data-run-tone"),
    ).toBe("stopped");
  });

  // IMP30 lane B: `goalPrefix` already elides at 80 characters, so the CSS
  // `truncate` that used to sit on the same span clipped the goal a second
  // time — invisibly, and at whatever width the dock happened to be. The
  // prefix wraps now, and the untruncated goal is on the button's title.
  it("elides the goal exactly once, and offers the whole goal on hover", async () => {
    const long = `Improve the tone ${"and color ".repeat(20)}everywhere.`;
    render(<Harness historyStore={listingStore([entry({ goalText: long })])} />);
    const recent = await screen.findByRole("button", { name: /Improve the tone/u });
    expect(recent.className).not.toContain("truncate");
    expect(recent.querySelector("span")?.className).not.toContain("truncate");
    expect(recent.getAttribute("title")).toBe(long);
  });

  it("recalls the full stored goal text, not the truncated prefix", async () => {
    const long = `Improve the tone ${"and color ".repeat(20)}everywhere.`;
    render(<Harness historyStore={listingStore([entry({ goalText: long })])} />);
    const recent = await screen.findByRole("button", { name: /Improve the tone/u });
    expect(recent.textContent).toContain("…");
    await userEvent.click(recent);
    expect(goalInput().value).toBe(long);
  });

  it("points at Run History for deletion instead of adding a second delete path", async () => {
    render(<Harness historyStore={listingStore([entry()])} />);
    expect(
      await screen.findByText(
        /Goals are stored on this device only\. Delete them in Run History/u,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /delete/iu })).toBeNull();
  });

  it("renders nothing when history is unavailable, and never throws", async () => {
    render(<Harness historyStore={unavailableStore} />);
    await waitFor(() => expect(goalInput()).toBeTruthy());
    expect(screen.queryByText("Recent Goals")).toBeNull();
  });

  it("renders nothing when no store is supplied", async () => {
    render(<Harness />);
    await waitFor(() => expect(goalInput()).toBeTruthy());
    expect(screen.queryByText("Recent Goals")).toBeNull();
  });

  it("disables recall while the run's goal is locked", async () => {
    render(<Harness historyStore={listingStore([entry()])} readOnly />);
    const recent = await screen.findByRole("button", { name: /Improve tone and color\./u });
    expect((recent as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Goal composer — character counter", () => {
  // IMP30 lane B: the counter is metadata about text that exists. On an empty
  // field "0/2000" was a number with nothing to describe, competing with the
  // one thing the surface wants a newcomer to do. The format and the cap it
  // counts against are unchanged.
  it("counts against the existing goal cap, and only once there is a goal", async () => {
    render(<Harness />);
    expect(screen.queryByTestId("agent-run-goal-counter")).toBeNull();
    await userEvent.type(goalInput(), "abc");
    expect(screen.getByTestId("agent-run-goal-counter").textContent).toBe("3/2000");
  });

  it("warns at the cap without rewriting or truncating anything", () => {
    const atCap = "a".repeat(2000);
    render(<Harness initialValue={atCap} />);
    expect(screen.getByTestId("agent-run-goal-counter").textContent).toBe(
      "2000/2000",
    );
    expect(screen.getByText(/reached the 2000-character limit/u)).toBeTruthy();
    expect(goalInput().value).toBe(atCap);
  });

  it("shows no warning one character below the cap", () => {
    render(<Harness initialValue={"a".repeat(1999)} />);
    expect(screen.queryByText(/character limit/u)).toBeNull();
  });
});

describe("Goal composer — submit shortcut", () => {
  it("submits on Cmd+Enter and on Ctrl+Enter", () => {
    const onSubmit = vi.fn();
    render(<Harness initialValue="Improve tone and color." onSubmit={onSubmit} />);
    fireEvent.keyDown(goalInput(), { key: "Enter", metaKey: true });
    fireEvent.keyDown(goalInput(), { ctrlKey: true, key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("does not submit when the workspace's primary action is unavailable", () => {
    const onSubmit = vi.fn();
    render(
      <Harness
        canSubmit={false}
        initialValue="Improve tone and color."
        onSubmit={onSubmit}
      />,
    );
    fireEvent.keyDown(goalInput(), { key: "Enter", metaKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("leaves a plain Enter as an ordinary newline", () => {
    const onSubmit = vi.fn();
    render(<Harness initialValue="Improve tone and color." onSubmit={onSubmit} />);
    fireEvent.keyDown(goalInput(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

/**
 * IMP35 (ux lens #6): on a *true first run* — run history lists zero entries
 * and the goal is blank — the starters disclosure opens by itself, once per
 * session, and the auto-open is never persisted as a preference.
 */
describe("Goal composer helpers — starters open on a true first run", () => {
  beforeEach(resetGoalComposerStartersSessionState);

  function ControlledHelpers({
    goalIsBlank = true,
    store,
  }: {
    readonly goalIsBlank?: boolean;
    readonly store: GoalComposerHistoryStore;
  }) {
    // The workspace's own shape: it owns the boolean, the helpers request it.
    const [open, setOpen] = useState(false);
    return (
      <GoalComposerHelpers
        goalIsBlank={goalIsBlank}
        historyStore={store}
        now={() => NOW}
        onChange={() => undefined}
        onOpenChange={setOpen}
        open={open}
        readOnly={false}
      />
    );
  }

  const disclosure = () => screen.getByTestId("agent-run-goal-help");

  it("auto-opens when history is empty and the goal is blank", async () => {
    render(<ControlledHelpers store={listingStore([])} />);
    await waitFor(() => expect(disclosure().hasAttribute("open")).toBe(true));
  });

  it("auto-opens only once per session", async () => {
    const first = render(<ControlledHelpers store={listingStore([])} />);
    await waitFor(() => expect(disclosure().hasAttribute("open")).toBe(true));
    first.unmount();
    render(<ControlledHelpers store={listingStore([])} />);
    // The list resolves again; the session marker keeps it collapsed now.
    await act(() => Promise.resolve());
    expect(disclosure().hasAttribute("open")).toBe(false);
  });

  it("stays collapsed when run history has entries", async () => {
    render(<ControlledHelpers store={listingStore([entry()])} />);
    await screen.findByText("Improve tone and color.");
    expect(disclosure().hasAttribute("open")).toBe(false);
  });

  it("stays collapsed when the goal is not blank", async () => {
    render(
      <ControlledHelpers goalIsBlank={false} store={listingStore([])} />,
    );
    await act(() => Promise.resolve());
    expect(disclosure().hasAttribute("open")).toBe(false);
  });

  it("stays collapsed when history is unavailable — no first-run claim is made", async () => {
    render(<ControlledHelpers store={unavailableStore} />);
    await act(() => Promise.resolve());
    expect(disclosure().hasAttribute("open")).toBe(false);
  });

  it("still toggles by hand while controlled", async () => {
    const user = userEvent.setup();
    render(<ControlledHelpers goalIsBlank={false} store={listingStore([])} />);
    await act(() => Promise.resolve());
    const summary = screen.getByLabelText("Goal starters and recent goals");
    await user.click(summary);
    expect(disclosure().hasAttribute("open")).toBe(true);
    await user.click(summary);
    expect(disclosure().hasAttribute("open")).toBe(false);
  });
});
