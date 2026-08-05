# IMP15 Lane H — Keyboard map & screen-reader narration

Read `.codex/imp15-common.md` first. Branch: **`imp15-h-keyboard-a11y`**.

## Problem

The Agent Run surface is a review loop: approve, revise, preview, feedback,
stop — over and over. Every one of those is a mouse trip today. There is no
shortcut map, no cheat sheet, and no single narration channel telling a screen
reader user what phase the run is in.

There is also a known, recorded blind spot in this repo: **automation dock UI has
previously shipped without a keymap boundary**, so shortcuts fired while the user
was typing. Getting that boundary right, and testing it, is the core of this lane.

## Deliverables

### 1. `src/lib/automation/agent/agentRunKeymap.ts` (+ `.test.ts`)

The single source of truth for the surface's shortcuts. Pure, no DOM types
beyond a minimal structural input.

```ts
export const AGENT_RUN_KEYMAP_VERSION = 'agent-run-keymap-v1' as const;
```

- A frozen table of bindings: action id (closed union), key, modifiers,
  human-readable key label (platform-aware: `⌘` on mac, `Ctrl` elsewhere — take
  the platform as an argument; do not read `navigator` inside a pure module),
  a short description, and the closed context in which it is live.
- Actions to cover at minimum: approve proposal, request revision, stop run,
  prepare/refresh preview, open feedback, open shortcuts cheat sheet, and
  dismiss. Only bind actions that actually exist on the surface — read
  `AgentRunWorkspace.tsx` and bind to real handlers, not aspirational ones.
- **Choose non-colliding keys.** Check the editor's global keymap first
  (`src/ui/layout/MenuBar.tsx`, `src/lib/commandPalette.ts`, and any keymap
  module) and do not shadow an existing editor shortcut while the dock has
  focus. Document the check in the module comment.
- A pure resolver:
  `resolveAgentRunKeyAction(event, context) → actionId | null`
  where `context` includes the run stage, whether a proposal is pending, and
  **whether the event target is a text-entry surface**.

  **The boundary is the point.** The resolver must return `null` when the target
  is an `input`, `textarea`, `select`, `[contenteditable]`, or any element inside
  one, and when a modal/dialog owns focus. Tests must cover each of those target
  kinds explicitly, plus the composition-in-progress case (IME), plus modifier
  combinations that should *not* match.
- Every binding is a no-op in a context where its action is unavailable —
  resolve to `null`, never to an action the surface will then reject.

### 2. `src/ui/automation/runWorkspace/AgentRunShortcutsDialog.tsx` (+ `.test.tsx`)

- A cheat sheet rendered **entirely from the keymap table** — a shortcut that
  exists but is undocumented must be impossible by construction.
- Opened by the cheat-sheet binding and by a visible affordance (a small
  keyboard button with an accessible name) — discoverability matters as much as
  the shortcut.
- Radix `Dialog`, matching repo tokens; Escape closes; focus returns to the
  opener.

### 3. `src/ui/automation/runWorkspace/RunNarrationLiveRegion.tsx` (+ `.test.tsx`)

- **One** polite `aria-live` region for the run surface, announcing enum-driven
  transitions only: stage changes, proposal arrival, verdict, terminal status,
  and budget-pressure escalation if Lane D's HUD is present (guard for its
  absence — the lanes merge independently, so do not hard-depend on it).
- Deduplicate: identical consecutive messages are not re-announced. Do not
  announce on every render. Never announce model text.
- Check what the surface already announces (`role="status"` at
  `AgentRunWorkspace.tsx` ~4385/~4410 and elsewhere) and **consolidate rather
  than layer a second announcer on top** — competing live regions are worse than
  one. If existing announcements should stay, say why in your report.

### 4. Workspace integration — `src/ui/automation/AgentRunWorkspace.tsx`

**Anchor: the component's root element / top-level effect region.**
Attach the key handler at the surface root (not `document`, unless the surface
genuinely needs global reach — justify it if so), mount the live region and the
shortcuts dialog, and wire the resolver to the real handlers.

## Out of scope

Rebindable/user-configurable shortcuts, a global editor-wide keymap refactor, and
shortcuts for surfaces other than Agent Run.
