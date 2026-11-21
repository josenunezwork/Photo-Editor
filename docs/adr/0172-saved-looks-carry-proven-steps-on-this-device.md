# ADR 0172 — Saved Looks Carry Proven Steps on This Device

Status — Accepted. This was decided by the planning session under the owner's delegation on 2026-11-20.

This supersedes the runtime-only status of [ADR 0161](0161-engine-written-capabilities-run-in-a-sandbox.md).
Teach a Step in the agentic build can ask the connected engine to write a step with explicit
metadata consent and separate opt-in for chosen sample previews. Held-out photos are evaluated
locally. Save Step becomes available after the samples and held-out checks pass. Once saved, the
step runs on-device under the existing sandbox, and a result that fails a step needs review.

The look retains bound step proofs and verification bundles through same-device reuse, editing,
renaming and reproof. Turning a step back on or returning to earlier settings can create a proven
version N+1 at the earlier content digest, replacing the superseded row at that key. The portable
`.look.json` remains the nine-key `general-image-method-v6` format understood by `npm run method`.
The definition may carry step bindings. Photo-specific proofs and verification bundles stay in
local storage and are omitted from the file.

See [Teach a Step](../../src/ui/projects/project-methods-lazy/ProjectMethodTeachStep.tsx),
[project look sharing](../../src/ui/projects/project-methods-lazy/projectMethodShare.ts)
and the [look library](../../src/lib/automation/generalImage/methodLibrary.ts).
