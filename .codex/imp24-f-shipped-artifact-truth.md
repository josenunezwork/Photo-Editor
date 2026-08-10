# IMP24 Lane F — shipped-artifact truth

**Read `.codex/imp24-common.md` first**, then all of ADR 0024. You are the round's falsifier, and
this round your subject is **the production artifact**, not the dev server.

Every prior round's browser lane tested `vite serve` with both companion flags on. That is exactly
the configuration ADR 0024 exists because users never get. **Your suite runs against
`npm run build` + a static preview** — if you find yourself testing the dev server, you are testing
the thing that already worked.

You author against the merged contract (C1–C4) knowing your worktree may lack the other lanes'
code. Mark what cannot pass pre-merge with `test.fail()` plus
`// pre-merge: expected to flip at integration`, and make every expected failure fail **by
assertion**, never by timeout (IMP22's lesson: `test.fail()` does not absorb a timeout).

## Ground rules

- Serve the built `dist/` (`vite preview` or equivalent static server) in a dedicated Playwright
  project. Do **not** reuse `chromium-agent-run` (port 4193) — that project exists to run the dev
  server with companion flags and must keep doing so. New project, new port, stated in your final
  message. Check the port is free before starting.
- Gate every poll on quiet ground BEFORE the click. No `waitForTimeout`.
- Keyless means keyless: **no companion, no key, no fixture provider.** If a spec needs
  `installReadyCompanion`, it belongs in the dev-server suite, not here.

## Specs to write

1. **It exists.** Open the built app: Agent Run is reachable through its real entry points (menu
   item, panel, keyboard shortcut) with no flags, no key, no companion.
2. **The magic path, keylessly, in the shipped artifact.** A composite goal → plan card with
   operation-named steps → one approval with standing preview consent → click-free execution →
   milestone review → Undo reverses it. This is IMP23's headline behaviour re-proven where it
   counts.
3. **Zero network.** Assert the run makes **no** outbound request beyond same-origin static
   assets — no companion path, no provider host. Use `read_network_requests`-style route
   interception; a request to any non-same-origin host during a run is a hard failure.
4. **No provider strings shipped.** Assert the built artifact contains no companion route prefix,
   no Gemini endpoint host, and no model literal. (Lane A builds a gate for this; your version is
   the black-box check against the served artifact — keep both, they fail differently.)
5. **Install weight is honest.** Assert `precache-manifest.json` lists no `agent-lazy/` asset, and
   that opening Agent Run fetches those chunks on demand.
6. **Offline after first open.** Open Agent Run once, go offline, reload, open it again: it still
   works from the runtime cache. Then assert the honest degradation for offline-before-first-open —
   whatever the real behaviour is, the spec must state it rather than assume it.
7. **The dev-server path is undamaged.** One spec (or a preserved existing run) proving
   `chromium-agent-run` still passes with the companion available — lane A's split must not have
   broken the developer experience.

## Deliverables

- The spec file(s) and Playwright project config.
- A `## Found defects` section: anything the shipped artifact contradicts about the other lanes'
  claims, with repro. **Finding nothing is a claim too** — say what you probed and how. IMP22 found
  four defects this way; IMP23 found the reachability chain. Assume there is something here.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
