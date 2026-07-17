/// <reference types="vite/client" />

// Build identity, injected at compile time by the `define` block in
// vite.config.ts (and mirrored in vitest.config.ts for the test env).
declare const __APP_VERSION__: string;
declare const __BUILD_SHA__: string;
