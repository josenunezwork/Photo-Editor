# IMP24 Lane D — keyless-first UX

**Read `.codex/imp24-common.md` first**, then ADR 0024 §Consequences. UI-only lane, almost entirely
in `src/ui/automation/**`. Do not touch flags, build config, budgets, or the planner lexicon.

## Goal

Today the workspace is written for a developer whose companion is temporarily down: it says
**"Gemini Offline"**, offers **"Recheck Connection"**, and explains how to start a companion with a
shell command and an API key. After ADR 0024 the shipped experience is **keyless by design** — that
copy now reads as a broken feature to every real user, and the shell instructions are noise they
can never act on.

Make the local planner the first-class, unapologetic default in a build, without removing anything a
dev-server user relies on.

## Scope

1. **Audit the copy first.** Enumerate every string, status, badge, and disclosure that presumes a
   provider — connection status, recheck affordances, companion setup instructions, the Gemini
   transfer-details disclosure, run-source selector labels, "chosen automatically because the
   companion is unavailable" phrasing, capability-catalogue framing. Report the list; then change
   it. Copy lives in `src/ui/automation/runWorkspace/copy.ts` and neighbouring components — keep it
   centralised where it already is.
2. **Two honest presentations, one component**, keyed off `__LOCAL_AI_COMPANION__` (lane A's C1):
   - **Build (keyless, the shipped default):** the local planner is *the* engine, described for
     what it is — deterministic, on-device, no network request, no account, same review and undo as
     everything else. No "offline", no "unavailable", no recheck button, no shell command, no
     provider transfer disclosure (there is no transfer). The privacy story is a genuine feature
     here: say so plainly, without marketing voice.
   - **Dev serve:** today's behaviour, verbatim. The companion, its status, recheck, and the full
     Gemini disclosure all remain.
3. **Capability honesty.** With the local planner as the engine, "22 capabilities · 13 ready" is
   measured against the *provider* surface. Make the shipped presentation describe what the keyless
   engine can actually do — derived from the lexicon's real coverage (lane E is widening it
   concurrently; derive from the exported constants, never hard-code a count or a list).
4. **Starters carry the weight.** With no free-form model, the starter goals are how a person
   discovers what works. Derive them from the planner's own matchable vocabulary so a starter can
   never advertise a goal the planner refuses.
5. **A refusal must teach.** `goal-unsafe-for-local-planner` currently lists forbidden words. In
   the shipped build it is the main way users learn the boundary — make it say what the planner
   *can* do next, pointing at real starters, not just what it won't.
6. **Tests**: both presentations render correctly under each flag value; no provider string appears
   in the keyless presentation; starters/capabilities derive from exported constants (assert
   identity with the source, not copies); the refusal surface names a real alternative.

## Out of scope

Adding planner capability (lane E). Any build/flag/budget change. Do not gate on `navigator.onLine`
— the keyless path is offline-independent and must never claim otherwise.

## Verification

Six gates plus `npx vitest run src/ui/automation`. `ui:contract:check` must stay clean — new
interactive surfaces need accessible names and keyboard reachability.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
