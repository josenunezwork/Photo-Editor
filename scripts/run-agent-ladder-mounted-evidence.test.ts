import { describe, expect, it, vi } from "vitest";
import { MOUNTED_EVIDENCE_OUTPUT, isDirectMountedEvidenceEntry, parseMountedEvidenceArguments, runMountedEvidence } from "./run-agent-ladder-mounted-evidence";

describe("mounted evidence fixed launcher", () => {
  it("accepts no injected arguments and rejects every override", () => { expect(parseMountedEvidenceArguments([])).toBe(true); expect(parseMountedEvidenceArguments(["--grep", ".*"])).toBe(false); });
  it("recognizes the vite-node direct entry seam", () => expect(isDirectMountedEvidenceEntry("node_modules/vite-node/vite-node.mjs", new URL("./run-agent-ladder-mounted-evidence.ts", import.meta.url).href)).toBe(true));
  it("launches exactly the allowlisted spec with a per-run correlation environment", async () => { const child = { once: vi.fn((event: string, listener: (code?: number) => void) => { if (event === "exit") listener(0); return child; }) }; const launch = vi.fn(() => child); await expect(runMountedEvidence([], { SAFE: "yes" }, launch as never, async () => "{}")).resolves.toBe(1); expect(launch).toHaveBeenCalledWith(process.execPath, expect.arrayContaining(["--config=playwright.agent.config.ts", "tests/e2e/agent-run-evidence-ladder.browser.spec.ts"]), expect.objectContaining({ shell: false, env: expect.objectContaining({ GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SOURCE_DIGEST: expect.stringMatching(/^[a-f0-9]{64}$/u), GIMPSHOP_AGENT_MOUNTED_EVIDENCE_SPEC_DIGEST: expect.stringMatching(/^[a-f0-9]{64}$/u) }) })); });
});
