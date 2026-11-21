# ADR 0171 — Ask Sets Follow the Requested Photos and Review

Status — Accepted. This was decided by the planning session under the owner's delegation on 2026-11-20.

- **Set scope follows the words.** “Every photo” or “all the photos” means the project unless
  qualified by “open” or “selected”. “These photos” uses the current context. A selection
  containing only the open photo does not narrow an otherwise contextual set request in the
  editor when there is no active Hub Ask session. Explicit reuse follows the displayed draft
  or kept edit it refers to. Ask tries measurement-adapted replay first and can use the
  recorded operation deltas if the relative request has no effect on the next photo.
- **Product evidence determines what Ask offers.** Match to Others uses comparable views of
  the same SKU and names the group and actual adjustments. On a white studio backdrop,
  brightening considers product luminance when available. A deliberate lighting point can
  produce a smaller masked colour correction.
- **A point is input to a check.** A plain-backdrop product can ask for Check Edges or Choose
  the Product, depending on whether a matte exists. Supported point repairs must pass the
  product checks before Keep. Busy scene tiles can show the original and offer Skip. A
  conversation reply records what was prepared. The review header tracks subsequent choices
  and completed actions.
- **Editor and Hub navigation preserve context.** Returning to the Hub leaves the open tab
  and its unsaved work available. Explicitly closing a dirty tab still prompts. Dropping
  multiple photos on the Hub opens the full project grid with no automatic selection and
  Make These Consistent as the primary action.

This extends [ADR 0154](0154-ask-and-hub-round-decisions.md). See the
[set request compiler](../../src/lib/automation/agent/creativePartner/setRequestCompiler.ts),
[set review controller](../../src/ui/automation/agentRun/creative/partner/useAskSetController.ts)
and [project drop handler](../../src/ui/hub/ProjectsSection.tsx).
