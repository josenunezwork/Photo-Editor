# Task-Success Scoreboard Schema V1

The V1 scoreboard is a canonical, Git-diffable record of task results for one or more named receipt
model identifiers. `scoreboard.v1.json` currently contains the deterministic baseline row. An empty
`rows` array remains a valid state for a fresh Stage A-style suite before it records a measurement.

## Top-level fields

| Field | Type | Contract |
| --- | --- | --- |
| `version` | string | Exactly `agent-task-success-scoreboard-v1` |
| `suite` | object | Exact suite metadata for the current task set |
| `claims` | string array | Exactly the four measurement-only statements in the [overview](README.md) |
| `exclusions` | string array | Exactly `model-quality`, `cost`, `deployment`, `live-provider`, and `visual-quality` |
| `rows` | row array | Zero to three unique model rows, canonicalized by `modelId` |

The suite object contains `taskCount`, `maxPlannedMutations`, and `ledgerMutationCeiling`. For V1
those values are 28, 4, and 8. Four is the executable `interactive-s` mutation budget. Eight is only
the wider ledger/wire ceiling.

## Row fields

| Field | Type | Contract |
| --- | --- | --- |
| `modelId` | string | Unique receipt model identifier, such as `agent-local-planner-v1` |
| `runsPerTask` | integer | `1` for the deterministic baseline or `3` for a provider row |
| `profile` | string | Exactly `interactive-s` |
| `budget` | object | Exact `maxTurns`, `maxMutations`, and `maxVisualObservations` values `20`, `4`, and `12` |
| `suiteDigest` | string | Exactly `56e336b2c43ea641f15c23fbb7efeb7e559397f441d17b3e24047b6dae6202b3` |
| `results` | result array | Exactly one result for every V1 task, canonicalized by `taskId` |

## Result fields

| Field | Type | Contract |
| --- | --- | --- |
| `taskId` | string | One stable id from the V1 suite; unknown and duplicate ids are rejected |
| `verdict` | enum | Primary-run verdict: `pass`, `fail`, `refused`, `unverifiable`, or `not-run` |
| `runVerdicts` | enum array | Exactly one item for N=1 or three for N=3; item zero must equal `verdict` |
| `plannedMutations` | integer | Must equal the task declaration and never exceed 4 |
| `observedMutations` | integer | Actual mutations consumed, bounded by the shipped four-mutation budget |
| `refusalCode` | string or null | Closed planner refusal code; non-null exactly when the verdict is `refused` |
| `runsAgree` | boolean or null | `null` for N=1; for N=3 it must equal whether all `runVerdicts` are identical |

`observedMutations` and `refusalCode` describe the primary run. An N=1 row cannot honestly claim
agreement. A primary `not-run` result records zero observed mutations.
Selection-coverage tasks remain visible as `not-run` until the real browser harness supplies that
host-owned evidence.

## Parsing and canonical form

Parsing fails closed on unknown keys, versions, verdicts, task ids, claims, exclusions, budgets,
duplicates, incomplete result sets, suite-digest drift, per-run cardinality drift, or inconsistent
refusal/agreement fields. Three full rows are the maximum that fit the shared 1,024-node canonical
JSON budget; larger publications use separate scoreboard files instead of bypassing that budget.
The canonicalizer sorts object keys and normalizes row and result order, producing one byte-stable
JSON string. There is no generated timestamp; the commit supplies chronology without noisy rerun
diffs.

V1 changes are additive only, and new fields must be optional. A breaking change requires a new
schema version and an explicit migration decision. No parser or test asserts a pass rate, passing
task count, verdict distribution, or score threshold.
