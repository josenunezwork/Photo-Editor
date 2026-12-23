# ADR 2029 — Draft ADR: one format for what happened in a run

Date: 2026-12-22

Status: Draft. Decided in lane `cx/mb-f0-run-v1`, under the owner's delegated decisions.

## Context

Every batch tool and the app report a photo's outcome in words of their own: nineteen lists of status words and more than
200 reason words. `held` is a tool's judgement in one place, a person's in another and a pause in a third. Some tools exit 0
with photos on hold, others exit 2, and a wrong option also exits 2. A program that calls more than one tool has to learn
each report, and the easy mistake is to use a file because it exists.

## Decision

- One format, `run-v1`: `run.json` for the run and one line for each photo in `photos.ndjson`. The page for callers is
  [run-contract.md](../run-contract.md); the code is `src/lib/run/contract/`, which imports nothing outside itself.
- Four verdicts, `pass`, `look`, `held` and `failed`, closed for v1. They are the computer's answer. No tool can write a
  person's decision: the field for it is reserved, and the writer refuses it.
- One list of reason codes. A code is stable; its sentence may change. An unknown status word becomes `held`, and a reason
  can only make an answer stricter.
- `completed` in the batch journal, `corrected-fully` in `catalogue:fix`, and `ready` from Ask or the image engine become
  `look`, not `pass`: they say that work was done, not that a check passed. The verdict beside them, where there is one, decides.
- Exit codes: 0 all passed, 2 finished with photos that need a person, 1 did not finish, 64 bad arguments.
- The files live in `<out>/run-v1/`, because `method run` already keeps another `run.json` in its output folder, and
  its saved runs must stay readable.
- `running` is written before the first line changes and `finished` after the last one is on disk. A line counts only with
  its newline, and the last line for a key wins. A finished run whose two files disagree is refused.
- A photo's settings digest is on its line, not only on the run, so a tool with a different recipe for some photos can
  still reuse the others.
- Within v1 fields and codes are only added. Names for a decision, an approval, earlier attempts, the project and the
  limits of a run are reserved, so that paid steps, holds and people's decisions do not need a v2.

## Consequences

- No tool writes the format yet and no exit code changed. Tools adopt it one at a time, and keep their present reports.
- Many tools give reasons as sentences. They are matched by how they begin until the tools pass codes, and an unknown one
  becomes `needs-a-look` or `tool-error`. Verifier measurements are not photo outcomes and are not mapped.
- A new status word or listed reason in a tool fails `scripts/run/runContract.test.ts` or the scripts typecheck until it
  has a meaning.
