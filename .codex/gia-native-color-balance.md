# Editable Masked Color Balance for Ordinary Image Tasks

## Accepted implementation scope

Expose the existing native Color Balance adjustment through the closed ordinary
image-task composition grammar. The owner's broad image-editing harness request
and expanded parallel implementation authorize this bounded tool addition.
ADR0096's existing masked-adjustment authority applies; its amendment is recorded
before code. This isolated WIP keeps the 2026-11-02 00:57 UTC testing checkpoint.
No tests, typecheck, lint, browser, native execution or paid calls run now.

The new exact adjustment variant carries cyanRed, magentaGreen and yellowBlue
as three finite values each in [-1, 1], ordered shadows, midtones, highlights,
and preserveLuminosity fixed to true. Reject extra fields, sparse or malformed
arrays, nonfinite values and false luminosity preservation. Copy and detach
arrays across parsing and staging boundaries. Reuse the engine's existing math
and shader unchanged. No target-color match or visual-quality guarantee follows.

Use the current region, original allowed area, detached staging, independent
critique and checked Keep transaction. The result is an editable masked
adjustment over the original source, with existing Undo/Redo and cleanup.
The planner receives a concise description of the operation and its utility for
neutral objects that hue rotation cannot color well. It still must inspect the
actual result. Do not add provider calls, new budgets or generic effect names.

Reusable V1 native methods may contain this fixed plan and bind only its name
in the first slice. V2 remains image-service-only. No arbitrary array-index bindings or new method parameter
syntax are admitted. V3 remains unchanged and excludes native compositions.
Old definitions, serialized plans and digests retain their meaning.

## Ownership and deferred qualification

Contracts/model owner: composition types/parser, exhaustive method field
allowlist, planner schema/instructions, and their focused regression sources.
Canvas owner: plan cloning, native validation, exact engine parameter mapping,
staging/publication regression sources. Root: ADR, scope/index, integration and
release notes. Each writer has a separate checkout.

Deferred checks cover exact tuple parsing, missing/extra/property-bearing inputs,
caller mutation after parsing or staging, bounds, alpha and protected pixels,
editable layer parameters, existing history/Stop/current-source fences, and an
inspected neutral-object recolor. Native engine math and shaders are not changed.
