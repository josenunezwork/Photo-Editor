# ADR 0206 — Draft ADR: eslint-disable directives are mechanically protected

Status: draft. Decision: the `comments:check` gate gains rule 7 and rule 8.

- Rule 7: every `eslint-disable`, `-line` and `-next-line` directive carries ` -- <reason>`. Existing bare
  directives (17 sites) are a per-file backlog under the same two-way ratchet as rules 1-5.
- Rule 8: compared with the merge base (`GATE_BASE`, default `origin/main`), a deleted directive whose covered
  line is still present unchanged fails. Deleting a directive hides a reason; it never fixes the code.

The existing exemption of directive lines from the line rules is unchanged. Rule 8 is skipped, with a warning,
when the base cannot be resolved.
