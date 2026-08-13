// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ProposalPreviewControls } from "./ProposalPreviewControls";

afterEach(cleanup);

function renderControls(
  overrides: Partial<Parameters<typeof ProposalPreviewControls>[0]> = {},
) {
  return render(
    <ProposalPreviewControls
      busy={false}
      compareStrengthsRef={() => undefined}
      image={null}
      notice={null}
      onCompareStrengths={() => undefined}
      onPreview={() => undefined}
      {...overrides}
    />,
  );
}

describe("ProposalPreviewControls preview dimensions", () => {
  // At the Agent Run column's 380px minimum, JSX whitespace between the
  // width, the ×, the height, and the unit let a wrap land INSIDE the value —
  // "476 ×" on one line, "152 px." on the next. The dimensions are one value
  // and must break as one token.
  it("keeps the width × height px value unbreakable", () => {
    renderControls({ image: { dataUrl: "data:image/png;base64,UFJFVklFVw==", width: 476, height: 152 } });
    const caption = screen.getByText(/Uncommitted preview:/);
    const pair = Array.from(caption.querySelectorAll("span")).find(
      (span) => (span.textContent ?? "").trim() === "476 × 152 px",
    );
    expect(pair, "the value+unit pair lives in its own span").toBeTruthy();
    expect((pair as HTMLSpanElement).className.split(" ")).toContain("whitespace-nowrap");
    // The sentence around it still reads as one line of prose.
    expect((caption.textContent ?? "").replace(/\s+/g, " ")).toContain(
      "Uncommitted preview: 476 × 152 px. Approving above is still the only way to apply this edit.",
    );
  });

  it("renders no dimension caption without an image", () => {
    renderControls();
    expect(screen.queryByText(/Uncommitted preview:/)).toBeNull();
    // The reassurance copy and both local actions are still present.
    expect(screen.getByRole("button", { name: "Preview" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Compare Strengths" })).toBeTruthy();
  });
});
