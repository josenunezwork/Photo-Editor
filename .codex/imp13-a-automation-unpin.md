# IMP13 Lane A — Unpin `src/lib/automation` from the entry chunk

READ FIRST: `AGENTS.md`, then `PLAN.md` (the "Bundle budget (pre-existing, ⚠️ owner call needed)"
paragraph in the IMP12 section). This lane is one of four; lanes run in separate git worktrees.
**Do not** touch the budget constants in `scripts/check-bundle-budget.ts` — Lane D owns those.

## Why this lane exists

`scripts/check-bundle-budget.ts` fails on `main`:

```
Entry chunk index-*.js is 463.67 kB gzip, over the 420.00 kB budget by 43.66 kB.
Total JavaScript is 942.99 kB gzip across 20 chunks, over the 720.00 kB budget by 222.99 kB.
```

PLAN.md frames the fix as "raise the constants, or schedule the IMP5 op-registry chunk split."
A sourcemap breakdown of the entry chunk says the op-registry is not the driver. Grouping every
source in `dist/assets/index-*.js.map` by top-level directory (raw bytes, pre-gzip):

```
1189.2 kB  src/lib/automation      ← largest single contributor
 586.5 kB  src/ui/canvas
 377.8 kB  src/ui/panels
 347.8 kB  src/ui/layout
  87.1 kB  src/ui/hub
  86.2 kB  src/ui/dialogs
  82.8 kB  src/engine/Compositor.ts
  76.7 kB  src/engine/shaders
  70.9 kB  src/engine/ops
```

68 files of `src/lib/automation` are in the **entry** chunk, including:

```
105.0 kB  src/lib/automation/recipe/recipes.ts
 87.6 kB  src/lib/automation/project/jobs/database.ts
 56.3 kB  src/lib/automation/provider/responsesProtocol.ts
 54.5 kB  src/lib/automation/project/jobs/coordinator.ts
 51.3 kB  src/lib/automation/agent/agentRunProtocol.ts
 51.0 kB  src/lib/automation/project/jobs/types.ts
 44.1 kB  src/lib/automation/project/aiTreatmentPlan.ts
 43.4 kB  src/lib/automation/recipe/runtime.ts
```

None of that is needed to paint the first frame. The *UI* half already splits correctly —
`ProjectAutomationWorkspace` is its own 122 kB gzip chunk, `AutomationPanel` 12 kB,
`AutomationJobsDialog` 12 kB, and `AutomationWorkspaceHost` is already `lazy()` in AppShell.
The **library underneath those chunks** is what fails to follow them across the boundary.

## The pin

`src/App.tsx` eagerly imports `AppShell`. `src/ui/layout/AppShell.tsx` statically imports and
unconditionally mounts two components at the top of its tree (lines 17–18, 268–269):

```tsx
import { AutomationBridge } from "@/app/AutomationBridge";
import { AutomationJobCoordinatorProvider } from "@/app/AutomationJobCoordinatorProvider";
...
<AutomationJobCoordinatorProvider>
  <AutomationBridge />
```

`AutomationBridge.tsx` is itself 44.9 kB raw in entry and `AutomationJobCoordinatorProvider.tsx`
30.8 kB. Between them they reach the recipe registry, the jobs database + coordinator, the
responses protocol, the agent run protocol, and the AI-treatment planner — i.e. essentially all
1189 kB.

## Goal

Get `src/lib/automation` out of the entry chunk without changing any observable behaviour.
Target: **entry ≤ 420 kB gzip** (needs ≥ 43.7 kB; this graph is far larger than that, so the
budget should be met with headroom). Total is Lane B + Lane D's problem — do not chase it here.

## Constraints that make this non-trivial — read all of them before designing

1. **The coordinator does real work at mount.** `AutomationJobCoordinatorProvider` constructs an
   `AutomationJobCoordinator` in a ref initializer (`src/app/AutomationJobCoordinatorProvider.tsx:493`)
   wired to `automationJobsDatabase`, and pumps queued jobs. Deferring the mount means queued jobs
   resume later than they do today. That is acceptable *only* if the deferral is bounded and
   deterministic (see 3) — it must not require a user to open an automation surface before a
   previously-queued job resumes.

2. **Consumers throw without the context.** `useAutomationJobCoordinator()` throws
   `"AutomationJobCoordinatorProvider is missing."` (line 640). `AutomationPanel`,
   `AutomationJobsDialog`, `AutomationWorkspaceHost`, and `AutomationBridge` all call it. Any
   design where the provider can be absent while a consumer renders is wrong.

3. **e2e already waits for the global — verified, and it is why this lane is tractable.**
   An earlier draft of this spec claimed most specs read `window.gimpshopAutomation` without
   waiting, and required an eager queuing shim to preserve synchronous publication. **That was
   wrong.** Every path is gated by an `expect.poll` on the global's presence: the shared
   `openFreshEditor` helper polls at `tests/e2e/helpers.ts:54`, and the specs that navigate
   themselves poll inline (`hosted-projects-sync.spec.ts:228`,
   `agent-run.live-gemini.spec.ts:131`, `automation-execution-gate.spec.ts:710`). The direct reads
   downstream of those polls are already ordered behind them.

   A queuing shim would also not have worked: `GimpshopAutomationApi` has a **synchronous** surface
   (`getStatus`, `getPrompt`, `listRecipes`, `listEditorCommands`, `previewEditorCommand`,
   `importRecipeJson`, `planCreativeBrief`, `validateRecipe`, the `readiness` getter, …). You
   cannot queue a synchronous return behind a pending dynamic import.

   The real requirement is therefore the weaker, achievable one: **the global must still appear
   without user interaction, promptly after load.** Start the dynamic import at mount, not on
   first automation use. Do not add sleeps to specs; if a spec breaks, it is because it reached
   past the existing poll, and the poll is the fix.

4. **`__LOCAL_AGENT_RUNS__` gating must hold.** The Agent Run marker must not reach a static
   artifact in a non-local build; `npm run automation:artifacts:check` enforces this. Do not
   introduce an import path that drags agent-run code into an always-shipped chunk.

## Suggested design (you may deviate with justification — record it in the spec's Report section)

Extract the two mounts into one `src/app/AutomationRoot.tsx` that AppShell renders in place of
the current pair. `AutomationRoot` is `lazy()`-loaded behind a `<Suspense fallback={null}>`, and
AppShell keeps a **synchronous, dependency-free** shim that:

- installs `window.gimpshopAutomation` on the first paint as a facade whose methods `await` the
  real bridge's arrival (the existing `createAutomationBridgeFacade` already indirects through
  `getInstance()` — extend that indirection to "not loaded yet" rather than only "detached"),
- publishes the readiness attribute with its existing `detached` → `awaiting-canvas-actions` →
  `ready` ladder, so a spec that waits on readiness still gets a truthful signal,
- triggers the real import immediately on mount (not on user interaction), so the deferral is a
  *chunk boundary*, not a *behaviour change*: jobs still resume on load, one microtask-plus-fetch
  later.

The shim must import **no** `src/lib/automation` value. Types are fine — but they must be
`import type` so they erase. Audit for the classic leak: a `import { FOO } from '...'` where `FOO`
is only used as a type, or an enum/const object imported for a single literal.

If after this the sourcemap still shows automation files in entry, find the remaining edge the
same way this lane was scoped:

```bash
node -e "
const fs=require('fs');
const map=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));
const rows=[];
map.sourcesContent.forEach((c,i)=>{ if(!c) return; const s=map.sources[i].replace(/^.*\/src\//,'src/');
  if(s.startsWith('src/lib/automation')) rows.push([c.length,s]); });
rows.sort((a,b)=>b[0]-a[0]).forEach(([v,k])=>console.log((v/1024).toFixed(1).padStart(7)+' kB  '+k));
console.log('files:',rows.length);
" dist/assets/index-*.js.map
```

Common culprits: `src/app/index.ts` (a barrel re-exporting both components — check who imports it),
`src/lib/keymap.ts` (force-mapped to the `editor-core` chunk in `vite.config.ts`, so anything it
touches is eagerly reachable), and `src/state/editorStore.ts`.

## File ownership (lane isolation)

Lane A owns: `src/app/**`, `src/lib/automation/**`, and the **import + provider region** of
`src/ui/layout/AppShell.tsx` (lines ~1–70 and the provider wrappers at ~266–270).
Lane B owns AppShell's **render body**. Lane A merges to `main` **before** Lane B rebases.
`vite.config.ts` is Lane A's; Lane B must request changes through the merge rather than edit it.

## Acceptance

- `npx tsx scripts/check-bundle-budget.ts` reports entry **under 420 kB** (report the number).
- No `src/lib/automation` source appears in the entry sourcemap (or, if a few remain, each one is
  named in the report with why it must stay).
- `npm run typecheck` and `npm run build` clean.
- Full `npx vitest run` green (baseline: 5,893 tests / 485 files).
- Both Playwright projects green: default (baseline 87) and agent (baseline 69).
- `npm run automation:check`, `npm run automation:artifacts:check`, `npm run docs:check` green.
- A previously-queued job still resumes on plain page load with no automation UI opened — prove
  this with a test, not an assertion in prose.

## Report

State the before/after entry and total gzip numbers, the exact edges you cut, whether you took the
shim design or deviated, and what the deferral costs in wall-clock before jobs resume.
