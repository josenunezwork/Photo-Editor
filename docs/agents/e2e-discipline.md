# Playbook: Playwright ground rules & synthetic-input blind spots

For any agent running, writing, or repairing e2e specs. Read alongside
[verify-baseline.md](verify-baseline.md) — no failure gets attributed without a baseline repro.

## 1. The suites as they actually exist

Two configs; **the project names below are the only ones that exist** (`--project=default` /
`--project=agent` are common hallucinations and fail):

| Command | Config | Projects | Dev-server port(s) |
|---|---|---|---|
| `npm run test:e2e` | [`playwright.config.ts`](../../playwright.config.ts) | `chromium-desktop`, `chromium-narrow`, `chromium-hosted` | 4179, hosted 4187 |
| `npm run test:e2e:agent-run` | [`playwright.agent.config.ts`](../../playwright.agent.config.ts) | `chromium-agent-run` | 4193 |

- Both `webServer`s run `npm run dev` → **never edit the tree while a suite runs**; HMR reloads
  the app mid-suite and manufactures phantom failures.
- **A spec filename that matches no project's `testMatch` regex silently never runs.** Name new
  specs to ride an existing regex or extend `testMatch` deliberately.
- `workers: 1`, `fullyParallel: false` — the suites are serial by design; per-spec duration is a
  budget, not an accident. Record suite wall-clock before and after your change.

## 2. Waiting: the non-negotiables

- **No `waitForTimeout`, ever.** Wait on a real signal: a resolved value, an event, or a polled
  predicate.
- **Replacing a sleep is only safe once you know which signal it stood in for.** A DOM-quiet
  condition (rAF + fonts + animations) can pass while the WebGL canvas is still a frame behind —
  the fix for pixel comparisons is to re-capture until the crop is byte-identical across frames,
  never to restore the sleep.
- **`expect.poll` does not retry thrown errors** — only falsy/mismatched returns. A helper that
  *throws* while a lazy global is absent turns a boot race into an instant failure. Gate the
  global's existence first (see `openLayeredSample` in
  [`tests/e2e/helpers.ts`](../../tests/e2e/helpers.ts)).
- **Gate on quiet ground.** Put readiness polls *before* the action that saturates the main
  thread, while the page is idle. The same poll placed after a heavy click cost ~6 s per serial
  spec (1.4 m → 3.3 m per file) and flaked a drift-sensitive spec in IMP13.
- Route-mock remote endpoints **before** `page.goto` — controllers pull on mount.
- Locators for parameterized copy need `exact: true` ("50% strength" substring-matches
  "150% strength").

## 3. The synthetic-input blind-spot catalog

Synthetic events (`element.click()`, window-dispatched keys, jsdom) pass while the real product is
broken. Every entry below was a shipped bug that synthetic verification missed and only real
Playwright/CDP input caught:

1. **Pointer-capture swallowing** — `setPointerCapture` on the canvas section eats real clicks on
   overlay buttons inside it; synthetic `.click()` bypasses capture. Any overlay control inside
   the canvas section needs a real-click check (and usually `onPointerDown` `stopPropagation`).
2. **Drop bubble-through** — drop zones inside `#canvas-workspace` double-handle into the tab
   strip without `stopPropagation`. Check *every* new event surface there for bubble-through:
   `pointerdown` **and** `drop`.
3. **Role-boundary key swallowing** — a self-focused overlay that *is* a dialog/listbox must not
   reuse the keymap's `isEditableTarget` as its key guard (the role selector matches the overlay
   itself → all keys die). Use the strict text-entry guard. Synthetic window-dispatch targets
   `document` and never sees this.
4. **Transient-publish identity watchers** — a store publish that is immediately reverted still
   trips document-identity watchers; only a live browser run shows the flash.
5. **Missing keymap boundary on dock-mounted UI** — dock surfaces need the
   `data-automation-workspace-host` boundary or arrow keys fall through to the canvas nudge
   handler (which ignores `defaultPrevented`).
6. **Live-reading proxies + React context** — context propagates by *identity*; a mutable proxy
   registered once keeps reads fresh but freezes consumers. Publish fresh identities via
   `useMemo` on derived state.

Corollary: **the e2e lane is the safety net for these.** Run it even when "not in scope"; read
failure notes as potential product bugs, not spec debt.

## 4. Worktree verification

- Never verify a worktree's build through a preview server attached to the **main** checkout —
  it serves the main checkout's chunks, so the worktree's new lazy chunks 404 and the feature
  silently never mounts. Run `npx vite --port <p>` from inside the worktree.
- Worktrees must not share `node_modules` by symlink when any of them runs a dev server
  (shared `.vite/deps` + one re-optimize = a second React instance, app dead at boot). Clone:
  `cp -Rc node_modules <worktree>/` (APFS copy-on-write, ~2 s). This is also in AGENTS.md
  session hygiene.
