# METH1 — Project methods: author on samples, execute locally

READ FIRST: [AGENTS.md](../AGENTS.md), [PLAN.md](../PLAN.md#open-work), [Automation](../docs/AUTOMATION.md),
[automation contracts](../docs/agents/automation-contracts.md), [ADR 0150](../docs/adr/0150-paid-images-reserve-the-cap.md).

Owner direction (2026-11-17): projects should use the AI engine "a lot more cleverly with coding and skills" than
one request per photo. This spec is the design that direction produced; lanes run in the order of section 7, each
rebased on the previous lane's merge.

## Decisions taken for this programme

Decided by the planning session under the owner's delegation, 2026-11-17:

1. **Authoring spend:** an authoring run reserves at most $2.00 (model calls only, image generation off), shown before
   it starts and recorded under ADR 0150's reserve-then-actual rule. Running a saved method costs nothing.
2. **Escalation is never automatic:** photos that fail a check are listed as "needs a check". Sending any of them to the
   engine is a separate, visible choice with its own sharing and spending confirmation.
3. **Default sharing is unchanged:** only the samples the person sees and confirms leave the device during authoring.
4. **No hosting:** methods are local files and records; nothing new runs on a server.

The design below is the report of the design lane (Codex gpt-6.1-sol), kept with its measurements.



## 1. Recommendation and measured limit

Extend the existing **saved engine method** with a portable local recipe artifact. Use the existing project method library for names, parameters, immutable versions and proof, the local Ask/marketplace helpers for execution, and project Jobs for durable runs. Browser automation and a filesystem CLI must execute the same artifact and helper revisions. The person can call it a project skill; do not add a third recipe/skill store.

Do not implement this by loosening engine collections. Collections already reuse one method, but require shared previews and per-member model critique, have a 2 MP member limit, and do not yield native adjustment recipes. Keep that explicit worker/provider route intact and add the provider-free method execution path through Jobs.

A local probe attempted all **10 real product photographs** in the requested open fixture category. Nine decoded and produced 1200-square candidates; all nine processed sources were 12.46–50.32 MP. Four passed the existing background/framing/size checks. On inspected whole images and output-scale edge comparisons, **three were useful for the narrower white-background/centering task; one numerical pass still needed a check** because of a faint rectangular remnant and pale-glass edge ambiguity. Five other candidates retained original backgrounds or full frames; one source was refused by the worker's CMYK/ICC decoder. This supports a conservative initial estimate of **3/10 useful narrow-task results, 7/10 review/escalation**, not a general unattended success rate. No full tone/reference-matching success is established: these are different products, so the probe deliberately preserved exposure instead of matching unrelated product colours/brightness.

The architectural opportunity is substantial; the current quality coverage remains category-dependent. A saved method is a repeatable procedure, not a promise that its unseen inputs meet the procedure's assumptions.

## 2. Existing foundations and gaps

| Foundation | Current implementation and evidence | Missing part |
| --- | --- | --- |
| Closed recipes | `src/lib/automation/recipe/recipeTypes.ts:151–189`, `recipeSchemas.ts:9–166`, `runtime.ts:721–735`, `builtInRecipes.ts` | Fixed actions/presets/styles/text/colours/canvas size, isolate-subject and export exist. No typed adaptive cutout/frame/tone/check plan. |
| Recipe variables | `recipeVariables.ts:169–228` | String interpolation is useful for labels, text, colours and suffixes; it is not bounded numeric parameter binding or an expression engine. Do not expand it into arbitrary expressions. |
| Project recipe execution | `project/jobs/projectBatchPlan.ts:33–78,185–215,346–375`, `projectBatchExecutor.ts:316–356`, `jobs/types.ts:105–145` | Source/recipe/look witnesses, frozen snapshots, transient leases, retained results, previews and durable target outcomes exist. Need an explicit method plan kind and immutable method/check/proof snapshots. |
| Narrow adaptive Jobs | `projectBatchPlan.ts:236–245,412–425`; `docs/CAPABILITY_MATRIX.md:276–301` | Currently active-layer opacity/visibility measurements plus set-layer-opacity and an export-only recipe. It is not a general product-method executor. |
| Whole-set Ask | `agent/creativePartner/setRequestCompiler.ts:13–42`; `src/ui/automation/agentRun/creative/partner/useAskSetController.ts:553–569,631–818,868–931`; `src/ui/canvas/agent/partner/askSetWorkerOps.ts:408–674` | Already performs per-photo segmentation, matte/border evidence, sharpness, framing/background/shadow and set-median tone. It is more than N fixed photo requests. Its reusable procedure remains ephemeral UI/controller state. |
| Exact-size Keep | `askSetFullSizeKeep.ts:212–284`; `useAskSetController.ts:1007–1168,1217–1244` | Full-size execution, adjustment nodes, retained originals, one command per open photo and guarded project version restoration exist. New durable runs need source revision/digest binding beyond controller refs. |
| Named versioned engine methods | `src/lib/automation/generalImage/methodTypes.ts:7–93`; `methodProtocol.ts:19–40`; `methodLibrary.ts:130–175,200–242` | Name, purpose, applicability/exclusions, bounded scalar parameters, references, immutable content/parent digests and host-issued trials already exist. Artifact kinds are Python, composition and image-service, not an editor recipe. |
| Method UI | `src/ui/automation/agentRun/generalImage/GeneralImageMethods.tsx:210–295`; `collection/CollectionTask.tsx:566–568` | Inspect, Save to Project, select, delete, status and collection parameters exist. Method editing and local project rerun/proof UX are missing. |
| Collections | `generalImage/collection/collectionTypes.ts:13–44`; `scripts/generalImageWorker/collectionBroker.ts:256–269,350–382`; `collectionManifestProtocol.ts:34–49` | One immutable method over up to 500 bound members, aggregate allowance, canary/Continue, pause/recovery and separate delivery. Requires `sharePreviews: true`, positive model allowance and per-member critique; 2 MP/member. |
| Collection learning and sampling | `collection/useCollectionLearning.ts:36–48`; `collectionLearningHandoff.ts:42–66`; `scripts/generalImageWorker/collectionSampleSelectionModelContract.ts:39–49`; `collectionSampleSelectionTypes.ts:9–11,36–46` | Learning opens one chosen original as an ordinary task. Sample sheet chooses one canary from up to 12 cells. Neither authors/proves one method on 3–5 diverse teaching examples. |
| Local helper toolbox | `scripts/generalImageWorker/pythonToolCatalog.ts:41–146`; `modelContract.ts:304–306,417–454` | Revisioned framing, matte edges/defringing, shadow, harmonization, recolour, composition, matting and perspective helpers exist. Python-only helpers are not browser capabilities. |
| Sandboxed code | `scripts/generalImageWorker/dockerRunner.ts:13,177–195`; ADR 0090 | Generated Python runs in local Docker with no network, non-root/read-only/CPU/memory/time bounds, NumPy/SciPy/Pillow. No Pyodide reference was found under `src`/`scripts`; there is no supported browser Python runner or host-Python fallback. |
| Filesystem pipelines | `scripts/catalogue/stages.ts:42–87,95–119`; `scripts/catalogue/consistency.ts:424–511,514–711`; `consistencyIO.ts:26–79`; `scripts/catalogueTone/run.ts:37–104` | Deterministic local cutout/layout/linear-light resampling, set measurements, correction confidence, source/output hashes and immutable candidate outputs exist. `catalogue:tone` also retains editable effect-node projects. Pipeline policy formats are not the saved engine method artifact. |

Source material read also includes `docs/AUTOMATION.md` (recipes, Jobs, tone, CLI and product separation sections), `docs/agents/automation-contracts.md`, `automation-agent-kit/AGENT_RULES.md`, and relevant `docs/CAPABILITY_MATRIX.md` entries. The matrix's marketplace section (`:705–718`) remains explicit about partial coverage and unchecked semantic claims. Older qualification text describes procedural-only fixtures; real photographs are available for this probe now, which does not retroactively qualify those older results.

### Important contradictions to resolve explicitly

1. Existing collections approach reusable execution but contradict **samples-only sharing**, **no per-photo provider work**, **ordinary-size member intake** and **editable recipe outputs**. Their review/cost/size restrictions must not silently disappear.
2. Whole-set Ask already performs local set-level analysis. What is absent is a durable frozen method/target, multi-sample proof and one portable runner.
3. Existing Jobs critics are deliberately advisory and swallow failures (`projectBatchExecutor.ts:91–107`); ordinary after-state collection occurs after recipe execution including exports (`:345–347`). They cannot be repurposed as hard pre-export method checks.
4. The recipe runtime already breaks on `needsCheck` before later export steps (`runtime.ts:721–735`); reuse this outcome mechanism with structured method checks.
5. `applyAskSetFullSizeToActiveDocument` has optional expected-document checks, but its controller caller does not pass `expectedDocument` (`askSetFullSizeKeep.ts:212–250`, `useAskSetController.ts:1022–1028`). A persisted method must verify a fresh exact source and revision rather than trust old draft refs.
6. Existing Jobs result retention changes a project head (`src/automationRuntime/useAutomationRuntime.ts:258–261`, `src/ui/projects/retainProjectBatchResult.ts:15–26`). Reuse its version/publication machinery only at Keep; candidate preparation needs detached storage.
7. The catalogue consistency worker calls `decodeSource`, which rejects a CMYK/ICC photo in this probe (`consistencyIO.ts:29`, `marketplaceBatch/decode.ts:113–123`). A colour-managed sibling route already exists (`decode.ts:172–287`), but it is not wired into this worker. Keep this as an explicit unsupported input until integrated and tested; do not strip or ignore the profile.

## 3. Concrete method artifact and execution

Use the next supported version of `general-image-method-*` (currently v1–v5), adding `artifact.kind: 'recipe'`. The following is a **proposed shape**, not an existing valid schema:

```json
{
  "schema": "general-image-method-v6",
  "name": "White studio product",
  "purpose": "Consistent white studio presentation",
  "appliesWhen": "An admitted product matte or a plain studio sweep is available",
  "excludes": "Unresolved glass, thin parts, lifestyle scenes or cropped subjects",
  "parameters": [
    { "name": "margin", "type": "number", "min": 0.05, "max": 0.2, "default": 0.075 }
  ],
  "referenceSlots": [],
  "artifact": {
    "kind": "recipe",
    "execution": "device-local",
    "capabilityRevision": "project-method-local-v1",
    "targetProfile": {
      "width": 1200, "height": 1200, "background": "#ffffff",
      "tone": { "mode": "preserve" }, "shadow": "keep"
    },
    "helpers": [
      { "op": "subject-evidence", "revision": "qualified-revision" },
      { "op": "frame-subject", "margin": { "parameter": "margin" } },
      { "op": "background-fill", "mode": "plain-or-admitted-matte" }
    ],
    "recipe": { "steps": [] },
    "checks": [
      { "metric": "subject-position", "tolerance": 0.025, "required": true },
      { "metric": "subject-fill", "tolerance": 0.04, "required": true },
      { "metric": "background-evenness", "maximum": 4, "required": true }
    ],
    "onCheckFailure": "needs-check"
  }
}
```

The actual implementation must carry the complete validated `AutomationRecipe` fields; the sketch elides those. Definition/version metadata stays in the existing method envelope. Add explicit helper revision IDs per operation, reference-profile digest, limits (steps, pixels, bytes, memory, check count and time), typed measurement scopes/units, and bounded bindings. No arbitrary formulas, JS/Python strings, module paths, shell commands or provider selection. A host-derived fresh subject handle is transient input, never persisted execution authority. Existing recipe string variables remain compatible, and minted history steps remain human-minted only; an engine cannot manufacture mint provenance.

The original recipe schema is a good **fixed-step sublanguage**, not a sufficient method format by itself. Add closed typed operations for measurement, cutout policy, framing/centering, background, shadow and reference tone. Do not represent framing as canvas resize, foreground/background colour selection as actual fill, or cross-SKU brightness matching as white-balance proof.

Freeze the intended target and reference statistics during sample proof. New photos must adapt towards that frozen target. Recomputing the current set median is useful in current Ask, but changes a saved method's meaning; “Update method from this set” creates a new version. Require comparable same-product or explicit neutral/grey reference evidence for tone matching. Missing reference means preserve tone plus “not measured” or needs-check according to the user's required goal, never infer white balance from the product's own colour.

The compiler produces one immutable resolved plan and host-verified digest. Browser worker, full-size Keep, project Jobs and CLI use that plan and the same helper implementation. Use shared UI-neutral modules under `src/lib/automation/` and existing marketplace/selection/colour code; UI/canvas modules inject pixel/GL ports. Do not import a React controller into a library. Optional heavy capabilities stay lazy and advertised honestly. Python methods remain a separate worker execution kind and can still be useful for novel coding; generated Python must not be automatically promoted into trusted browser helper code.

Persist each execution receipt separately from the method: method/invocation/helper/check digests, original-byte hash, decoder/profile/orientation and pixel identity, source document revision, derived operations and parameters, before/after measurements, each check outcome/reason, output hashes, and publication/delivery receipt. Protect privacy: no raw photo, source path, handle, key or automatic consent enters portable method JSON. References that need image content are explicitly packaged selected assets or reattached digest-bound local inputs. A tiny frozen numeric target can be portable without embedding a private reference photograph.

## 4. Authoring, proof and per-photo decisions

### Local selection and explicit sharing

Before any model call, locally inventory the selected files and choose 3–5 varied samples by deterministic features: aspect/size, alpha/plain-versus-textured background, subject/border confidence, tone/lighting and material risk where known. Use representative medoids plus difficult extremes; let the person replace any tile. Show when the sample does not cover a group. Keep whole-set thumbnails, filenames, metadata and feature census local; a remote chooser cannot see all images under a samples-only promise.

One visible authoring choice names the 3–5 exact sample IDs, preview dimensions/detail crops, words/reference content, recipient(s), cap and time limit. Default image synthesis is off. The author receives only those sample copies, the requested result, explicit reference sample(s), the actual local capability catalog with limits/revisions, and bounded local sample evidence. A reference photo counts among the disclosed image inputs; it is not a hidden sixth upload. Bounded crops of the same disclosed samples may remain within the original crop disclosure and allowance. Any additional photo/reference or wider payload requires a new visible choice, even when allowance remains.

Add a separate `author-project-method` planner contract instead of masquerading as a collection child. It returns a method proposal, applicability/exclusions, parameter values and proposed checks. Host validation rejects invented helper IDs, unsupported formats/ranges, missing required checks and executable escape hatches. Model assertions cannot issue a proof receipt or grant publication. Existing method creation/use/retire and digest machinery remain reusable.

Enforce the same sample allowlist at **every** outbound adapter, including input-token-count preflight: `provider.ts:473` sends input images before the generation request at `:480–481`. Also cover Codex/Claude CLI image arguments and any Gemini route. A test must inject an unrelated target and show both preflight and generation refuse it. Saved samples or a paired worker connection are not standing consent.

### Bounded authoring cost

Proposed initial authoring budget: 3–5 samples, one plan + one proposal + at most two revisions, **four sequential model calls**, no paid image generation, 20-minute maximum. Existing ordinary call-cap bounds are 8–48 (`generalImage/types.ts:33–38`), so this needs its own authoring-call limiter rather than an invalid value in the existing field.

Using the repository's checked-in Sol price table only (`scripts/generalImageWorker/providerRouting.ts:6–14,27–30,43–60`):

| Item | Proposed reservation ceiling |
| --- | ---: |
| One call, 64,000 input / 8,192 output tokens | 401,920 micro-dollars, rounded displayed ceiling $0.41 |
| Four author calls | $1.64 |
| Optional expert visual critique of admitted sample before/afters | Additional visible $0.41 |
| Local sample proof and the rest of the set | Zero provider calls / $0 provider fees |
| Exception sent for a new engine request | Separate displayed grant and allowance |

A one-call multi-sample visual critique envelope is proposed, not an existing critic contract. A critic can advise on visual before/afters; it cannot establish execution or issue host proof. Host-issued execution evidence and explicit human sample acceptance remain separate.

These are **code-table admission ceilings**, not refreshed provider prices, an invoice, a measured authoring run or permission to spend. Recompute from the resolved model's current supported price/cap at the time of implementation and disclose exact route. A method that needs another author call pauses when its cap is reached. Track all uncertainty conservatively; no automatic retry after possibly dispatched work and no reset on reload. Report actual over-cap usage truthfully and stop, consistent with ADR 0150.

API admission checks existing per-call/remaining allowance at `provider.ts:475–478`; they do not control a provider's billing system. Subscription CLI routes have nominal local ledger reservations and successful $0 ledger entries while consuming subscription quota (`codexCliProvider.ts:21–24,55–58,145`; Claude has analogous accounting and a separate CLI budget guard). Describe these as quota-consuming, not free service. Paid image generation stays disabled throughout the proposed local method authoring route unless separately chosen.

### Local sample proof

Run all samples locally in disposable, exact-source-bound working documents. Show original/result pairs, required-check evidence, whole photos and 1:1 output detail at pale edges, holes, lettering, thin parts and contact shadows. Prove full-size source handling; preview dimensions may be small, but sample proof cannot refuse ordinary 12 MP originals merely to make validation cheap. A contact sheet alone is insufficient.

The person accepts the exact sample results and method version, then sees “Proven on these samples” with coverage/exclusions. The proof binds method/invocation/reference/helper/check digests and each source/candidate identity. Changing any relevant field invalidates current proof and creates/requires a new version. Selection, Save, sample approval and Continue never edit other photos or authorize uploads. Sample proof supports proceeding; it does not certify unseen photos.

### Fresh per-photo checks and escalation

For every target: revalidate source/capability → derive fresh evidence/matte/geometry → execute to an isolated candidate → check actual output → retain candidate/evidence → classify. Suggested initial check vocabulary:

| Check | Initial rule / limitation |
| --- | --- |
| Source/authority | Exact source revision/hash, decode/profile/orientation and resource capability match. Mismatch is blocked; never write a different photo. |
| Local segmentation | Declared matte route available; source alpha/supplied matte or qualified local method. Missing/low confidence, empty/insane mask, thin/transparent/reflective ambiguity or frame-cut subject is needs-check. |
| Framing | Existing fill tolerance 0.04 and centre tolerance 0.025; border-contact rules preserve source edges rather than pretend a cropped product can be restored. |
| Background | Existing channel deviation ≤3 and RMS ≤4 on the declared exterior. Include local spatial residual/rectangular-boundary evidence; today's global statistics missed one such defect. |
| Tone | Explicit neutral/comparable reference, bounded gains/EV and clipping; unavailable or capped required match is needs-check. Do not compare a black shoe to a pale bottle as exposure peers. |
| Preservation | Original subject/alpha/protected-region consistency under known resampling and declared adjustments, labels/detail/holes risk. Numerical preservation is not semantic product identity proof. Unknown semantics remain visible. |
| Size/export | Exact dimensions, approved output format/profile, declared enlargement cap and checked final bytes. No silent upscale or changed output policy. |

Use `checks-passed`, `needs-check`, `unsupported`/`blocked`, with pass/fail/unavailable per metric and the reason. “Checks passed” is not photographic approval. No giant numeric quality score hides missing evidence. Record ordinary size-only or retained-background outputs as useful partials, not completed white-background jobs.

Checks control automatic continuation/export qualification. Preserve visible results for human review and an explicit Keep with warnings where the result is valid; do not make a model's opinion a Keep gate (ADR 0107). Invalid source/authority or corrupted pixels still cannot be published. Required check failures do not export unattended; the person can review the candidate, adjust the method or explicitly choose a manual outcome. Set thresholds prospectively and validate them on independent difficult photos before claiming safe automation.

“Needs a check” defaults to a local review queue. Picking an item sends nothing. “Ask the engine about these 2” names the additional exact photos, preview/crop sizes, recipient(s), request and incremental allowance; it creates a new task-scoped grant and preserves the original local outcome. A samples-only authoring grant never includes exceptions. An optional preapproved failed-photo budget would need an explicit separate standing choice and bounded membership/maximums; do not introduce that default in the first slice.

## 5. Person-facing workflow, CLI, history and compatibility

At the project level: type the desired set result → see 3–5 chosen examples and the sharing/cost choice → engine writes the method → see local sample drafts → steer → “Save Method” / “Use on these photos” → see candidates and a failures-first review queue. Display method name/version, editable parameters, fixed reference/target, plain-language steps, applicable/excluded cases, sample proof and check reasons. Advanced inspection exposes the exact JSON/helper versions without putting implementation terms in the normal flow.

Editing steps/parameters/reference makes a new immutable version and previews its effect; it does not update photos or silently mutate existing jobs. Rerun uses new selected sources and the frozen proven target, without provider access. Updating from a new set is an explicit new version/proof action. New material or lighting outside sample coverage is shown as uncertain. Save records local data; it is not a run, Keep, export or provider grant.

Jobs needs a `project-method-v1` kind: freeze exact method version/invocation, helper revisions, proof receipts, target membership and source witnesses. Reuse IDB/Web Locks, epochs, transient leases, target ledger, results retention and pause/cancel at safe boundaries. The method runner stages candidates in detached result storage; it must not call the existing project-head `retainProjectResult` port before explicit Keep. That current port calls `retainProjectBatchResult` → `saveProjectEdit` and changes the project head (`src/automationRuntime/useAutomationRuntime.ts:258–261`; `src/ui/projects/retainProjectBatchResult.ts:15–26`). Keep alone promotes the exact staged candidate to the guarded project version/head. Store hard-check receipts before publication/delivery. Resume may continue proven unattempted work; uncertain writes require reconciliation and must not be blindly replayed. Do not store full-resolution source pixels in method metadata.

On open photos, preview writes no History and a kept result creates exactly one command; native tone remains adjustment nodes. Background/frame results retain originals and their explicit editable layer/mask/transform structure where available. Project results get named editable versions with source head witnesses and guarded per-photo restoration receipts. A bulk Keep names its exact selected results and creates one command/version per affected photo; expose each photo's Undo and never imply one cross-document atomic Undo that does not exist. If later edits make a command no longer top-of-history, do not silently undo those later edits. CLI writes new candidates/native projects to an explicit destination and never edits open documents or overwrites sources. External delivered files are factual outputs, not editor Undo.

Provide an additive CLI entry (proposed `project:method`) that accepts a method JSON/package, selected inputs/listings, explicit parameter file and a new output directory. Use the same validator/compiler, capability catalog and helper implementations; headless WebGL is an adapter when needed, not a second recipe translation. Default provider availability is absent, not merely unused. Record source/output hashes, actual file-write verification, native projects, CSV/JSON exception ledger and local contact sheet. Continue independent failed items. Resume binds original bytes, method/profile/helper digests and output receipts. Browser downloads distinguish handoff-requested from observed file delivery. CLI import of an artifact does not arm any provider or grant browser filesystem authority.

Add closed `inspect/preview/run-method` commands through `src/lib/automation/recipe/commandManifest.ts` and its existing typed parser/bridge; each command declares its actual side effects at definition. Run prepares candidates; publication and external delivery remain their explicit actions. No arbitrary command strings, scripts, imports or file paths reach browser automation. Regenerate generated artifacts only during integration. Package portability must include the method and explicit dependencies in export/import/backup; current method-library presence alone does not establish that portable-project roundtrip. Test it before advertising portable skills. Across GPU/driver/decoder hosts promise identical artifact semantics and bounded visual/numeric parity; byte identity needs specific qualified environments.

Compatibility is a release prerequisite. Today `methodLibrary.ts:120–127,145–147` treats an unparseable method row as a corrupt library. Ship a compatible reader that recognizes the new inert format read-only, then capability-gate execution and finally enable writing. Old v1–v5 methods remain unchanged. Rollback only to that compatible reader; do not strand unrelated methods. Current quota is 20 methods ×3 versions (`methodTypes.ts:12`, `methodLibrary.ts:239–242`); do not auto-delete old versions to make editing appear unlimited. Provide explicit version management and preserve proofs/referenced job versions.

## 6. Measured feasibility and retained evidence

The originals were read in place from the authorized fixture root. No original files were copied, renamed, written, committed or sent to a service. Anonymous IDs appear below; original mapping exists only in private scratch `rows.json`. Derived previews/candidates/screenshots remain in the scratchpad. There were no paid provider calls, segmentation model downloads, SAM runs or image synthesis requests.

Probe setup, recorded before results in `probe-01/protocol.json`: all 10 product-category PNG/JPEG photographs; target white, 1200 ×1200, minimum margin 0.075; preserve source tone and existing shadows. Each worker measures the original; a second fresh worker executes the existing `scripts/catalogue/consistencyIO.ts` worker and `consistency.ts` correction. A fresh source hash is checked. The CLI's directory-wide set median was deliberately not used: all these different products are not one comparable exposure group. Each target is a singleton with no exposure target; its own measured white balance produces effectively unity gains. This is a deterministic-piece feasibility probe, not an engine-authored method, sample training experiment or a CLI end-to-end qualification.

| Anonymous photo | Source MP | Existing route | Output and checks | Visual narrow-task verdict |
| --- | ---: | --- | --- | --- |
| 01 | 22.07 | Plain background field | Background/frame/size pass | Useful candidate; detail/label and base retained at inspected scale |
| 02 | 12.46 | Plain background field | Background/frame/size pass | Useful candidate; source shoe texture/laces/shadow retained |
| 03 | 50.32 | Tone and size only | Background/subject checks fail | Needs a check; dark scene/reflection retained |
| 04 | Not decoded by this worker | CMYK/ICC refusal | No candidate | Unsupported here; needs colour-managed decoder path |
| 05 | 22.12 | Plain background field | Background/frame/size pass | Useful candidate; both shoes/laces/sole detail retained |
| 06 | 15.05 | Bounds and tone fallback | Background/fill fail; frame retained | Needs a check; dark original presentation retained |
| 07 | 17.98 | Plain background field | Background/frame/size pass | Needs a check; faint rectangular base remnant/pale glass boundary |
| 08 | 12.98 | Tone and size only | Background/subject checks fail | Needs a check; retail scene retained |
| 09 | 24.16 | Tone and size only | Background/subject checks fail | Needs a check; multi-product scene retained |
| 10 | 24.39 | Tone and size only | Background/subject checks fail | Needs a check; lifestyle scene retained |

Results: 9/10 candidates; 4/10 background/framing/size numeric passes; **3/10 provisionally visually useful for that narrower task**; 0/10 proven full tone/reference results. The three are this report's inspection judgment, not owner acceptance or unattended semantic certification. Photo 07 demonstrates the need to keep machine and visual verdicts separate. No exact subject extraction was admitted: all four normalized candidates used a shadow-preserving field. Do not describe this as four successful transparent cutouts or evidence that the existing browser/SAM path has the same pass rate.

Measured summed processing for the nine successful two-pass attempts: **134.998 seconds** including subprocess startup/IPC, **127.030 seconds** worker-reported work. Correction pass only: **86.891 seconds** including startup/IPC, mean **9.655 seconds** per processed image. Mean combined processing is **15.000 seconds**; per-image combined range **5.718–27.765 seconds**. Maximum per-worker peak RSS was **3856.375 MiB** for the 50.32 MP source. These are serial observations on a shared busy machine, not isolated benchmarks or an SLA. They exclude manual analysis, browser review, the first failed CMYK attempt and its small retry, and are not a continuous end-to-end wall time. No throughput improvement or baseline comparison is claimed.

The first scratch driver aborted at the fourth, independently unsupported image; it was changed to record the exception and resume only unattempted images. The source worker was not changed. An initial scratch summarizer invocation could not resolve an out-of-root Vite file; rerunning with explicit scratch `--root` and this checkout's Vite config succeeded. This is tooling evidence, not a product test failure.

One private Vite server ran at `127.0.0.1:48000`, one Playwright script and one Chromium browser. A local anonymous before/after proof used real clicks and Enter activation at 1440 ×900, decoded all nine candidates, captured whole results and output-scale upper/lower detail for the four numeric passes. No layout changed, so a 1280 ×720 product check was not needed. No page errors or external HTTP requests were observed by the page/context recorder. The browser was closed and the Vite server stopped; port 48000 was checked closed. This was review of local candidates, not an implemented project-skill UI journey or browser-helper parity proof. Some Unicode scratch labels have mojibake because the scratch HTML lacks a charset; the candidate pixels and numeric receipts are unaffected.

Private scratch evidence:

- `probe.mjs`, `summarize.ts`, `browser.mjs`: exact orchestration and inspection scripts.
- `probe-01/protocol.json`, `rows.json`, `summary.json`, `timing.json`, `browser.json`: policy, exact original bindings, outputs, measurements and browser requests.
- `probe-01/measure/previews/`, `correct/images/`, `correct/previews/`: derived outputs only.
- `probe-01/overview.png`, `whole-*.png`, `upper-*.png`, `lower-*.png`: inspected proof.
- `probe-01/visual-review.json`: separate visual decisions and limits.

Do not copy this evidence or fixture mappings into tracked files without a new explicit decision.

## 7. Implementation lanes, ordered dependencies and first failing tests

Each lane owns its trigger-to-result path; hot-file edits remain small. Use isolated worktrees, no overlapping writers, and a shared contract specification before the implementation round. The following are proposed work packages and tests, not changes made by this report.

| Order / lane | Owned paths | First failing test before implementation |
| --- | --- | --- |
| 1. Portable contract and compatible reader | `generalImage/methodTypes.ts`, `methodProtocol.ts`, compatibility/qualification/library parsing; `scripts/generalImageWorker/methodSchema.ts`; recipe schema/types/variables compatibility | New recipe-kind method roundtrips with bounded bindings/checks; existing v1–v5 stay readable; unsupported new capability stays inert without poisoning the library. Changed helper/check digest invalidates proof. Unknown op/code-string/range rejects. Ship reader before writer. |
| 2. Shared local method runner and fidelity | UI-neutral local executor; `askSetWorkerOps.ts`, `askSetFullSizeKeep.ts` adapters; shared marketplace/selection/tone/math helpers; catalogue decoder adapter | Same frozen artifact on different-sized sources derives fresh geometry, retains effect nodes and source, returns needs-check on missing required evidence, and never exports/publishes failed automatic work. Add the probe's CMYK/ICC case to demonstrate colour-managed intake; plain pale-glass remnant is an independent hard-case regression. |
| 3. Sample-only authoring and budget | New bounded authoring contract; engine `modelContract.ts`, provider/preflight/CLI/Gemini outbound adapters, author-call ledger | Admit 3 samples plus a fourth unrelated target: preflight, generation and CLI args contain only admitted samples; attempt five refuses under four-call cap with no new request. Deliberately inject the unrelated image / bypass cap, observe guard test fail, restore. |
| 4. Multi-sample proof and saved versions | Method proof/qualification types/library, sample selection, method editing/version UI model | 3–5 accepted source-bound trials permit saving exact version; changed parameter/reference/helper/sample makes proof stale and Save refuses; an unknown measured field is unavailable, not pass. Break/restore the storage-proof guard deliberately. |
| 5. Durable Jobs and exact publication | `project/jobs/types.ts`, database/plan/executor/coordinator, result/version receipts; full-size Keep resource lifecycle | Detached candidate staging is owned here; current `retainProjectResult` must not publish during a run. Sample approval plus completed local execution leaves project heads, version counts and History unchanged until Keep. Frozen method executes after catalog edits; stale source cannot Keep; failed target is durable needs-check and next target runs; resume never repeats uncertain export/Keep. One explicit Keep creates one command/version per named photo and exact Undo. Deliberate publication/source/storage fence break/restore required. |
| 6. CLI and closed automation | `recipe/commandManifest.ts`, parser/bridge/runtime adapters; additive filesystem CLI; adapters in `scripts/catalogue/` and native project output | Identical method bytes/digest resolve through browser and CLI with no provider transport; input bytes preserved; final output/native-project/hash receipts verified; independent failures continue; existing paths cannot be overwritten. Test missing capability and out-of-range parameters fail before effects. Break/restore stored-data/output guards. |
| 7. Project Ask flow, exception review and optional handoff | Set request compiler/controller and project method/sample/exception UI, `GeneralImageMethods.tsx`, explicit failed-source handoff | Desired set request reaches sample proof → saved method → local run → reviewed Keep → exact Undo → new-photo rerun with frozen target. Selecting an exception or changing a method sends/writes nothing; only its visible sharing/cost choice can escalate. Real mouse/keyboard at 1440 ×900 and 1280 ×720 if layout changes. Deliberate consent/recipient/Keep guard break/restore. |

After lane 1, local executor work and bounded authoring work can proceed independently against the same frozen contract. Lane 4 consumes 1/3; Jobs consumes 1/2/4; CLI consumes 1/2; the UI completes the integrated path. Do not wait for paid authoring to prove provider-free execution. The integrator owns source-move/new-subsystem specs, ADRs, changelog, PLAN, generated artifacts, lint/pins/build/bundle/census and merged gates.

Likely affected browser specs when implementing: `tests/e2e/ask-set-apply.agent-run.browser.spec.ts`, `cp-series-review.agent-run.browser.spec.ts`, `general-image-methods.agent-run.agentic.browser.spec.ts`, `creative-series.agent-run.browser.spec.ts`, and `catalogue-tone.editor-canary.spec.ts` only if its tone behavior changes. Add a correctly collected project-method journey. This report changes nothing they pin; none needs repair now and none was run. A future new command/schema must regenerate its pins/artifacts rather than hand-edit generated output.

## 8. Risks, decisions and owner choices

**Design recommendation: one method identity.** Extend saved engine methods with a local recipe artifact rather than create another skill namespace. Old recipe imports and Python/image-service methods retain their existing semantics and capabilities.

**Design recommendation: frozen target.** A method's accepted reference/tone target stays stable across batches. Updating the target or capability semantics creates a new version and sample proof.

**Design recommendation: hard checks separate from critics.** New local checks determine automatic completion/export eligibility and produce specific needs-check reasons. Existing model review remains advice beside an inspectable/keepable valid result.

**Design recommendation: local Jobs route.** Use a provider-free project method runner without weakening current collection sharing/review guards. Samples-only authoring and a later exception upload remain distinct grants.

The main risks are false confidence on glass/thin/reflective products and labels, inappropriate cross-product tone normalization, sampling that misses a rare material/view, divergent browser/CLI decoders/helpers, ordinary-size memory (observed up to 3.77 GiB), output/native-editability gaps, reader rollback corruption, and quota-limited version history. A source hash, geometry metric, source-preservation assertion or model critic cannot establish attractive, faithful catalogue photography by itself. No paid fallback can reliably compensate for a wrong local assumption without showing the person what would be sent and spent.

Owner decisions: whether the method-authoring route is offered automatically or remains explicitly requested; the actual paid authoring allowance/model route; whether any future automatic failed-photo escalation is permitted and its exact membership/payload/recipient/spending bounds; any change to default remote sharing; and whether a hosted engine should remove the local-worker requirement. The initial implementation needs none of the default-upload, automatic paid escalation or hosting decisions: explicit sample-only authoring plus a local review queue can ship first. This report selects no default remote sharing/spending policy and authorizes no expenditure.

### Relevant ADRs

- 0025 `0025-cost-budgets-are-not-authority-budgets.md`: budget is separate from action authority.
- 0046 `0046-byo-key-browser-provider-transport.md`: agentic-only explicit BYO provider boundary.
- 0090 `0090-general-image-compute-worker.md`: optional local sandbox; no host-Python fallback.
- 0091 `0091-general-image-native-candidates.md`: candidate/publication boundary.
- 0092 `0092-general-image-services.md`: model/image recipients and spending.
- 0093 `0093-general-image-task-loop.md`: method creation/use/trial/repair lifecycle.
- 0094 `0094-general-image-collections.md`: immutable member/method/allowance, canary, recovery and separate delivery; includes sampling/learning/reference amendments.
- 0095 `0095-fixed-native-sam-selection.md` and 0098 `0098-sam-3-1-only-segmenter.md`: selection history; 0098 supersedes model choice.
- 0096 `0096-task-bound-sam-regions.md`: bounded region/native composition authority.
- 0097 `0097-engine-connection-for-the-tab.md`: connection is not task consent.
- 0106 `0106-drafts-preview-keep-applies.md`: ordinary-size full Keep, preview without History.
- 0107 `0107-engine-result-is-keepable-on-arrival.md`: model review is advice, not Keep authority.
- 0108 `0108-bounded-local-catalogue-tone.md`: explicit local tone/effect policies.
- 0109 `0109-local-catalogue-conductor.md`: local immutable attempts, listings and exceptions.
- 0114 `0114-kept-ask-look-on-open-photos.md`: set look previews, individual Undo and recipe reuse.
- 0115 `0115-engine-discovery-and-send-estimates.md`: visible connection/sharing and honest estimate.
- 0116 `0116-engine-followup-chain.md`: shared allowance across followups.
- 0123 `0123-whole-photo-engine-scaling.md`: outbound scaling and full-document result disclosure.
- 0147 `0147-project-round-decisions-and-budgets.md`: retained project results and project-work budgets.
- 0150 `0150-paid-images-reserve-the-cap.md`: cap reservation and truthful observed usage.

### Verification and handoff

No commits: deliberately report-only. No repository files changed; final status is clean. No tests, typecheck, build, lint, pins, census, gate or existing e2e spec ran, because no product code changed. Actual local image processing and one scratch browser proof supplied feasibility evidence. No deliberate break/restore applies to this report; the listed implementation lanes specify where future authority guards require it.

Not verified: paid method authoring, actual authoring invoice, browser/CLI shared-method parity, new skill UI, exact full-size Keep/Undo for the proposed artifact, native SAM/Python/Docker readiness, real product colour accuracy, semantic label/product preservation, cross-driver byte identity, large-catalogue throughput or release readiness. No shared branch state, deployment or sibling worktree was changed.

Co-Authored-By: Codex <noreply@openai.com>

## Decision 2026-11-17: on-device salient-object model parked (branch cx/cut-local-sod, not merged)

Decided by the planning session under the owner's delegation. The cut-local-sod lane (Claude Opus 5.5) built a first-use on-device object segmentation fallback for saved-method subject evidence: IS-Net "general-use", Apache-2.0 weights, LiteRT conversion `litert-community/DIS-ISNet-LiteRT@1b966dbe2f33bd5ca1299cf94fbab59265210b6b` `dis.tflite`, 176,223,448 bytes, SHA-256 `0c3c93b6a2a65e7c69137ec82596944e6bfb97d982c75bab03acb0738dbaa087`, on the already-shipped `@litertjs/core`, no new npm dependency. It works in browser and CLI and refuses people, busy scenes and undecided mattes. It is not merged because:

- Benefit on the 71-photo corpus is 4/71 → 5/71 (one clear glass bottle); every food photo is judged busy before the model sees it.
- Cost is a 176 MB first-use download (no smaller commercial-licence LiteRT file exists; the ONNX conversion is AGPL-3.0) and ~5 s per refused photo on CPU.
- The standalone build's connect-src blocks the download, so production would need a CSP change to allow huggingface.co and its CDN hosts; the file is too large to self-host on Cloudflare (25 MiB per file).
- IS-Net was trained on DIS5K; whether its terms allow commercial use of derived weights is unchecked.

Revisit when a smaller (≤ 50 MB) commercially-clean model exists, or when the corpus shows ≥ 5 photos the model would rescue. Reusable from the branch if revisited: the Node LiteRT runner (`scripts/marketplaceBatch/liteRtNode.ts`), the WebGPU-vs-CPU agreement check, and the service-worker rule that keeps downloaded model caches across deploys.
