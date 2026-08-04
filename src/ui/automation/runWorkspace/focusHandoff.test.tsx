// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { useEffect } from "react";

import {
  applyFocusHandoff,
  readFocusHandoffTarget,
  useFocusHandoffs,
  type FocusHandoffScheduler,
  type FocusHandoffTarget,
} from "./focusHandoff";

afterEach(cleanup);

type Name = "primary" | "fallback" | "absent";

function stubTarget(): FocusHandoffTarget & {
  focusCalls: (FocusOptions | undefined)[];
  scrollCalls: (ScrollIntoViewOptions | undefined)[];
} {
  const focusCalls: (FocusOptions | undefined)[] = [];
  const scrollCalls: (ScrollIntoViewOptions | undefined)[] = [];
  return {
    focus: (options?: FocusOptions) => focusCalls.push(options),
    focusCalls,
    scrollCalls,
    scrollIntoView: (options?: ScrollIntoViewOptions) =>
      scrollCalls.push(options),
  };
}

describe("focus handoff resolution", () => {
  it("focuses a named target with a plain focus() when scrolling is not suppressed", () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === "primary" ? primary : null);
    expect(applyFocusHandoff<Name>("primary", read)).toBe(true);
    expect(primary.focusCalls).toEqual([undefined]);
    expect(primary.scrollCalls).toEqual([]);
  });

  it("passes preventScroll through only when the handoff asks for it", () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === "primary" ? primary : null);
    applyFocusHandoff<Name>({ preventScroll: true, target: "primary" }, read);
    expect(primary.focusCalls).toEqual([{ preventScroll: true }]);
  });

  it("scrolls the focused target into view after focusing it", () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === "primary" ? primary : null);
    applyFocusHandoff<Name>(
      {
        preventScroll: true,
        scrollIntoView: { block: "nearest" },
        target: "primary",
      },
      read,
    );
    expect(primary.focusCalls).toEqual([{ preventScroll: true }]);
    expect(primary.scrollCalls).toEqual([{ block: "nearest" }]);
  });

  it("falls through an ordered candidate list to the first mounted target", () => {
    const fallback = stubTarget();
    const read = (name: Name) => (name === "fallback" ? fallback : null);
    expect(
      applyFocusHandoff<Name>({ target: ["primary", "fallback"] }, read),
    ).toBe(true);
    expect(fallback.focusCalls).toEqual([undefined]);
  });

  it("prefers the earlier candidate when both are mounted", () => {
    const primary = stubTarget();
    const fallback = stubTarget();
    const read = (name: Name) =>
      name === "primary" ? primary : name === "fallback" ? fallback : null;
    applyFocusHandoff<Name>({ target: ["primary", "fallback"] }, read);
    expect(primary.focusCalls).toHaveLength(1);
    expect(fallback.focusCalls).toHaveLength(0);
  });

  it("reports no handoff for a null request or an unmounted target", () => {
    const read = () => null;
    expect(applyFocusHandoff<Name>(null, read)).toBe(false);
    expect(applyFocusHandoff<Name>("absent", read)).toBe(false);
    expect(readFocusHandoffTarget<Name>("absent", read)).toBeNull();
  });

  it("reads a candidate without moving focus", () => {
    const primary = stubTarget();
    const read = (name: Name) => (name === "primary" ? primary : null);
    expect(readFocusHandoffTarget<Name>("primary", read)).toBe(primary);
    expect(primary.focusCalls).toEqual([]);
  });
});

describe("useFocusHandoffs", () => {
  function Harness({
    schedule,
    onReady,
    showFallbackOnly = false,
  }: {
    readonly schedule: FocusHandoffScheduler;
    readonly onReady: (focus: ReturnType<typeof useFocusHandoffs<Name>>) => void;
    readonly showFallbackOnly?: boolean;
  }) {
    const focus = useFocusHandoffs<Name>(schedule);
    useEffect(() => onReady(focus), [focus, onReady]);
    return (
      <div>
        {showFallbackOnly ? null : (
          <button ref={focus.bind("primary")} type="button">
            Primary
          </button>
        )}
        <button ref={focus.bind("fallback")} type="button">
          Fallback
        </button>
      </div>
    );
  }

  it("hands focus to a bound element on the scheduled frame, not before", () => {
    const frames: (() => void)[] = [];
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => frames.push(callback)}
      />,
    );
    handles.current?.afterFrame({ preventScroll: true, target: "primary" });
    expect(document.activeElement).toBe(document.body);
    frames.forEach((frame) => frame());
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Primary" }),
    );
  });

  it("resolves a thunk handoff inside the frame so late bookkeeping wins", () => {
    const frames: (() => void)[] = [];
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => frames.push(callback)}
      />,
    );
    let pending: Name | null = "primary";
    handles.current?.afterFrame(() => {
      const next = pending;
      pending = null;
      return next;
    });
    pending = "fallback";
    frames.forEach((frame) => frame());
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Fallback" }),
    );
    expect(pending).toBeNull();
  });

  it("falls back to the next candidate when the preferred one is unmounted", () => {
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => callback()}
        showFallbackOnly
      />,
    );
    expect(handles.current?.now({ target: ["primary", "fallback"] })).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Fallback" }),
    );
  });

  it("keeps one stable ref callback per name so binding never re-runs", () => {
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => callback()}
      />,
    );
    expect(handles.current?.bind("primary")).toBe(handles.current?.bind("primary"));
    expect(handles.current?.bind("primary")).not.toBe(handles.current?.bind("fallback"));
  });

  it("forgets an unmounted target instead of focusing a detached node", () => {
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    const view = render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => callback()}
      />,
    );
    expect(handles.current?.peek("primary")).not.toBeNull();
    view.rerender(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={(callback) => callback()}
        showFallbackOnly
      />,
    );
    expect(handles.current?.peek("primary")).toBeNull();
    expect(handles.current?.now("primary")).toBe(false);
  });

  it("defaults to a real animation frame when no scheduler is injected", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation(() => 0);
    const handles: { current: ReturnType<typeof useFocusHandoffs<Name>> | null } =
      { current: null };
    render(
      <Harness
        onReady={(focus) => {
          handles.current = focus;
        }}
        schedule={undefined as unknown as FocusHandoffScheduler}
      />,
    );
    handles.current?.afterFrame("primary");
    expect(raf).toHaveBeenCalledTimes(1);
    raf.mockRestore();
  });
});
