# UX58 — Provider Action Names

Read AGENTS.md and PLAN.md first. Start from clean local 5a04f204 in the
attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol reviewers are read-only. The owner requests continued tasteful
UI/UX and says not to test until the end. Defer all tests, quick/type/lint/docs
checks, builds, browsers, servers, smoke, installs and gates. Keep qualified
published main b2ddd3c1 unchanged. This candidate stays local and unqualified.

## Source evidence and suggested correction

AgentBrowserProviderControl maps Google Gemini and OpenAI into separate rows.
Its input names the provider, but its Save and Forget buttons have only their
generic visible text as a name. A row's plain provider span is not associated
with either button. AgentRunIntakeRegion, CreativePartnerProviderControls and
CreativePlannerWorkspacePanel all use this shared control.

Suggested correction: add provider-specific Save and Forget accessible names
through the existing providerKeyControlCopy module. Begin each name with the
visible action word and identify the provider's API key. Retain the visible
short labels, classes, ordering, input names, write-only password field, draft
clearing, callback arguments, disabled rules and per-run arming. Add no state,
effect, resource, execution or consent change. Data, Undo, Stop, credential and
provider boundaries, accounting and fixed bundle limits remain intact. Record
any required deviation here.

## Ownership and deferred acceptance

Root owns providerKeyControlCopy's two name templates, the two button attributes,
changelog, this spec/index and PLAN. Review existing direct-control, real-store
Ask, planner and intake fixtures, native key setup cases, source policy readers
and census naming. Migrate only a reader that depends on the old generic name.
No new fixture is needed for this reversible naming change.

At the authorized end, inspect the names of both providers' Save and Forget
buttons, including stored/absent and disabled states, voice label matching,
keyboard order, and the unchanged compact layout. Run existing key setup and
storage-failure acceptance, npm run verify:quick, and one npm run gate on the
combined frozen tree under the qualified runtime and unchanged budgets.
All acceptance, typing, announcements and emitted bundle fit remain unrun.
Report the exact source scope, reader compatibility, independent review and
staged source fingerprint. Do not claim native accessibility observations.

## Local candidate and source review

The product diff adds two button aria-labels and two copy templates. Each name
starts with its unchanged visible verb and includes only the public provider
label. Independent product and adversarial source reviews are CLEAR. Existing
control, intake, Ask, planner and native key readers use provider-specific test
ids; the separate spend-recipient source contract is unchanged. No reader
migration or new fixture is needed.

No tests, checks, builds, browsers, servers, smoke, installs or gates ran.
The local commit bypasses hooks under the owner's testing deferral. Native
names/announcements, voice matching, keyboard interaction, existing storage
acceptance and combined bundle fit remain unverified; this is unqualified.

Product and changelog staged diff SHA-256:
838e9c2c1bc8221a63cd9e4ce3874aae485d8561aa9f23ec908a4f41f507f148.
