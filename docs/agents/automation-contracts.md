# Playbook: automation-subsystem contracts (change recipes + review checklist)

For any agent touching `src/lib/automation/**`, the MenuBar command surface, or generated
automation artifacts — and for reviewing someone else's diff that does. `AGENTS.md` §Automation
boundaries states the rules; this playbook is the procedures. The danger profile here is unique:
most violations **break silently** (a duplicate list drifts, a rename drops a confirmation gate)
and only surface when an agent run does something it shouldn't.

## 1. Adding or changing a command: the manifest is the only door

`src/lib/automation/recipe/commandManifest.ts` (`AUTOMATION_COMMAND_MANIFEST`) is the single
source of truth. Derived from it — never edited in parallel:

- `AUTOMATION_BROWSER_API_METHODS` / `AUTOMATION_EVENT_COMMANDS` (`bridge.ts`) — transport lists.
- `parseAutomationCommand` (`commands.ts`) — switches on the manifest's `payload` binding.
- `AutomationBridge.handleCommand` — switches on `dispatch`.
- `AUTOMATION_AGENT_CAPABILITIES` (`recipes.ts`) — typed against the derived unions, set-identity
  checked by `validateAutomationManifest`.

Every manifest field is a literal from a closed enum, **on purpose**: adding a command is a
compile error until every derived surface is satisfied. Do not "simplify" the enums away — the
closed, verbose posture *is* the contract. Where a copy cannot be derived (the window-API
TypeScript interface, capability prose), it is compile-locked against the manifest, not hand-synced.

**Procedure:** add the manifest row → follow the compile errors until silent → regenerate
artifacts (§3) → run the gates (§6).

## 2. Command identity and danger class (the pin)

`src/lib/automation/recipe/editorCommandCatalogPin.ts` is a byte-for-byte snapshot of every
command MenuBar registers, sorted by id. Two load-bearing fields:

- **`id`** is the fingerprint saved recipes, procedures, and agent transcripts reference.
  Changing one silently breaks all of them — an id change is a migration, not an edit.
- **`sideEffect`** decides `requiresConfirmation` — the only thing standing between an agent and
  a destructive or externally-visible command. Commands that are `destructive` or `external`
  must declare `sideEffect` **at the menu-item definition site**; inference from English titles
  is a fallback for safe classes only, and a gated command that reaches its gate *by inference*
  fails the catalog guard deliberately — a label rename must never silently drop a confirmation.

`MenuBar.commandCatalogPin.test.tsx` asserts the live catalog matches the pin, so any drift is a
loud failure. When it fires, the question is never "how do I update the pin" — it is "did I mean
to change a command's identity or danger class". Watch especially for titles whose verb implies
the wrong class (an ungated "Sort Saved Palette by Hue" shipped because "Sort" inferred
reversible-edit while the command actually persists to localStorage).

## 3. Generated artifacts: regenerate, never hand-edit

`docs/generated/*` and `automation-agent-kit/*` are build outputs:

```
npm run automation:manifest && npm run automation:agent-kit
```

Hand-editing them passes review and then silently diverges on the next regeneration. Merge
conflicts in generated files are resolved by **regenerating on the merged source**, never by
picking a side.

## 4. New authority requires an ADR first

Any new agent authority — export, network, filesystem, spatial, cross-document, or any change to
the consent model — lands its ADR **before** the implementation, following the
`docs/adr/0004`–`0010` pattern: a **closed grammar** (what exactly can be expressed), an
**invariant proof** (what remains impossible), and a **receipt** (what evidence each use leaves).
There is deliberately no generic command-string, shell, browser, file, or script authority; a
diff that adds one is wrong regardless of how it's gated.

## 5. Boundaries that hold the subsystem together

- **UI-neutrality**: `src/lib/automation` never imports React or canvas presentation modules;
  the canvas host injects `canvasPort`. UI state never becomes execution authority.
- **Credentials and provider transports**: in `standalone` and `hosted`, provider credentials
  and transports remain Node or same-device loopback concerns; browser code may prepare reviewed
  payloads but contains neither provider credentials nor a direct provider transport.
  **ADR 0046 exception, `agentic` only:** a user-supplied OpenAI or Gemini key may drive the two
  reviewed browser transports. The key stays in the client-only `gimpshop-library` scope and is
  sent only to the selected provider; it never enters project files, recipes, receipts, exports,
  or Cloud backup. Storage is not consent: the operator explicitly selects and arms the source
  for each run, with the existing bounded grant and review gates. A key compiled into the bundle
  is forbidden in **every** mode. See [ADR 0046](../adr/0046-byo-key-browser-provider-transport.md)
  and [BYO-Key Browser Providers](../AUTOMATION.md#byo-key-browser-providers-agentic-artifact).
- **Fail-closed tests are the safety contract.** Tests asserting `provider-unavailable`,
  consent, budget, witness, or quarantine behavior must never be weakened to pass. If one blocks
  you, the bug is in your change — or you stop and flag it.
- **Generated agent snippets** derive every result from a call's return value. Kit generation
  (`src/lib/automation/agent/agentKit.ts`) rejects DOM scraping and bare `setTimeout` sleeps at
  generation time (bounded *rejection* timeouts stay allowed); waits ride a resolved value,
  event, or polled predicate.

## 6. Gates

```
npm run automation:check             # manifest + validation
npm run automation:artifacts:check   # generated artifacts match source
npx vitest run src/lib/automation src/ui/layout/MenuBar.commandCatalogPin.test.tsx
npm run test:e2e:agent-run           # when runtime/bridge behavior changed
```

## 7. Review checklist (for a diff touching this subsystem)

- [ ] New/changed commands go through `commandManifest.ts` only — no parallel list edited.
- [ ] No command id changed without an explicit migration story for saved recipes.
- [ ] Every `destructive`/`external` command declares `sideEffect` at its definition site.
- [ ] No hand edits under `docs/generated/` or `automation-agent-kit/`.
- [ ] No fail-closed assertion weakened, deleted, or made conditional.
- [ ] No new authority (or consent-model change) without its ADR landing first.
- [ ] No React/DOM import creeping into `src/lib/automation`.
- [ ] No provider credential or direct provider transport in `standalone` / `hosted` browser code;
      `agentic` stays within the ADR 0046 user-supplied-key and consent boundary (§5).
- [ ] No credential compiled into any artifact, including `agentic`.
- [ ] No bare sleep or DOM scrape in generated snippets or their templates.
- [ ] Findings you did not fix (misclassified `sideEffect`, ungated command, owner-level calls)
      are reported explicitly, not skipped.
