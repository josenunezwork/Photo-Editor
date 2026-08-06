/// <reference types="vite/client" />

// Build identity, injected at compile time by the `define` block in
// vite.config.ts (and mirrored in vitest.config.ts for the test env).
declare const __APP_VERSION__: string;
declare const __BUILD_SHA__: string;
/** Build-time local-dev capability flag; never contains provider configuration. */
declare const __LOCAL_AGENT_RUNS__: boolean;
/** Build-time flag for the dev companion's MCP external-command inbox poll. */
declare const __LOCAL_MCP_INBOX__: boolean;
