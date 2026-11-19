# ADR 0153 — Budgets for project methods, library scale and Ask's on-device drafts

Status: Accepted — decided by the planning session under the owner's delegation, 2026-11-17.
Superseded (constant aggregate JavaScript budget amendments): replaced by [ADR 0162](0162-experience-tied-bundle-guards.md) on 2026-11-18.

## Decision

Install precache 1525 → 1535 kB gzip (measured 1528.3 kB), on-demand Agent Run 450 → 455 kB (measured 450.03 kB),
non-Agent on-demand 805 → 815 kB (measured 805.08 kB; agentic 810 → 820 kB, keeping its 5 kB mode allowance). Entry
and boot do not move.

## Reason

A bundle lane first moved saved-method execution and Ask's canvas extension behind first-use chunks and removed every
static import from installed code into a lazy chunk, without raising any fence (Agent Run ended at 449.99 kB). The
remaining growth is core work merged the same day: the project-thumbnail store that every offline library read uses
(ADR 0152), Ask's on-device drafts for engine-only requests, and method execution that loads on its first use (METH1).

## Consequences

The ADR 0145 rule stands: dormant or optional code never joins boot or install precache to fit a raised fence.

## Amendment (2026-11-17)

Non-Agent on-demand 815 → 840 kB (measured 833.11 kB; agentic 820 → 845 kB). The METH1 project-methods flow is a 20 kB
first-use chunk, and the saved-method library modules it shares moved out of the Agent Run aggregate into this one
(Agent Run measured 449.73 kB). All of it downloads only on the first "Make These Consistent".

## Second amendment (2026-11-17)

Install precache 1535 → 1545 kB (measured 1538.2 kB) for the expected-command History Undo and the Hub's staged
multi-photo drop (ADR 0154), both of which work offline; non-Agent on-demand 840 → 845 kB (measured 840.37 kB;
agentic 845 → 850 kB).

## Third amendment (2026-11-17)

On-demand Agent Run 455 → 460 kB (measured 455.06 kB) for product-group tone in whole-set Ask review (ADR 0155) and
the Ask Keep-undo fixes; non-Agent on-demand 845 → 855 kB (measured 846.26 kB; agentic 850 → 860 kB) for Cull compare
and ZIP/folder export, both loaded on first use.

## Fourth amendment (2026-11-17)

Install precache 1545 → 1555 kB (measured 1547.24 kB) for the engine request's on-device quick version (shown on the
photo within half a second while the engine works, never keepable) and keyboard-driven Ask and engine review. Both
are part of the offline-capable engine panel and Ask surfaces; nothing dormant joined the precache.

## Fifth amendment (2026-11-17)

On-demand Agent Run 460 → 470 kB (measured 461.90 kB) for Ask's per-photo edit memory ("than last time", "same as
before", exact removal of an earlier Keep); non-Agent on-demand 855 → 865 kB (measured 855.87 kB; agentic 860 → 870
kB) for the clear-glass cutout and the method exceptions/escalation block. All of it loads on first use; entry, boot
and install precache are unchanged.

## Sixth amendment (2026-11-18)

Non-Agent on-demand 865 → 930 kB (measured 873.88 kB across 85 chunks on Node 24.20.0; agentic 870 → 935 kB, keeping
its 5 kB mode allowance), decided by the planning session under the owner's delegation. An audit of the 85 chunks
found no duplicate modules or libraries across page chunks and no unreached files. The ceiling pays for first-use
features merged the same day (looks from other projects and look files, proof sheets with PDF generation, shop filters,
Find Duplicates, Catalogue Check, and moving the automation panel, Clear History confirmation and save-conflict
controls to first use so install precache stays at 1541.46 / 1555 kB) plus the incoming catalogue work (product
families, product-list matching, grouped review, replace-on-drop). Entry, boot, install precache and Agent Run ceilings
do not move, and each feature chunk still downloads only on its own first use, costing nothing at start-up or install.
