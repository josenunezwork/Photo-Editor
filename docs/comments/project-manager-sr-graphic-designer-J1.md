# Persona review — J1: Project Manager / Sr. Graphic Designer

| | |
| --- | --- |
| **Persona id** | J1 |
| **Role** | Senior graphic designer, ~20 yrs Photoshop; also runs a 6-person team and its schedule (PM hat) |
| **Date** | 2026-08-12 |
| **Basis** | Documentation only — all 22 `docs/manual/` chapters, `docs/CAPABILITY_MATRIX.md`, the ADR set, `GIMP_ALGORITHMS.md`. No hands-on session. |
| **Verdict** | GIMP-class tool, best-documented editor I've read, one genuinely original idea. Not deployable to my team as a Photoshop replacement — three of the reasons are small enough to fix. |
| **Status** | Answered. See [`.codex/j1-response-plan.md`](../../.codex/j1-response-plan.md) and the verification pass below. |

> **Historical scope.** This is a documentation-only persona review dated 2026-08-12. Its first-person
> observations and its verification notes describe the source and documentation examined for that review;
> they are not current product, deployment, or accessibility claims. Check the current manual, capability
> matrix, and source before relying on a statement below for a present decision.

> **Verification pass — 2026-08-12.** Every complaint below was checked against the source by a
> six-lane design workflow, each lane adversarially reviewed. **One premise was wrong** (print, see
> the note in §Print), **one number needed reconciling** (photo actions, see §Photo actions), and the
> rest held. The body of this review is left in J1's own words; verification notes are indented
> blockquotes marked like this one, and the action table at the end carries the revised verdicts.

---

## The short version

Somebody who genuinely understands imaging built this, and somebody who genuinely understands
*honesty* documented it. In two decades I have not read software documentation this good — not from
Adobe, not from anyone. I'd hire whoever wrote it.

I also cannot deploy it to my team as a Photoshop replacement, and three of the reasons are small
enough to fix.

---

## What made me sit up

**The Pixel Provenance Inspector is the best idea in this app and Photoshop has no answer to it.**
Click a pixel, get every GPU checkpoint that produced it — source, each adjustment, layer style,
mask, opacity, blend — ranked by ΔE contribution, with the largest contributor named in a sentence.
Twenty years of "why is this edge green" answered by hiding layers one at a time. I would use this to
*teach juniors*. It's a training tool disguised as a debugger.

**The blend modes are connoisseur work.** 40 modern + 21 legacy, split by whether the math runs in
linear light or perceptual sRGB, and they deliberately reproduce GIMP's legacy
Overlay-equals-Soft-Light bug for file fidelity. Nobody ships that on accident.

**The algorithm provenance is real.** CLAHE (Zuiderveld), Dark Channel Prior dehaze (He/Sun/Tang),
NLM denoise (Buades), PatchMatch fill (Barnes), SLIC (Achanta), anisotropic Kuwahara (Kyprianidis),
Voronoi stippling (Secord), median-cut (Heckbert). These are cited papers, not "Filter Gallery → Dry
Brush."

**Every disabled command tells you why.** "Move this layer above a raster or group in the same parent
first." "Adjustment layers use Normal blending." I have lost actual days of my life to Photoshop
greying something out in silence. This alone will cut my team's questions to me by a third.

**It refuses to lie about output.** 16-bit TIFF is disabled with a stated hardware reason rather than
silently writing an 8-bit file with a 16-bit label. Encoded-size measurement *declines* for 16-bit
rather than estimating from an 8-bit snapshot. A download is never described as a saved file. That's a
moral position taken in code, and it's the reason I'd trust this team's status reports.

**The handoff features are ahead of Photoshop.** Copy a text layer as CSS/HTML/SVG, copy layer
position as CSS, copy the whole layer stack as a plain-text summary for a ticket. WCAG contrast
readout with a "set readable foreground" button living in the color panel. That's someone who has
actually shipped a digital brand system.

---

## What stops me deploying it

### 1. There is no print path. At all.

Fixed linear-sRGB working space, no Color Settings dialog, no soft proof, no CMYK output, no output
profile conversion. ADR 0017 records soft-proofing as out of scope, and the matrix says it plainly.

That isn't a gap, it's a market. Packaging, editorial, anything that ends at a press — dead on
arrival. The **CMYK Halftone** photo action is a *look*, four ink screens composited on white; it is
not a separation and I'd bet money someone on my team confuses the two within a month. If print isn't
the target, say so on the tin, because the app currently reads as a general-purpose pro editor.

> **Verification: J1's premise here was false, and it mattered.** He wrote that "the matrix says it
> plainly." It does not. `docs/CAPABILITY_MATRIX.md` was grepped for `cmyk`, `soft proof`, and
> `print`: **zero hits** — the only `print` matches are inside the word "fingerprint." The boundary is
> stated in `docs/manual/color-management.md`, which a buyer evaluating fit does not read. So the
> remedy is not a louder toast; it is a **print row in the matrix**, which is where someone decides
> whether this tool suits their workflow. Shipped as Tier 0.
>
> **CMYK output itself is killed, on the record.** A CMYK `B2A0` lut16 at 33 nodes is ~287 kB for
> that one tag; real press profiles run 0.5–2 MB and barely gzip. **One press profile is larger than
> the app's entire 1080 kB install-time JS budget** — and they are licensed. A separation invented
> in-house (K = 1 − max(R,G,B), no black generation, no UCR/GCR, no ink limit) would be strictly worse
> than nothing: it is exactly the confusion J1 predicts, with a *file* attached, and files go to
> printers. Soft proofing alone is separable but still XL. The arithmetic belongs in ADR 0017.

### 2. Type is one style per layer.

No character runs, no paragraph runs, no text box, no wrapping. You cannot bold one word inside a
sentence. `y` is the top of the first line, not a baseline.

I understand this is GIMP-lineage rather than a bug. But it means no caption block, no pull quote, no
headline with an emphasized word — every one of those becomes a stack of manually-positioned layers.
My team would fight this daily. The Type Styles system, the 15-family font browser with local-font
permission handling, the five handoff formats — all of that is excellent scaffolding on a foundation
that can't hold a paragraph.

> **Verification: upheld, and it is genuinely a quarter's work, not a sprint's.** The model is sound
> (optional `runs`/`paragraphs` on `TextContent`, size as a multiplier so every fit and preset command
> keeps working, additive with no `PROJECT_VERSION` bump) and `renderTextToPixels` (`src/lib/text/text.ts:7`)
> is the single chokepoint, so making it run-aware makes hit-testing and text-to-selection run-aware
> for free. It stays **XL** for two reasons that do not shrink. First, the flagship no-regression
> proof **cannot run in this repo**: `vitest.config.ts` sets `environment: 'node'`, there is no
> `canvas` package, and `renderTextToPixels` calls `document.createElement('canvas')` — which is why
> `src/lib/text/text.ts` has no test today while four of its siblings do. It needs a Playwright pixel
> harness that does not exist. Second, the run branch changes `textBaseline` from `'top'` to
> `'alphabetic'` with per-segment drawing, so **adding one run shifts the entire layer** — silently
> invalidating prior `centerTextLayer`/`fitTextLayerToWidth` results and contradicting the manual's
> promise that `y` is the top of the first line. Not scheduled beside the two L items.

### 3. The Pen tool cannot edit an anchor.

This is the one that genuinely surprised me. Full bezier drawing, corner and smooth anchors,
close-path detection at 4px — and then the manual says committed anchors are drawn *"orientation
only — committed anchors are not editable in this version."* To change a path you rasterize and
paint.

A pen tool you can't revise is a lasso with extra steps. Given how deep everything around it goes,
this reads like the last 10% that never landed, and it's the single highest-leverage fix on this
list.

> **Verification: upheld, and cheaper than it looks.** The read path and the single commit door
> already exist (`updateVectorContent`, `editorStore.ts:5337` — validates all-or-nothing, refuses
> locked layers, re-rasterizes on both do and undo). What is missing is a hit test, transient drag
> state, and pure edit operations. Revised effort **L** if v1 ships anchor and handle editing only
> and defers *insert-anchor*: recovering a `(subpath, segment, t)` triple is not possible from
> `flattenVectorPath` (`FlattenedSubpath` is `{ points, closed }`, and `appendCubic` subdivides
> adaptively so vertex index is not monotone in `t`), so segment hit-testing needs a real
> `closestPointOnCubic` solver — new math and unbudgeted bytes. Dropping it removes the largest risk.

### 4. Photo actions have the parameters backwards.

25 destructive one-shot filters, no dialog, no preview, no strength slider, and they ignore the
active selection. The suggested workaround is "duplicate the layer and use layer opacity."

The parameters *are* the craft. Denoise at h=32 is a decision, not a constant. I'd rather have five
of these with controls than twenty-five without.

> **Verification: complaint upheld; the count is two different sets.** `AUTOMATION_PHOTO_ACTIONS`
> (`src/lib/automation/recipe/recipes.ts:62`) has **25** entries — that is J1's number and the
> manual's. `WHOLE_LAYER_FILTERS` (`src/ui/canvas/pixelOps/wholeLayerFilterRegistry.ts:66`) has
> **22**; the other three (`content-aware-fill`, `match-color-to-below`, `extract-palette`) run
> through separate runners. So 21 gain parameters in v1 (`equalizeImage` has none to give), and the
> three separate runners are phase 2. Revised effort **L**, not XL, once two things are dropped: the
> tile-history rewrite (it contradicts keeping the verified whole-layer transaction) and widening the
> recipe step schema — that last one would have handed providers per-pixel parameter authority past
> `agentExecutionPolicy`, an ADR-requiring change wearing a feature's clothes.

### 5. No linked placement.

*"Placement embeds a copy and retains no path, file handle, or live link."* Every brand system I run
depends on updating one logo and having forty files follow. This is the difference between a photo
editor and a production tool, and it's not on the roadmap list either.

### 6. Smaller cuts that add up

- No straighten tool and no arbitrary-angle document rotation — every handheld or scanned frame needs
  that.
- Masks are permanently linked; there is no unlink control.
- Layer styles are raster-layers-only, so no group styles.
- 8 documents open maximum; I routinely run twenty.
- `Shift+Q` for Quick Mask and `Shift+P` for Shape will cost my team a week of misfires — though the
  shortcut map is otherwise closer to Photoshop than any web editor I've tried.

> **Verification, item by item.**
>
> **Straighten — upheld, deferred on an owner call.** The engine work is zero: `Compositor.ts:210`
> already maps document pixels backwards through layer rotation, so a straighten is a pure
> `Document → Document` function structurally identical to `commitCrop`, with no resampling. But it
> sets non-zero rotation on *every* raster layer, and both `openRaster.ts:776` and
> `photoshop.ts:1139` warn-and-drop rotation — so **every straightened document would export to PSD
> and ORA fully un-straightened**. That needs a disclosure decision, not sprint pressure.
>
> **Mask unlink — upheld and blocked.** `maskLinked` exists, persists, and is even search-indexed,
> yet `grep maskLinked src/engine src/ui src/tools` returns **nothing**: the app advertises a state it
> cannot enter. Giving it meaning changes the layer geometry contract, which ADR 0012 requires an ADR
> for, and `compositeDirtyRegion.ts` maps *both* layer and mask edits through the layer transform — so
> under ADR 0016's incremental path, painting an unlinked mask would repaint the wrong document rect.
> Silent visual corruption. Needs ADR 0027.
>
> **Tab ceiling — upheld and fixed.** `MAX_DOCUMENT_TABS` was one arbitrary constant; the real guards
> are the 512 MiB per-tab and 1 GiB per-session byte caps, which still bind. J1 said twenty; raised to
> **24**. Two other caps were silently pinned to the same 8 and had to move with it, or tabs 9+ would
> have lost crash recovery and had their saved selections destroyed.
>
> **Light-theme contrast — upheld and fixed.** See §Documenting a defect below.

---

## Now the PM half of my job

**The capability matrix fails its own stated purpose.** It opens by saying it's *"written for people
deciding whether a workflow is safe to run now"* — and then delivers 800-word table cells with
fifteen nested caveats each. One row opens with **"Corrected — this row previously said…"**; the
shipping document is arguing with its own history. I cannot hand this to a client, a procurement
reviewer, or a new hire. The content is more rigorous than anything Adobe publishes. The form makes it
unusable by the audience it names. Split it: a one-page decision table, with the current text as the
appendix it already is.

**The effort allocation is visibly lopsided, and I'd raise it in a planning meeting.** The agent
subsystem has 26 ADRs, a repair loop with six distinct terminal outcomes, and *mutation-authority
refund economics* — while the Pen tool can't move an anchor. And the agent is bounded so tightly that
by the docs' own account it cannot paint, crop, mask, select spatially, create a perspective, or
export without two human presses, capped at four edits. Every one of those things I can do faster
myself. Meanwhile Jobs/batch — the thing that would actually give my team back hours — already exists
and works.

I'd stop the agent work for one cycle and spend it on anchors, type runs, and filter parameters.
That's not a criticism of the engineering; it's a criticism of what it was pointed at.

**Browser storage as the library substrate is a support-ticket generator.** *"Survival is explicitly
not promised."* Projects, recents, recovery checkpoints, version history, custom brushes, custom type
styles, export presets — all of it dies with a cleared cache, and custom brush tips don't even travel
in a project file. My team **will** lose work. Not "might." Any rollout plan has to include a
mandatory save-and-export discipline, and I'd have to enforce it.

**Documenting a defect isn't remediating it.** The accessibility chapter is the most honest I've read
— it names its own WCAG failures, including a 24×12px filmstrip control and status colors that are
*"hard or impossible to read"* on the light theme. I respect it enormously and I'd still fail a
procurement audit with it. Writing a known failure into the user manual moves liability, not risk.

> **Verification: upheld, and answered directly.** Half of what that paragraph described was already
> remediated — the Tailwind token-alpha tint defect is fixed and guarded by `check-ui-contract` rule
> 5, so the manual was stale in describing it as live. The other half was real: a small, exhaustible
> set of fixed-palette classes that only work on the dark theme. Those are swapped to semantic tokens,
> a new **rule 6** stops the class of defect recurring, and the manual paragraph is rewritten.
>
> **One adjacent exposure this does *not* close, flagged honestly:** `text-accent` appears at 127
> non-test sites and `text-danger` at 31, and `AGENTS.md` itself measures both below 4.5:1 on the dark
> theme. That is a real SC 1.4.3 exposure, it is not the item J1 raised, and sweeping 158 sites is its
> own piece of work.

---

## Where I land

This is a **GIMP-class tool with better documentation than anything commercial and one genuinely
original idea** (provenance). It is not a Photoshop replacement and — importantly — the guardrails say
so honestly, which is more than most competitors manage.

**Who I'd give it to today:** anyone doing screen-destined raster work, retouching, or looks
development who wants zero install, real offline, no account, and files that never leave the machine.
For that person it's excellent, and the privacy claim is one Adobe structurally cannot make.

**Who I'd keep away:** print, editorial layout, and anyone whose day depends on typography or linked
assets.

**The three things that would change my answer:** editable path anchors, character/paragraph runs, and
parameters on the photo actions. None of those are architectural. All three are smaller than the agent
repair loop already shipped.

Last note, and I mean it kindly — the app doesn't know what it is yet. The name says Photoshop, the
guardrails say GIMP, and the engineering investment says agent platform. Pick one and the rest of the
roadmap writes itself.

---

## Actionable list, ranked by this persona

J1's original ranking and sizing, with the verified verdict and revised effort beside it. Where the
two disagree, the right-hand columns are the ones grounded in the source.

| # | Change | J1 size | Verified effort | Verdict |
| --- | --- | --- | --- | --- |
| 1 | Editable Pen anchors after commit | Medium | **L** | **Build** — scope-reduced (defer insert-anchor) |
| 2 | Character / paragraph style runs in text layers | Large | **XL** | Real, wanted, **not this cycle** — needs a browser pixel harness first |
| 3 | Parameters + preview on photo actions | Medium | **L** | **Build** — 21 of 22; do not widen the recipe schema |
| 4 | Split `CAPABILITY_MATRIX.md` into a decision table + appendix | Small | **L** | Build after 1 and 3 — ~20 manual chapters cite it |
| 5 | Straighten tool / arbitrary-angle document rotation | Small | **M** | **Deferred** — breaks PSD/ORA export; owner call |
| 6 | Fix the light-theme automation status colours | Small | **XS** | ✅ **Done** |
| 7 | Raise the 8-document tab ceiling | Small | **XS** | ✅ **Done** — raised to 24, with two coupled caps |
| 8 | Mask unlink control | Small | **L + ADR** | **Blocked** — breaks incremental compositing; needs ADR 0027 |
| 9 | Linked placement (live-linked assets) | Large | — | Not assessed this pass |
| 10 | CMYK / soft proofing | Very large | — | CMYK **killed** with arithmetic; boundary now stated ✅ |

**Shipped in response to this review:** items 6, 7, and the print-boundary half of 10, plus a
correction to a stale bundle figure in `PLAN.md` that was causing wrong engineering estimates.

**The honest headline for J1:** of his three verdict-changing items, **two are buyable this cycle**
(Pen anchors, photo-action parameters) and one is a quarter's work (type runs). Full reasoning,
sequencing, and byte ledger in [`.codex/j1-response-plan.md`](../../.codex/j1-response-plan.md).
