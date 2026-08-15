// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ProposalOutcomeMemoryNote } from "./ProposalOutcomeMemoryNote";

describe("ProposalOutcomeMemoryNote", () => {
  it("is absent without a match and renders an inert, data-free note with one", () => {
    const { rerender } = render(<ProposalOutcomeMemoryNote presentation={null} />);
    expect(screen.queryByTestId("proposal-outcome-memory-note")).toBeNull();
    rerender(<ProposalOutcomeMemoryNote presentation={Object.freeze({
      heading: "Kept before on this device" as const,
      body: "You previously chose to keep this kind of reviewed local change. This example does not approve, alter, or run the current proposal." as const,
    })} />);
    const note = screen.getByTestId("proposal-outcome-memory-note");
    expect(note.getAttribute("role")).toBe("note");
    expect(note.getAttribute("aria-label")).toBeNull();
    expect(note.querySelectorAll("button, input, [tabindex]")).toHaveLength(0);
    expect(note.getAttribute("aria-live")).toBeNull();
    expect(note.textContent).not.toMatch(/digest|timestamp|receipt|goal|parameter/i);
  });
});
