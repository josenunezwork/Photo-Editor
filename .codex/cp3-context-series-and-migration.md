# CP3 — Project context, series drafts, Activity and migration

**READ FIRST:** `AGENTS.md`, `PLAN.md`, [CP program](north-star-creative-partner.md), [CP0](cp0-contracts-and-decisions.md), [CP1](cp1-ask-experience.md), [ADR 0078](../docs/adr/0078-creative-project-examples.md), [ADR 0079](../docs/adr/0079-creative-adaptive-series.md).

Planning at `29f2682e`; no new storage, background runtime or publication capability exists because this document specifies it. CP12 owns storage, CP13 context presentation, CP14 series contracts/runtime, CP15 Activity, CP17 migration; CP19 integrates central hosts. Use existing Library/Jobs/assignment truth instead of duplicate databases for the new UI.

## 1. Reuse current context and define what is saved

Standing Project Brief already mounts in Project Detail and compiles into the goal mailbox through `agentBriefProjectHandoff`. Do not create a second objective/keep/avoid model. The stale “no UI mounted” comment in Library types is a source-documentation correction for CP12, not evidence a feature is absent.

Keep `LibraryProjectBriefV1` as canonical explicit human-authored project intent. Its current limits are 400 objective characters, six lines per list and 240 characters per line; verify current source before migration. A CP context manifest references the current brief revision/digest rather than storing another copy.

| Context kind | How it enters | Default lifetime/influence |
|---|---|---|
| Current instruction/correction | Person's live request | This assignment only; not automatically saved |
| Explicit project brief | Existing project editor or reviewed bounded update | Durable project instruction, inspectable/editable |
| Named direction | Save Direction… on an inspected candidate | Local preview plus selected supported treatment properties |
| Saved compared choice | Remember This Choice… with explicit Project scope | Provenance-bound preference; never retroactive authority |
| Veto | Confirmed local counterexample or explicit written instruction | Assignment scope by default; project only after save |
| Suggested pattern | Projection of saved evidence | Advisory; not automatically a planner rule |
| Unresolved choice | Explicit Save for Later | At most three bounded notes/source references |

Raw conversation, unsent text, provider replies/keys, opaque resources, live grants and active execution state do not enter durable context. Reload reconstructs a labelled saved-context card, not invented chat history. Model-suggested summaries require inspection/save into bounded explicit fields.

## 2. Named direction and preference interactions

**Save Direction…** displays the inspected preview, editable name and supported property choices. Save preview/name/metadata/properties atomically. Caption: **Saved preview and selected treatment properties; the full-resolution source is not duplicated.** Initially admit only qualified property mappings; temperature-only legacy examples retain their actual meaning. Keep alone does not save a direction or preference.

Renaming changes name/revision, not provenance. Existing unnamed examples remain Example 1/2/3 until explicitly named; creation order does not mean preferred. Missing/corrupt assets show unavailable and cannot silently be replaced.

**Remember This Choice…** shows compared images, chosen property, source evidence and scope. This Edit is default/ephemeral; This Project requires explicit selection and Save. No global Always scope. Distinguish Project Instruction, Saved Compared Choice and Suggested Pattern. Use as Project Instruction… previews the exact existing brief change before save.

Semantic vetoes remain honest. “No orange skin” is a written intention unless an admitted property/region/evidence representation supports its narrower effect. Selecting Neither, cancelling, rejecting a draft or making an ordinary manual edit cannot create a durable preference. Contradictions are inspectable and can leave a suggestion unresolved.

Context lists Included in This Assignment, source and scope. Start Fresh for This Ask omits selected project context without deleting it. Saving is not sharing; model inclusion is separately reviewed by recipient and exact text/image classes.

## 3. Returning project journey

Opening a project shows Continue This Project with explicit objective, last deliberately saved direction, active project instructions and up to three saved unresolved choices. Use factual saved timestamps; do not say work finished based only on a saved example.

Actions: Preview on This Photo, Edit Project Context, Start Fresh for This Ask. Opening the card does not capture full images, make requests or start edits. Preview creates fresh assignment/source/resource bindings. If another assignment is busy, use the existing queue/return mechanism instead of overwriting it.

Example: **Evening Portraits — “Soft amber” is saved here. Natural skin is a project intention. Your last face-area correction applied only to that photo.** The preview names which supported properties transfer and which require judgment.

Deleting a preference changes future influence, not already-kept pixels. Deleting a direction removes its owned preview/metadata and withdraws dependent evidence. A separately authored brief instruction pointing to that image remains visible with a missing-reference/unresolved state; never substitute an arbitrary example. All relevant pending proposals become stale; inspecting an old candidate does not make it current again.

## 4. Storage schema, limits and rollback

CP12 alone reserves and changes the Library version, migration, combined accounting and erase/project cleanup. Current baseline requests database version 4; proposed additive version 5 and store `creativeContinuity` must be rechecked/reserved in W0 against concurrent migrations. Do not put unknown row kinds into `creativeExamples`, whose exact parser would reject them.

Proposed new records:

- Direction metadata: schema, project/example IDs, explicit name, closed property IDs, revision and timestamps; no duplicated Blob.
- Scoped preference/veto: ID/project, explicit scope, instruction/compared-choice origin, bounded supported/unresolved constraint representation, source references, revision and withdrawn state.
- Saved unresolved choice: bounded user-approved text, source references, status; maximum three.
- Revocation/revision fence: durable negative evidence preventing late writers or proposals from restoring removed influence.

The assignment consumes an inert `ProjectContextManifestV1`: selected records/revisions, brief digest, example digests, explicit/advisory provenance and supported/unresolved clauses. It contains no execution/sharing permission.

**Compatibility foundation first:** before new positive writes, ship an opener that understands the new version/stores, combined quota accounting, disabled readers, deletion and Erase Local Data. This verified foundation is the rollback target. An unchanged version-4 build can fail after an upgrade; a feature flag does not make that binary compatible.

Upgrade creates an empty new store/indexes and preserves existing examples/events byte-for-byte. Backfill is read-only projection; no inferred preferences or destructive rewrite. New metadata shares the current 64 KiB/project and 1 MiB/global creative metadata envelopes, three preview examples and existing image caps, subject to current-source verification. Reserve negative-fence capacity before admitting positive writes. Combined accounting must cover both old and new writer paths.

Use transactions spanning project membership and affected old/new stores for saves/deletes. Compute image digests before transaction, then revalidate source membership/revisions inside it. Quota or transaction failure leaves unsaved UI state intact and no partial record. No hidden eviction.

Rollback disables new readers/writers and planning influence while retaining compatible opening, deletion, privacy erase and stored data for forward repair. Never downgrade IndexedDB or reinterpret new instructions as old comparison events. The exact rollback commit/schema version must be recorded in the release manifest.

## 5. Revocation, races and sharing

Deletion invalidates local generation immediately and writes removal plus durable revision/tombstone fencing atomically. Captured generation/revision on late callbacks must fail after retirement. Cross-tab notifications are hints; admission re-reads authoritative revisions before provider dispatch, candidate continuation and publication.

If durable withdrawal fails, say so; never claim successful deletion/influence removal. Apply existing project-memory pause/global fence semantics where required. Affected inferred influence is withheld while withdrawal is uncertain; inspectable saved images do not themselves authorize reuse.

Undo withdrawal of a witnessed comparison must remain linked to settlement provenance. User-authored instructions do not falsely claim that provenance. Project deletion and Erase Local Data cover all sidecars, previews and fences. Cloud backup behavior remains unchanged; new context stays device-local unless a separate later contract explicitly says otherwise.

Provider review names selected text/examples and derived sharing class. A context digest binds actual request admission. Changed content invalidates the affected request; changing involvement alone does not. A removed source may leave a historical inspectable draft, but fresh continuation/publication must follow the runtime's current-context disposition, not silently treat it as current.

## 6. Series publication has two distinct routes

Existing CC7 **acceptance** creates Library versions; later Jobs Keep is a verdict. New CP **Prepare Series Drafts** must leave sources unchanged until final set Keep. Preserve both truthful paths during migration:

| Route | Preparation/acceptance | Consequence |
|---|---|---|
| Existing reviewed application | Apply These N Plans | Saves new versions for that exact reviewed set; prior versions retained |
| New detached series | Prepare Series Drafts, then Keep These N Drafts | Prepare changes nothing; final action saves exactly selected current drafts |
| Existing post-application review | Keep This Result / Put Back the Previous Version | Verdict versus exact checked restore; never described as uncommitted draft approval |

Series Finish for Me is unavailable until the new draft artifact and exact publication contracts pass. Renaming current Apply or verdict controls cannot satisfy it.

## 7. Expanding a single-photo assignment to a set

“Do the rest like this” retains the kept example and opens Series within Ask. Header shows project, saved example, inherited brief and actual target count. Initial message: **Use this saved example for the selected photos. Choose which photos belong in the set.**

Show every considered target as Included, Excluded or Unavailable, with reason. Existing scope ceiling is 24 photos including original example; initial CP series retains it. Excluding an item never backfills another automatically. Overflow stays named and offers Choose a Smaller Set. Zero targets produces an empty-state choice, not successful batch completion.

Prepare Series freezes preview source heads/membership. It is not execution approval. Group/anchor/patch/treatment/source changes update scope revision and invalidate affected previews plus the final manifest. Preserve exclusions and useful intent. Cancel Series returns to the same single-photo conversation.

Initial per-target adaptation is deterministic and on-device from a kept example; no provider loop runs separately for each photo. CP0 defines a single set-wide model allowance for separately reviewed anchor exploration and a distinct finite local preparation/proof budget. Show actual total/remaining targets, factual elapsed work and the bounded preparation consequence before starting. Failed attempts and exact rebuilds consume local accounting; Stop and fresh remaining review retain the prior ledger. Never interpret 23 targets as permission for 23 copies of a model allowance.

Target identity distinguishes source version, project entry and disposition. Source replacement cannot be hidden by reusing a filename/thumbnail. A canary/anchor must actually be saved and current before its version can anchor other plans.

## 8. Grouped adaptation and neutral patch

Expose Same Treatment and Match Exposure by Lighting Group. Broader “match style” wording waits for actual capability. Begin with up to three manually confirmed lighting groups; current schema supports three but mounted adapter uses one. Each group has name, member thumbnails and saved example.

Controls: Move to Group, Use as Example, Exclude, Preserve This Photo's Color Mood. Dragging supplements accessible buttons/menus. Later Suggested Groups may use bounded local measurements, but confirmation is required: brightness similarity alone is not proof of comparable lighting.

Replace coordinate-first neutral selection with Choose a Neutral Area on the exact source: visible rectangle, zoom/pan, handles, keyboard edges, coordinates in Details. Confirmation says **I know this area should be neutral.** Gray-looking pixels do not establish that intent. Retain the existing 256 reliable-sample requirement and offer a larger/clearer patch when insufficient.

Current adaptive exposure bound is ±0.75 EV; monochrome/protected-color-mood paths retain temperature. Verify current contracts before using these facts. Excessive adaptation becomes an exception, not clipped silent values. Multi-operation series adaptation joins only after CP06/14 separately qualify its meaning and proof.

## 9. Rehearsal, final review and exact set Keep

Rehearsal uses actual rendered proposed treatments. Each card has source/result comparison, group/example, concise factual change and disposition. A larger view does not hide the complete manifest. Every differing plan is inspectable; one representative cannot approve unseen plans.

The count strip partitions the full considered set: selected changes, attention, unchanged, excluded and unavailable; the example's role is separately labelled. Selection changes never silently reorder or replace target identities.

Final Keep binds complete ordered target set/count, source heads, graph/render/proof digests and current manifest. Revalidate all included targets before start and each again before its own commit. Existing source-photo Keep never authorizes the set. If source/plan changes after review, prepare a fresh exact manifest; no stale authority continuation.

Detached series retention should keep lightweight canonical recipes, source/version bindings and bounded preview assets, not every full-resolution GPU document simultaneously. The final contract decides which zero-authority metadata survives navigation/reload. Rebuilding an exact candidate must verify digest/currentness; a changed or unavailable rebuild returns to review. Thumbnail equivalence cannot stand in for final proof.

Per-target commit is atomic under existing Library/source compare-and-swap and recovery journaling. A set is not magically cross-document atomic: show each confirmed, not-started and uncertain result. Stop remaining work on uncertainty according to the accepted set contract; do not roll back already-kept targets over later manual edits.

## 10. Activity and runtime lifetime

Activity combines attention, current assignments, saved jobs and completed review without replacing native History. Distinguish live runtime from persisted metadata and unavailable historical snapshots. Summary hydration must not decode every photo.

Current mounted series components release work on cleanup. CP14 must move retained assignment lifetime to application-runtime ownership before CP15 promises navigation continuity. UI subscriptions attach/detach without acquiring execution authority. Collapse Ask or navigate Activity can leave admitted work running only after this lifecycle is verified. End Assignment explicitly terminates it.

Activity card: brief, project/source, named direction, factual progress/current stopping point and Open Review. Attention first, then current work, parked work and completed results. Within series review, unknown settlement/missing measurements precede technical findings, then unreviewed successful results. Every target remains accessible under All.

Filters: Needs Attention, Changed, Unchanged, Excluded, All. Separate statuses: checked draft, unchanged recommendation, excluded by user, needs decision, could not prepare, saved, completion unconfirmed, not started. A failure is not unchanged; no technical findings is not “looks good.”

Put Back checks the exact reviewed current Library head and preserves later manual work. It remains distinct from metadata verdict and from native document Undo. If the head changed, show review guidance rather than overwrite. Restore journal crash/reconciliation behavior remains binding.

## 11. Stop and fresh remaining review

During preparation, Stop Preparing cancels probes and retains settled context. During publication, Stop Remaining Work revokes future work and settles the current transaction. Use Stopping… until actual outcome is known. Completed saved versions remain; Stop is not rollback.

Review Remaining Photos creates a new exact preparation using still-current saved anchors, eligible not-started targets and explicitly selected, retryable preparation failures with proven no publication. Uncertain outcomes must settle first; previously saved targets remain excluded. Preserve the original job/receipts. Do not include a completed target merely because it was later put back. Changed anchor/target plans require new exact review and acceptance. Do not resurrect old grants from Jobs hydration. This explicit reviewed retry is distinct from an automatic retry inside the old job.

Guide helps with group/example/visual decisions; Work proposes a set and brings outliers; Finish develops the supported draft set and returns it for final exact Keep. Modes do not enlarge targets or share new photos. Partial request fulfillment stays partial in both single and series result cards.

Browser-local work depends on a runnable tab/device. Sleep/suspension, reload, eviction and closure have explicit safe-boundary/restore behavior. Reopening restores context and facts, never execution authority. No overnight/closed-tab service claim or extra backend is introduced here.

## 12. Migration map and artifact gates

Ship pilot → Ask default with fallback → old primary routes retired, per workflow. Preserve command IDs, saved recipes, deep links and accessibility aliases; do not rename directories as an incidental part of UI migration.

| Existing entry | New presentation | Required parity before retirement |
|---|---|---|
| Agent Run shortcut/Window/Automation opener | Ask conversation | Availability, focus, recovery, source behavior and mode-independent opening |
| Essentials command center | Search Commands plus explicit Ask handoff | Search/favorites/shortcuts, execution and honest labels |
| Creative Studio | Context/directions plus Create Editable Document decision | Entire staged workflow, references, creation, cancellation and recovery |
| AI/Batch Treatment | Project Ask and reviewed canary/manifest | Exact scope/plans/approval, submissions and complete outcomes |
| Project Mission/Full Project Request | Intent clauses and planning cards | Unsupported/excluded items and bounded handoff retained |
| Local Region Review | Region mode plus canvas peek | Reviewed targeting, refinement, keyboard and authority isolation |
| Standing Brief | Context plus direct project edit shortcut | Persistence, deletion, disclosure and membership |
| Jobs launcher/review inbox | Activity attention and review | Deep links, recovery, pause/stop/return and unavailable state |
| Recipes/procedures/policies | Advanced/searchable tools | Discoverability, stable commands and exact execution semantics |

Standalone: local Ask only, no provider transport; offline warm/cold optional-load outcomes tested. Hosted: same local shell with independent admission/auth and no new browser provider. Agentic: explicitly selected existing reviewed provider routes. Companion dev: explicit configured route with no shipped transport leakage. Agent-disabled configurations retain independently available Studio/project workflows until a neutral Ask host carries them; deleting their old entries behind an Agent-gated host is forbidden.

Each retirement has a concrete public-UI journey on every affected artifact. Source import checks and copied labels alone are insufficient. Optional surfaces remain on demand with unchanged budget fences unless separately justified by measured mounted value.

## 13. Acceptance and rollback matrix

- Save named direction → close/reopen → inspect → preview on a new source: same explicit context, fresh source/proof, zero automatic request/commit.
- Legacy schema → compatibility opener → new metadata → rollback foundation: no VersionError, lost old rows, hidden influence or broken erase.
- Concurrent exact-limit saves across two tabs, transaction abort, malformed/digest-mismatched assets, missing membership and stale brief revision: no partial write or quota bypass.
- Revoke during save/provider/render; late result and cross-tab stale caches cannot restore influence. Project deletion/Erase Local Data removes all owned assets and prevents future reuse.
- Scope 0/1/23 additional targets and overflow; changed example; three groups; neutral patch insufficient; monochrome; intentional warm mood; excessive exposure; exclusion and no-change all remain correctly counted.
- Prepare drafts does not create Library versions; final Keep exact subset does. Existing Apply saves before verdict and retains its different copy.
- Navigate from series preparation to Activity and back, close/collapse, Stop at every stage, reload and resume: ownership, cleanup and fresh authority match the contract.
- Later manual head, partial set failure, context loss, storage failure and restore-journal crash: no overwrite of foreign work, no false all-complete message.
- Keyboard/touch/390px full journeys include group movement, neutral rectangle, comparison, subset review, Stop and remaining review.
- Every retired route has all original meaningful states and recovery accessible; standalone/hosted/agentic/Agent-disabled boundaries remain true.

CP12 reports migration version, compatible rollback SHA, schema/retention quotas, backfill, deletion/negative-fence evidence and unknowns. CP14 reports exact set cardinality, source/manifest currentness, draft/saved outcome distinction, per-target publication and partial failure. CP15/17 report navigation and artifact parity. Full tests, user evidence and final release criteria are in CP4.
