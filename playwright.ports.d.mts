// Types for `playwright.ports.mjs`, which the root Playwright configs import.
//
// The shared module has to be real JavaScript — `playwright.agent.servers.mjs`
// re-`fork`s itself as an ordinary Node child, which cannot load TypeScript —
// while `tsconfig.json` sets `allowJs: false`, so `tsconfig.scripts.json` can
// only see it through this declaration. Keep the two files in step: nothing
// checks that they agree.

/** The historical base. With `E2E_PORT_BASE` unset every port is today's literal. */
export declare const DEFAULT_E2E_PORT_BASE: number;

export interface E2EPortBand {
  /** Agent Run suite slots, `base + 14…17`. */
  agent: number[];
  /** The resolved, validated base itself. */
  base: number;
  /** Default-suite hosted slots, `base + 8…10`. */
  hosted: number[];
  /** Default-suite plain slots, `base + 0`, `+ 2`, `+ 3`. */
  plain: number[];
}

/**
 * Resolves `E2E_PORT_BASE` (default 4179). Throws a named error when the value
 * is not an integer in 1024–65000, or when a derived port would collide with
 * the docs (4180), live (4197), shipped (4294) or agentic (4295) servers.
 */
export declare function resolveE2EPortBase(
  environment?: Record<string, string | undefined>,
): number;

/** The resolved base with the three bands it derives. */
export declare function resolveE2EPorts(
  environment?: Record<string, string | undefined>,
): E2EPortBand;
