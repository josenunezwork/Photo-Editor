# 0130 — Retire the Unused Creative Session Gateway

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation.
Extends [ADR 0101](0101-ask-only-ai-surface.md) to the predecessor Creative Session gateway.

## Decision

Remove the canvas gateway's unused `createCreativeSession` callback, the predecessor
canvas host and coordinator, its unmounted composer and planner UI, and their exclusive
execution helpers. Ask uses `createCreativePartnerSession`; no mounted UI calls the
predecessor gateway. Keeping its dynamic import nevertheless bundles its runtime into
the same manually pinned Agent chunk fetched when Ask opens.

Retain shared graph, region, resource, project and record contracts used by Ask, Jobs,
the batch path or independent compatibility tests. Retain provider-consent guards and
their tests. Remove only tests exclusive to the removed runtime and UI. Historical
specifications and decision records remain audit evidence.

## Consequences

Ask downloads less JavaScript on first open. This is byte removal, without a new chunk
root or a budget increase. Command identifiers, shortcuts, stored formats, local records,
provider choices and spending limits retain their contracts. The removed callback is an
internal human-only canvas gateway member, outside the closed automation command surface.
