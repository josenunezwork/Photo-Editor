# Headless Antigravity batch recipe

Run from a POSIX shell with Node >=20 and installed repository dependencies.
Use the same prompts/headless-task.md for both CLIs. Replace its <INPUT_DIR>
and <OUTPUT_DIR> placeholders with absolute paths, and save it as task.md in
an existing private output parent. Inputs must be approved by the operator.
Do not attach images to the coding CLI; its tools process them locally.

```bash
WORK_DIR='<absolute-repository-directory>'
OUTPUT_DIR='<absolute-existing-private-output-parent>'
MODEL='<model-id>'
LIMIT_SECONDS='<time-limit-in-seconds-at-most-600-for-the-smoke>'
cd "$WORK_DIR"
npm run automation:agent-preflight
TASK="$(cat "$OUTPUT_DIR/task.md")"
node automation-agent-kit/prompts/run-headless.mjs "$LIMIT_SECONDS" \
  /Users/josenunez/.local/bin/agy -p "$TASK" --model "$MODEL" \
  --dangerously-skip-permissions --add-dir "$OUTPUT_DIR" \
  --print-timeout "${LIMIT_SECONDS}s"
```

Keep stdout and stderr (including errors) and the supervisor's wallSeconds and
exitCode. The supervisor enforces the deadline and kills the process group,
including surviving children, on completion. Do not share an output destination
between runs. Use the same input files, labels and parameters to compare PNG hashes.
Verified with Antigravity 1.5.9 on this machine: AGENTS.md is truncated at
24,000 bytes, so explicitly read AGENT_RULES.md. --mode auto is unavailable on
this account; omit --mode. --sandbox still allows workspace writes and is not a
read-only guarantee. --dangerously-skip-permissions is suitable only for the
operator-authorized working/output directories in this recipe. A tracked
background task holds -p open until it ends; stop what you start. Quota exhaustion
exits nonzero with AGY_ERROR and status RESOURCE_EXHAUSTED on stderr. Output
formats are text, json and stream-json; this recipe uses default text. agy models
lists account model ids; the smoke uses gemini-4-hydrogen-medium. This command
uses the verified executable path; preflight also checks PATH and ~/.local/bin/agy.
