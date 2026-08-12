import { describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import {
  LIVE_BROWSER_EVALUATION_TEST_TITLES,
  exactLiveBrowserEvaluationTitlePattern,
  isDirectLiveBrowserEvaluationEntry,
  listsExactlyOneLiveBrowserEvaluation,
  mainLiveBrowserEvaluation,
  parseLiveBrowserEvaluationArguments,
  runLiveBrowserEvaluation,
} from "./agent-run-live-browser-eval";

const execFileAsync = promisify(execFile);

describe("live browser evaluation wrapper", () => {
  it("does not resolve/check or launch without both literal flags", async () => {
    const launch = vi.fn();
    const lines: string[] = [];
    expect(
      await runLiveBrowserEvaluation(
        ["--live"],
        { GEMINI_API_KEY: "must-not-leak" },
        launch as never,
        (line) => lines.push(line),
      ),
    ).toBe(2);
    expect(launch).not.toHaveBeenCalled();
    expect(lines.join()).not.toContain("must-not-leak");
  });
  it("strips wrapper flags and passes only one safe selector plus the evaluation opt-in environment", async () => {
    const child = {
      once: vi.fn((event: string, listener: (value?: number) => void) => {
        if (event === "exit") listener(0);
        return child;
      }),
    };
    const launch = vi.fn(() => child);
    expect(
      await runLiveBrowserEvaluation(
        [
          "--live",
          "--allow-remote-content",
          "--grep",
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ],
        { GEMINI_API_KEY: "not-printed", SAFE: "yes" },
        launch as never,
        undefined,
        async () => true,
      ),
    ).toBe(0);
    const call = launch.mock.calls[0]!;
    expect(call[1]).toEqual(
      expect.arrayContaining([
        "--grep",
        exactLiveBrowserEvaluationTitlePattern(
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ),
      ]),
    );
    expect(call[1]).not.toEqual(
      expect.arrayContaining(["--live", "--allow-remote-content"]),
    );
    expect(call[2]).toMatchObject({
      shell: false,
      env: expect.objectContaining({
        GIMPSHOP_AGENT_LIVE_BROWSER_EVAL: "1",
        GIMPSHOP_AGENT_LIVE_EXACT_WRAPPER: "1",
        GIMPSHOP_AGENT_LIVE_EXACT_TITLE:
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        SAFE: "yes",
      }),
    });
  });
  it("rejects unknown, repeated, and malformed Playwright overrides before launch", async () => {
    for (const args of [
      ["--live", "--allow-remote-content", "--headed"],
      ["--live", "--allow-remote-content", "--grep", "one", "-g", "two"],
      ["--live", "--allow-remote-content", "--grep", "--config=unsafe"],
      ["--live", "--allow-remote-content", "--grep", "live Gemini"],
      ["--live", "--allow-remote-content", "--grep", ".*"],
      ["--live", "--live", "--allow-remote-content"],
    ]) {
      const launch = vi.fn();
      const lines: string[] = [];
      expect(
        await runLiveBrowserEvaluation(
          args,
          { GEMINI_API_KEY: "must-not-leak" },
          launch as never,
          (line) => lines.push(line),
        ),
      ).toBe(2);
      expect(launch).not.toHaveBeenCalled();
      expect(lines).toEqual([
        JSON.stringify({
          status: "skipped",
          classification: "invalid-playwright-override",
        }),
      ]);
    }
  });
  it("requires exactly one known full test title", () => {
    expect(
      parseLiveBrowserEvaluationArguments(["--live", "--allow-remote-content"]),
    ).toBeNull();
    expect(
      parseLiveBrowserEvaluationArguments([
        "--live",
        "--allow-remote-content",
        "-g",
        LIVE_BROWSER_EVALUATION_TEST_TITLES[1],
      ]),
    ).toEqual({
      playwrightArgs: [
        "-g",
        exactLiveBrowserEvaluationTitlePattern(
          LIVE_BROWSER_EVALUATION_TEST_TITLES[1],
        ),
      ],
    });
  });
  it("uses an escaped title suffix and list-verifies exact selection", () => {
    const pattern = exactLiveBrowserEvaluationTitlePattern("live (one).*");
    expect(pattern).toBe("live \\(one\\)\\.\\*$");
    expect(new RegExp(pattern).test("live xoneZZ")).toBe(false);
    expect(new RegExp(pattern).test("qualified › live (one).*")).toBe(true);
    expect(
      listsExactlyOneLiveBrowserEvaluation(
        JSON.stringify({
          suites: [{ specs: [{ title: "live (one).*" }] }],
        }),
        "live (one).*",
      ),
    ).toBe(true);
    expect(
      listsExactlyOneLiveBrowserEvaluation(
        JSON.stringify({
          suites: [
            {
              specs: [
                { title: "prefix live (one).*" },
                { title: "live (one).*" },
              ],
            },
          ],
        }),
        "live (one).*",
      ),
    ).toBe(false);
  });
  it("provider-free discovery selects exactly one current allowlisted spec", async () => {
    const result = await execFileAsync(
      process.execPath,
      [
        "./node_modules/@playwright/test/cli.js",
        "test",
        "--config=playwright.agent-live.config.ts",
        "--list",
        "--reporter=json",
        "--grep",
        exactLiveBrowserEvaluationTitlePattern(
          LIVE_BROWSER_EVALUATION_TEST_TITLES[2],
        ),
      ],
      {
        cwd: process.cwd(),
        env: (() => {
          const providerFreeEnvironment = { ...process.env };
          delete providerFreeEnvironment.GEMINI_API_KEY;
          delete providerFreeEnvironment.GOOGLE_API_KEY;
          return providerFreeEnvironment;
        })(),
      },
    );
    expect(
      listsExactlyOneLiveBrowserEvaluation(
        result.stdout,
        LIVE_BROWSER_EVALUATION_TEST_TITLES[2],
      ),
    ).toBe(true);
  });
  it("refuses a failed provider-free selection before any live launch", async () => {
    const launch = vi.fn();
    const lines: string[] = [];
    expect(
      await runLiveBrowserEvaluation(
        [
          "--live",
          "--allow-remote-content",
          "--grep",
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ],
        { GEMINI_API_KEY: "not-printed" },
        launch as never,
        (line) => lines.push(line),
        async () => false,
      ),
    ).toBe(2);
    expect(launch).not.toHaveBeenCalled();
    expect(lines).toEqual([
      JSON.stringify({ status: "skipped", classification: "test-selection-invalid" }),
    ]);
  });
  it("scrubs provider keys from discovery and restores them only for admitted live launch", async () => {
    const listOutput = JSON.stringify({
      suites: [{ specs: [{ title: LIVE_BROWSER_EVALUATION_TEST_TITLES[0] }] }],
    });
    const listed = {
      once: vi.fn((event: string, listener: (value?: number) => void) => {
        if (event === "exit") listener(0);
        return listed;
      }),
      stdout: {
        on: vi.fn((event: string, listener: (value: string) => void) => {
          if (event === "data") listener(listOutput);
          return undefined;
        }),
      },
    };
    const executed = {
      once: vi.fn((event: string, listener: (value?: number) => void) => {
        if (event === "exit") listener(0);
        return executed;
      }),
    };
    const launch = vi.fn()
      .mockImplementationOnce(() => listed)
      .mockImplementationOnce(() => executed);
    expect(
      await runLiveBrowserEvaluation(
        [
          "--live",
          "--allow-remote-content",
          "--grep",
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ],
        { GEMINI_API_KEY: "gemini-sentinel", GOOGLE_API_KEY: "google-sentinel" },
        launch as never,
      ),
    ).toBe(0);
    const discoveryEnvironment = launch.mock.calls[0]![2].env as NodeJS.ProcessEnv;
    const liveEnvironment = launch.mock.calls[1]![2].env as NodeJS.ProcessEnv;
    expect(discoveryEnvironment.GEMINI_API_KEY).toBeUndefined();
    expect(discoveryEnvironment.GOOGLE_API_KEY).toBeUndefined();
    expect(liveEnvironment).toMatchObject({
      GEMINI_API_KEY: "gemini-sentinel",
      GOOGLE_API_KEY: "google-sentinel",
      GIMPSHOP_AGENT_LIVE_BROWSER_EVAL: "1",
      GIMPSHOP_AGENT_LIVE_EXACT_WRAPPER: "1",
      GIMPSHOP_AGENT_LIVE_EXACT_TITLE:
        LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
    });
  });
  it("uses a direct entry seam rather than ambient VITEST suppression", () => {
    const moduleUrl = new URL("./agent-run-live-browser-eval.ts", import.meta.url)
      .href;
    expect(
      isDirectLiveBrowserEvaluationEntry(
        "scripts/agent-run-live-browser-eval.ts",
        moduleUrl,
      ),
    ).toBe(true);
    expect(isDirectLiveBrowserEvaluationEntry("vitest", moduleUrl)).toBe(false);
    expect(
      isDirectLiveBrowserEvaluationEntry(
        "node_modules/vite-node/vite-node.mjs",
        moduleUrl,
      ),
    ).toBe(true);
  });
  it("runs the explicit command seam even when VITEST is set", async () => {
    const lines: string[] = [];
    const priorExitCode = process.exitCode;
    try {
      expect(
        await mainLiveBrowserEvaluation(
          ["--live"],
          { VITEST: "1" },
          vi.fn() as never,
          (line) => lines.push(line),
        ),
      ).toBe(2);
      expect(lines).toEqual([
        JSON.stringify({
          status: "skipped",
          classification: "invalid-playwright-override",
        }),
      ]);
    } finally {
      process.exitCode = priorExitCode;
    }
  });
  it("does not silently succeed for a direct npm command when VITEST is set", async () => {
    const command = process.platform === "win32" ? "npm.cmd" : "npm";
    const sanitizedEnv = { ...process.env, VITEST: "1" };
    delete sanitizedEnv.GEMINI_API_KEY;
    delete sanitizedEnv.GOOGLE_API_KEY;
    await expect(
      execFileAsync(
        command,
        [
          "run",
          "automation:agent-gemini-browser-eval",
          "--",
          "--live",
          "--allow-remote-content",
          "--grep",
          LIVE_BROWSER_EVALUATION_TEST_TITLES[1],
        ],
        {
          cwd: process.cwd(),
          env: sanitizedEnv,
        },
      ),
    ).rejects.toMatchObject({
      code: 2,
      stdout: expect.stringContaining("provider-key-unavailable"),
    });
  });
  it("keeps default runs artifact-free and makes source, ledger, and opt-in evidence gates explicit", () => {
    const config = readFileSync(
      new URL("../playwright.agent-live.config.ts", import.meta.url),
      "utf8",
    );
    const spec = readFileSync(
      new URL("../tests/e2e/agent-run.live-gemini.spec.ts", import.meta.url),
      "utf8",
    );
    expect(config).toMatch(/screenshot:\s*["']off["']/u);
    expect(config).toMatch(/preserveOutput:\s*["']never["']/u);
    expect(config).toMatch(/serviceWorkers:\s*["']block["']/u);
    expect(config).toMatch(/trace:\s*["']off["']/u);
    expect(config).toMatch(/video:\s*["']off["']/u);
    expect(spec).toContain(
      'process.env.GIMPSHOP_AGENT_LIVE_BROWSER_EVAL !== "1"',
    );
    expect(spec).toContain(
      'process.env.GIMPSHOP_AGENT_LIVE_EXACT_WRAPPER !== "1"',
    );
    expect(spec).toContain("process.env.GIMPSHOP_AGENT_LIVE_EXACT_TITLE");
    expect(spec.indexOf('context.route("**/*"')).toBeLessThan(
      spec.indexOf('await page.goto("/")'),
    );
    expect(spec).toContain(
      'const LIVE_EVALUATION_ORIGIN = "http://127.0.0.1:4197"',
    );
    expect(spec).toContain("url.origin !== LIVE_EVALUATION_ORIGIN");
    expect(spec).toContain(
      'const LIVE_EVALUATION_WEBSOCKET_ORIGIN = "ws://127.0.0.1:4197"',
    );
    expect(spec).toContain(
      "(url) => url.origin !== LIVE_EVALUATION_WEBSOCKET_ORIGIN",
    );
    expect(spec).toContain("ws.close()");
    expect(spec).not.toContain("connectToServer");
    expect(spec).toContain('"x-gimpshop-agent-eval-scenario"');
    expect(spec).toContain("upstreamGeminiRequestsMax: 2");
    expect(spec).toContain('name: "Gemini companion connected"');
    expect(spec).toContain('getByTestId("agent-run-source-gemini")');
    expect(spec).toContain('name: "Run ledger"');
    expect(spec).toContain("GIMPSHOP_AGENT_LIVE_EVIDENCE_RUN");
    expect(spec).toContain("GEMINI_API_KEY");
    expect(spec).toContain("GOOGLE_API_KEY");
    expect(spec).toContain("OPENAI_API_KEY");
    expect(spec).toContain("data:image");
    expect(spec).toContain('{ flag: "wx" }');
    expect(spec).toMatch(
      /test\.skip\(\s*"live Gemini proposes a well-formed operation-named plan for a composite goal"/u,
    );
    expect(spec).not.toContain("test.fail()");
    expect(spec).not.toContain("awaitAgentRunDispatchSlot");
    expect(spec).not.toContain("waitForTimeout");
  });
});
