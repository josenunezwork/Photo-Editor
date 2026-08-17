// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CreativeStudioRoot } from "./CreativeStudioRoot";
import { TooltipProvider } from "@/ui/primitives";

describe("CreativeStudioRoot", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it("keeps the local draft when hidden and reopened", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const view = render(<CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} />);
    await user.type(screen.getByPlaceholderText("Describe the audience, feeling, and non-negotiables"), "quiet confidence");
    view.rerender(<CreativeStudioRoot active={false} focusRequest={1} onClose={vi.fn()} />);
    view.rerender(<CreativeStudioRoot active focusRequest={2} onClose={vi.fn()} />);
    expect(screen.getByDisplayValue("quiet confidence")).toBeTruthy();
  });

  it("moves from a brief through skipped references to explicit direction approval", async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} />);
    await user.type(screen.getByPlaceholderText("Describe the audience, feeling, and non-negotiables"), "A clear campaign image");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "References" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("radio", { name: /Cinematic Atmosphere/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Approve Direction" }));
    expect(screen.getByRole("button", { name: "Direction Approved" })).toBeTruthy();
  });

  it("keeps Agent Run delivery honestly disabled without a checked controller", async () => {
    const user = userEvent.setup();
    render(<CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} />);
    await user.click(screen.getAllByRole("button", { name: /^Deliver/ })[0]);
    expect(screen.getByRole("button", { name: "Review Execution in Agent Run" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Nothing has been sent or changed/)).toBeTruthy();
  });

  it("shows a local image preview in the reference list and review dialog", async () => {
    const createObjectURL = vi.fn(() => "blob:reference-preview");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("Image", class { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
    const user = userEvent.setup();
    render(<TooltipProvider><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></TooltipProvider>);
    await user.click(screen.getAllByRole("button", { name: "References" })[0]);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Expected reference file input");
    await user.upload(input, new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], "mood.webp", { type: "image/webp" }));
    expect(screen.getByRole("img", { name: "Reference preview: mood.webp" }).getAttribute("src")).toBe("blob:reference-preview");
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByRole("dialog", { name: "Review Reference" })).toBeTruthy();
    expect(createObjectURL).toHaveBeenCalledOnce();
  });

  it("focuses Done and restores the exact Review opener after one Escape or Done", async () => {
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:focus-reference") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("Image", class { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
    const user = userEvent.setup();
    render(<TooltipProvider><CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} /></TooltipProvider>);
    await user.click(screen.getAllByRole("button", { name: "References" })[0]);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Expected reference file input");
    await user.upload(input, new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], "focus.webp", { type: "image/webp" }));
    const review = screen.getByRole("button", { name: "Review" });
    await user.click(review);
    const done = await screen.findByRole("button", { name: "Done" });
    await waitFor(() => expect(document.activeElement).toBe(done));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(review));
    expect(screen.queryByRole("dialog", { name: "Review Reference" })).toBeNull();
    expect(screen.getByLabelText("Creative Studio")).toBeTruthy();
    await user.click(review);
    await user.click(await screen.findByRole("button", { name: "Done" }));
    await waitFor(() => expect(document.activeElement).toBe(review));
  });

  it.each([{ mobile: false, name: "desktop" }, { mobile: true, name: "narrow" }])("contains forward and backward Tab traversal in the $name Studio layout", ({ mobile }) => {
    const nativeGetClientRects = HTMLElement.prototype.getClientRects;
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function getClientRects(this: HTMLElement): DOMRectList {
      const classes = typeof this.className === "string" ? this.className : "";
      const hidden = mobile ? classes.includes("sm:flex") : classes.includes("sm:hidden");
      return hidden ? [] as unknown as DOMRectList : [{ width: 1, height: 1 }] as unknown as DOMRectList;
    });
    const { container } = render(<CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} />);
    const root = container.querySelector<HTMLElement>("[data-creative-studio-root]");
    if (!root) throw new Error("Expected Studio root");
    const visible = Array.from(root.querySelectorAll<HTMLElement>("button, textarea, input")).filter((element) => element.getClientRects().length > 0 && !element.hasAttribute("disabled"));
    const first = visible[0]; const last = visible[visible.length - 1];
    if (!first || !last) throw new Error("Expected visible Studio controls");
    last.focus(); fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    first.focus(); fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    expect(root.contains(document.activeElement)).toBe(true);
    HTMLElement.prototype.getClientRects = nativeGetClientRects;
  });

  it("keeps spoofed, unsupported, and decode-failed files out of the local reference board", async () => {
    const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectURL });
    vi.stubGlobal("Image", class { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(value: string) { queueMicrotask(() => value.includes("decode") ? this.onerror?.() : this.onload?.()); } });
    const user = userEvent.setup({ applyAccept: false });
    render(<CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} />);
    await user.click(screen.getAllByRole("button", { name: "References" })[0]);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Expected reference file input");
    await user.upload(input, [
      new File([new Uint8Array([255, 216, 255])], "spoofed.png", { type: "image/png" }),
      new File([new Uint8Array([71, 73, 70])], "unsupported.gif", { type: "image/gif" }),
      new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], "decode.webp", { type: "image/webp" }),
    ]);
    await screen.findByText(/“spoofed.png” was not added because its file signature/);
    expect(screen.getByText(/“unsupported.gif” was not added because only PNG/)).toBeTruthy();
    expect(screen.getByText(/“decode.webp” was not added because the browser could not decode/)).toBeTruthy();
    expect(screen.queryByRole("img", { name: /spoofed|unsupported|decode/ })).toBeNull();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:decode.webp");
  });

  it("revokes removed URLs immediately and surviving URLs only when the workspace unmounts", async () => {
    const createObjectURL = vi.fn((file: File) => `blob:${file.name}`);
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectURL });
    vi.stubGlobal("Image", class { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
    const user = userEvent.setup();
    const view = render(<CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} />);
    await user.click(screen.getAllByRole("button", { name: "References" })[0]);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Expected reference file input");
    const webp = (name: string) => new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], name, { type: "image/webp" });
    await user.upload(input, [webp("first.webp"), webp("second.webp")]);
    await screen.findByRole("img", { name: "Reference preview: first.webp" });
    await user.click(screen.getByRole("button", { name: "Remove first.webp" }));
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:first.webp"));
    expect(revokeObjectURL).not.toHaveBeenCalledWith("blob:second.webp");
    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:second.webp");
  });

  it("marks an approval stale after its brief changes and keeps exactly one current step in each navigation", async () => {
    const user = userEvent.setup();
    render(<CreativeStudioRoot active focusRequest={1} onClose={vi.fn()} />);
    await user.type(screen.getByPlaceholderText("Describe the audience, feeling, and non-negotiables"), "First brief");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("radio", { name: /Editorial Clarity/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Approve Direction" }));
    await user.click(screen.getAllByRole("button", { name: "Brief" })[0]);
    await user.type(screen.getByPlaceholderText("Describe the audience, feeling, and non-negotiables"), " revised");
    await user.click(screen.getAllByRole("button", { name: "Refine" })[0]);
    expect(screen.getByRole("status").textContent).toContain("approved direction is stale");
    for (const navigation of screen.getAllByRole("navigation", { name: "Creative Studio stages" })) {
      expect(navigation.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    }
  });
});
