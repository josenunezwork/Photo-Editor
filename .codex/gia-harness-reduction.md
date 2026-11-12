# GIA harness reduction — one segmenter, no Sets, no private intermediates

Owner direction, 2026-11-12: "replace SAM 2 with 3, remove Set … look at what it touches and refactor those
replacing it, look at intermediate tasks and handle it carefully." Three serial lanes in one checkout, one writer at
a time, because all three edit `service.ts`, `types.ts`, `protocol.ts`, `client.ts` and the task panel.

Rules for every lane:

- Delete leaf to root; keep the tree compiling and the touched suites green at each commit.
- No behaviour change for what remains. In particular the mandatory expert-review rules for image-service outputs,
  the delivery gate, Keep conditions and budgets must be byte-for-byte equivalent in effect.
- A removed capability is removed on both sides of the wire in the same commit (client probes and worker status).
- ADRs are amended, not deleted: each removed authority gets a dated "Withdrawn" note. Specs for removed features
  are deleted with their index rows.
- No full gate inside a lane. Lanes run `npm run typecheck`, `npm run typecheck:scripts`, lint on touched files and
  the focused suites; the integration owner runs `npm run verify` once per lane and re-pins.

## Lane C — private intermediate images (first)

Remove the opt-in "Private Intermediate Images" feature: its setup checkbox and activity strip, the controller's
intermediate dispatch and accounting, the worker's `/v1/intermediate/*` routes, registry, review contract, resource
budget and task host, the `compositeOutput*` origin machinery that exists only to adopt an intermediate final, the
`--intermediate-stage-bytes` flag, the client probe entries and the feature-capability names.

Decisions:

1. `TaskGrant` keeps every ordinary budget field it inherits from `IntermediateTaskBudget`; the interface is inlined
   before its file is deleted.
2. `GENERAL_IMAGE_PROTOCOL` stays `general-image-v13`. A bump was tried and reverted: the literal is typed into saved
   collection and method records, so v14 would have stopped stored collections from parsing. A stale worker that
   still reports the removed status keys is refused by the browser's exact-key status parser, which fails closed.
3. The `origin` field and the `image-derived-composition` working-input kind go, because only composite adoption
   populated them. The expert-review requirement for image-service outputs is unchanged and must be shown unchanged
   by the existing review tests still passing without edits to their assertions.
4. ADR 0092, 0093 and 0096 each get a "Withdrawn 2026-11-12" note on their private-intermediate amendments.

Proof: the two feature-only test files are deleted; every other touched suite passes with assertions unchanged
except where an assertion named the removed feature; `grep -ri intermediate` over the four general-image trees
returns only the English word.

## Lane B — Sets (second)

Remove "Edit a Set" (code name cohort): its UI folder and entry, `generalImageCohortController`, the method item
runner and selection it alone uses, the cohort worker client, the worker's `/v1/cohort/*` routes, broker and journal,
`cohortBinding` and the `cohort-canary` reason, and the repair-draft flow that only a Set produces
(`repairDraft`, `openGeneralImageRepairSource`, `repairContext`). Collections and saved methods keep working.

Decisions:

1. What collections use at runtime moves under collection names: representative (sample) selection protocol, types
   and model contract, the backend `selectRepresentative` method, the budgets type, and the shared child-slot pool.
2. **Persisted strings do not change**, whatever the symbols are renamed to: the contact-sheet schema literal
   `general-image-cohort-contact-sheet-v1` and the digest domains `general-image-cohort-selection-policy-v1` and
   `general-image-cohort-selection-decision-v1`. A test pins each literal. *Outcome: the policy domain was only ever
   used by Sets — collections digest their policy under their own domain — so it was removed with them; the sheet
   schema and the decision domain are kept and pinned.*
3. IndexedDB stays at `DB_VERSION = 8` with the `imageCohorts` object store in place, because it holds the quota row
   collections share and store-name lists are pinned by tests. Nothing writes Set records any more.
4. Saved Set records would otherwise count against the shared 128 MiB quota for ever with no screen to delete them.
   They are purged once, when the collection store is first opened, and the quota row is recomputed from collection
   usage alone. Project delete/forget/erase keep cleaning the store. This deletes saved Set history; the changelog
   says so.
5. The worker stops emitting `cohortCapabilities` and `cohortSelection`, and the browser stops accepting them, in one
   commit. The protocol stays `general-image-v13`.
6. The worker no longer opens a cohort journal. An existing journal file is left on disk untouched.
7. ADR 0093's "Compute-only image sets" amendment gets a "Withdrawn 2026-11-12" note; ADR 0094's references to Sets
   are reworded to stand alone. `.codex/gia-image-cohorts.md` is deleted and links to it fixed;
   `.codex/gia-representative-selection.md` stays if collections use it, reworded for collections.

Proof: collection and method suites pass with assertions unchanged except where they named a Set; the literal pins
of decision 2; a purge test (Set rows gone, quota equals collection usage, collection rows untouched); `grep -ri
cohort` over source returns only the kept store name, the three persisted literals and their pins.

## Lane A — SAM 3.1 as the only segmenter (third)

SAM 2.1 served three things: the editor's local object selection (`/v1/sam/*`), the marketplace batch's box and
point fallback, and geometric task regions in the worker. SAM 3.1 already serves task regions and text prompts and
can take every prompt SAM 2 takes. This lane makes SAM 3.1 the only segmenter and deletes the SAM 2 runner, its
Python entry, its flags and its protocol.

Decisions:

1. **Truthful identity (ADR 0095's own rule).** Nothing relabels SAM 3.1 as SAM 2. The selection wire format becomes
   a neutral, browser-safe `samSelectionProtocol` that reports the real model id, checkpoint digest and score kind.
   The routes stay `/v1/sam/status` and `/v1/sam/segment` with the same pairing and limits, including the
   16-points-per-list cap the dialog was built around.
2. **ADR 0098** supersedes 0095's choice of model and amends 0096's "SAM 2.1 remains an available qualified backend".
   It states plainly what is and is not measured: SAM 3.1 geometric and text inference passed on MPS; there is no
   head-to-head against SAM 2.1 for point/box selection, and the marketplace fallback that rescued 17 of 81 images
   with SAM 2 boxes has not been re-measured on SAM 3.1.
3. **The browser boundary stays closed.** `check-segmentation-lazy-boundary` keeps failing the build if a browser
   source map contains the worker's SAM 3.1 protocol or runner; only its allow-list of selection files is renamed.
4. **Identifiers that may be stored do not change.** The command id `editor.select.sam2` is kept as an identifier
   (recipes, shortcuts and pins may hold it); its label and every other user-visible string say SAM 3.1. Stored
   records that name `sam2.1-hiera-small` (regions in saved methods, receipts) stay readable; nothing new is written
   with that id.
5. **Marketplace batch.** `--sam` accepts `none` and `sam31`; the box and point fallback runs on SAM 3.1 and is
   reported as `sam31-box`. Mask caches keyed to `sam2` are simply not reused.
6. **Flags.** The `--sam-python`, `--sam-checkpoint` and `--sam-code-root` group is removed. Passing a removed flag
   (these, or Lane C's `--intermediate-stage-bytes`) stops the worker with one sentence naming the replacement,
   instead of being ignored.
7. Known and unchanged: the SAM 3.1 runner does not respawn after a failure, so a failed runner now also stops the
   editor's selection until the worker restarts. Recorded in ADR 0098 as a consequence, not fixed here.

Proof: unit suites for the neutral protocol, the adapter and the dialog; the boundary check; one real SAM 3.1
point-prompt and one box-prompt inference through the worker route on this machine when the local model is present.
