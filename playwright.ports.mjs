// @ts-check
//
// The one place the two dev-server browser suites decide which TCP ports they
// bind. `playwright.config.ts`, `playwright.agent.config.ts` and
// `playwright.agent.servers.mjs` (which `playwright.default.servers.mjs`
// re-exports) all read it, so a slot's baseURL and the Vite process that
// answers it cannot drift apart.
//
// WHY it exists (UX8 ground truth U5): the ports used to be literals repeated
// across those three files, so two Playwright runs on one machine fought over
// them and a lane in a worktree could not run a single spec without breaking
// the root's gate. `E2E_PORT_BASE` moves a whole run's band at once:
//
//     E2E_PORT_BASE=5300 npx playwright test tests/e2e/<file> --project=chromium-desktop
//
// With the variable unset every derived port is byte-for-byte the literal it
// replaced. This module is plain JavaScript on purpose: the server helper is
// `fork`ed as an ordinary Node child process, which cannot load TypeScript.
// `playwright.ports.d.mts` beside it carries the types the `.ts` configs need
// (the repository's tsconfigs set `allowJs: false`).

/** The historical base. Every offset below is measured from it. */
export const DEFAULT_E2E_PORT_BASE = 4179;

/** Below 1024 needs privileges; above this the widest offset would overflow. */
const MINIMUM_E2E_PORT_BASE = 1024;
const MAXIMUM_E2E_PORT_BASE = 65000;

/**
 * Ports owned by the OTHER Playwright entry points. A base that lands a derived
 * port on one of these would let a suite silently attach to — or refuse to
 * start beside — a different config's server, so it is refused up front.
 * `--strictPort` would catch a live collision, but only after the run started.
 */
const RESERVED_PORTS = [
  { owner: 'playwright.docs.config.ts (npm run docs:screenshots)', port: 4180 },
  { owner: 'playwright.agent-live.config.ts (the billed live evaluation)', port: 4197 },
  { owner: 'playwright.shipped-agent-run.config.ts (the built standalone preview)', port: 4294 },
  { owner: 'playwright.agentic.config.ts (the built agentic preview)', port: 4295 },
];

// The three bands, as offsets from the base. Plain skips +1 because the default
// base puts the docs-screenshots server (4180) in that hole — the interleave is
// historical, and preserving it is what keeps the unset default byte-identical.
const PLAIN_OFFSETS = [0, 2, 3];
const HOSTED_OFFSETS = [8, 9, 10];
const AGENT_OFFSETS = [14, 15, 16, 17];

/** Every offset a resolved base occupies, for the collision check. */
const ALL_OFFSETS = [...PLAIN_OFFSETS, ...HOSTED_OFFSETS, ...AGENT_OFFSETS];

/**
 * Resolves and validates the base, throwing a named error rather than letting
 * an unusable value reach `--strictPort` as a bind failure with no cause.
 *
 * @param {Record<string, string | undefined>} [environment]
 * @returns {number}
 */
export function resolveE2EPortBase(environment = process.env) {
  const raw = environment.E2E_PORT_BASE;
  const base = Number(raw ?? String(DEFAULT_E2E_PORT_BASE));

  if (!Number.isInteger(base) || base < MINIMUM_E2E_PORT_BASE || base > MAXIMUM_E2E_PORT_BASE) {
    throw new Error(
      `E2E_PORT_BASE must be an integer between ${String(MINIMUM_E2E_PORT_BASE)} and ${String(MAXIMUM_E2E_PORT_BASE)}; received ${JSON.stringify(raw)}.`,
    );
  }

  for (const offset of ALL_OFFSETS) {
    const derived = base + offset;
    const reserved = RESERVED_PORTS.find((entry) => entry.port === derived);

    if (reserved) {
      throw new Error(
        `E2E_PORT_BASE=${String(base)} derives port ${String(derived)}, which is reserved for ${reserved.owner}. `
        + `Choose a base whose derived ports (base + ${ALL_OFFSETS.join(', ')}) avoid `
        + `${RESERVED_PORTS.map((entry) => String(entry.port)).join(', ')}.`,
      );
    }
  }

  return base;
}

/**
 * The resolved band for one run: plain and hosted are indexed by the default
 * suite's parallel slot (1–3), agent by the Agent Run suite's (1–4).
 *
 * @param {Record<string, string | undefined>} [environment]
 * @returns {{ agent: number[], base: number, hosted: number[], plain: number[] }}
 */
export function resolveE2EPorts(environment = process.env) {
  const base = resolveE2EPortBase(environment);

  return {
    agent: AGENT_OFFSETS.map((offset) => base + offset),
    base,
    hosted: HOSTED_OFFSETS.map((offset) => base + offset),
    plain: PLAIN_OFFSETS.map((offset) => base + offset),
  };
}
