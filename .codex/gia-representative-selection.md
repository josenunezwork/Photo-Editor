# Contact-Sheet Representative Selection

## Status

This specification first added one closed parent-level model call to the bounded image-set ("Edit a Set") grant.
That feature was withdrawn on 2026-11-12 ([harness reduction](gia-harness-reduction.md), ADR 0093). What survives is
the closed contact-sheet and decision contract below, which a collection's optional sample trial uses. The collection
authority, allowance, broker states and fallbacks are owned by
[the sample-trial scope](gia-collection-sample-trial.md) and ADR 0094; this file owns only the shared contract.

A contact-sheet choice adds a model call; it must not be advertised as a measured cost saving. Its purpose is to
choose an informative trial photo before image-generation spend. Every member still needs fresh execution, checks and
independent critique.

## Closed input and output

The host constructs a bounded sheet from exact sampled source pixels using fixed cell geometry, padding, aspect-fit
scaling and numeric cell labels (`collectionSampleSelectionTypes.ts`). A local cell table binds member index, original
source digest/dimensions and cell rectangle. The provider receives indexes/rectangles and the sheet, the current
goal/visible criteria and declarative method applicability/parameter schema
(`collectionSampleSelectionModelContract.ts`). It receives no source digest table, filenames, code, prior method
observations, trial history, qualification, raw full-resolution sources or hidden masks. The sheet remains a preview;
it cannot establish full-resolution compatibility.

The call uses a dedicated closed selection request and response, never an ordinary executable planner proposal or a
general task grant. Output contains a chosen integer index or an explicit unsupported/uncertain result, a bounded
reason, at most three advisory groups, and bounded per-member suitability hints. Returned indexes must map to the
frozen table. If groups are present they form an exact partition without invented, missing or duplicate members.
Hints cannot modify methods, parameters, budgets or membership.

The paired provider and routing policy remain fixed. The call uses the existing priced routine model and concurrency
admission with a dedicated schema and privacy contract. Unknown model/price or unsupported adapter readiness refuses
before dispatch. There is no fallback provider, escalation, repair or inspection loop.

## Persisted identities

Saved collection manifests store the sheet with version `general-image-cohort-contact-sheet-v1`, and stored sheet and
decision digests use the domains `general-image-cohort-contact-sheet-v1` and
`general-image-cohort-selection-decision-v1`. These spellings predate the collection names and never change;
`collectionSampleSelectionProtocol.test.ts` pins them.
