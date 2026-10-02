# UX199 — Color Native Picker Focus

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; UX7 R7-H in
ux7-20260915-feel-finished.md, UX15 Color target sizing, ColorPanel, Toolbar,
index.css focus treatments and existing Color/native-input/width readers.
Date: 2026-10-02. Engine source baseline 8e701bf43816e40f376572e3cb6d35d06c58759d
has nine products independently SOURCE CLEAR. Qualified main b2ddd3c1 stays fixed.
The owner expands app portions/agents and defers every acceptance/new test material.

## Source evidence and goal

ColorPanel's native background/foreground frames (469/488 at baseline) are labels
with focus-ring. Their named type=color inputs (477/496) receive focus but have
opacity-0. index.css's focus-ring:focus-visible cannot paint a nonfocused label.
PanelDock mounts this same panel in Pro and Essentials. Existing Toolbar frames
(432/438) use focus-ring-within, whose index.css rule paints the visible frame and
supplies a forced-colors outline. UX7 confined its earlier repair to Toolbar;
UX15 target-sizing work retains these Color frames. This DOM/CSS relationship is
source-backed; actual native focus rendering is unobserved in this round.

Goal: show existing frame focus when a native Color input receives focus, retaining
the exact native picker and color-target behavior.

## Ownership and suggested contract

1. Root alone owns src/ui/panels/ColorPanel.tsx in engine. Replace only these two
   frame class tokens, focus-ring with existing focus-ring-within. Keep markup,
   input names/type/value/handlers, target selection, Tooltip, HSV/math, spectrum,
   Recent publication, copy, dimensions/overlap and lazy residency exact.
2. Reuse existing CSS without editing tokens/index.css or adding styling. The
   existing focus-within treatment also paints pointer/programmatic focus and
   temporarily replaces the active-target shadow while focused; these match the
   Toolbar pattern. Existing overlap geometry stays unchanged and is unqualified.
3. No new hook/ref/state/listener/import/API/record/resource/authority/persistence
   or accounting/limit change. No algorithm changes. Emitted cost is unmeasured;
   rollback restores two class tokens, without stored-data migration.
4. Independent final indexed architecture/adversarial/readers/matching UX GOs
   precede source. Inspect native routing and width readers; initial inventory
   identifies no mandatory migration. If a premise fails, root records a dated
   DEVIATION before corrective reliance and renews approval. Suggested shape may
   vary only with recorded evidence, not cosmetic expansion.
5. Root freezes the complete two-class diff for independent actual three-role
   review before local coherent commit. No tests/readers/cases/assertions/fixtures,
   scripts/config/packages/generated files are added or edited. No executable
   tests/checks/scanners/type/lint/docs/whitespace/build/browser/server/install/gates.
   Git mutations bypass hooks. Main waits for the authorized combined frozen gate.

## Deferred acceptance and report

Unwritten/unrun: Tab/Shift+Tab through both swatches in Pro/Essentials, exact visible
focus and active-target distinction, native activation/return, pointer/programmatic
focus, forced colors, overlap/clipping, speech/zoom/fit, unchanged FG/BG/HSV/Recent
and emitted cost. End gate includes typecheck/build/vitest/both Playwright suites/
automation:check/automation:artifacts:check/docs:check and AGENTS requirements.
Report indexed/actual receipts, full diff/cost/readers/migrations, local commit and
all unrun witnesses. Source clearance is not rendered or landing qualification.

## Pre-source receipts (2026-10-02)

Independent final indexed architecture, adversarial/readers and matching UX return
GO at 96a7a67c945f0927547b4ec04958bc8b0632a642. No correction, deviation or mandatory
reader migration. The exact two-token native-frame correction, existing CSS and
pointer/programmatic/shadow/overlap limits match the approved scope. Root records
before implementing only ColorPanel; all acceptance/new material remains deferred.
