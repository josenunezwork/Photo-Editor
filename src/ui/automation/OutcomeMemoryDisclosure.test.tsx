// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_OUTCOME_MEMORY_PROFILE, OutcomeMemoryDisclosure } from "./OutcomeMemoryDisclosure";

afterEach(cleanup);

describe("OutcomeMemoryDisclosure", () => {
  it("is mounted consent-off by default and exposes the exact anonymized disclosure", () => {
    render(<OutcomeMemoryDisclosure consented={false} onConsentChange={vi.fn()} onProfileChange={vi.fn()} profile={DEFAULT_OUTCOME_MEMORY_PROFILE} />);
    expect(screen.getByRole("checkbox", { name: /send these anonymized/i }).getAttribute("checked")).toBeNull();
    expect(screen.getByText(/no goal text, pixels, previews, names, IDs, coordinates, source digests, provider output, reasoning, or authority/i)).toBeTruthy();
  });

  it("is mounted consent-on only through the explicit per-request checkbox", () => {
    const onConsentChange = vi.fn();
    render(<OutcomeMemoryDisclosure consented={false} onConsentChange={onConsentChange} onProfileChange={vi.fn()} profile={DEFAULT_OUTCOME_MEMORY_PROFILE} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /send these anonymized/i }));
    expect(onConsentChange).toHaveBeenCalledWith(true);
  });
});
