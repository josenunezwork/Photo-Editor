/// <reference types="vite/client" />

// Build identity, injected at compile time by the `define` block in
// vite.config.ts (and mirrored in vitest.config.ts for the test env).
declare const __APP_VERSION__: string;
declare const __BUILD_SHA__: string;
/** The local checkout for engine setup; shipped builds carry no machine path. */
declare const __DEV_ENGINE_REPOSITORY_FOLDER__: string | null;
/** Build-time Agent Run UI flag; default-on and independent of dev-server mode. */
declare const __AGENT_RUNS__: boolean;
/** Build-time local companion flag; true only for an explicitly enabled dev server. */
declare const __LOCAL_AI_COMPANION__: boolean;
/** Build-time flag for the dev companion's MCP external-command inbox poll. */
declare const __LOCAL_MCP_INBOX__: boolean;
/**
 * Build-time flag for the ADR 0046 BYO-key browser provider transports. True
 * only in the `agentic` artifact; false everywhere else, which is what keeps a
 * provider endpoint string out of the standalone and hosted builds entirely.
 */
declare const __AGENTIC_PROVIDERS__: boolean;

interface ImportMetaEnv {
  /**
   * `'true'` only in the fleet's driver build; installs the test-only agent driver
   * (src/driver). Unset in every default, hosted and packaged build.
   */
  readonly VITE_GIMPSHOP_DRIVER?: string;
}
