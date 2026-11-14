# Headless Codex batch recipe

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
  codex exec --cd "$WORK_DIR" --skip-git-repo-check -m "$MODEL" \
  -c 'service_tier="default"' -c 'model_reasoning_effort="low"' \
  --sandbox workspace-write --add-dir "$OUTPUT_DIR" "$TASK"
```

Keep stdout and stderr (including errors) and the supervisor's wallSeconds and
exitCode. The supervisor enforces the deadline and kills the process group,
including surviving children, on completion. Do not share an output destination
between runs. Use the same input files, labels and parameters to compare PNG hashes.
Codex reads AGENTS.md in full on the verified machine. workspace-write and
--add-dir make the output parent writable without authorizing other directories.
The smoke uses model gpt-6.1-sol, default service tier and low reasoning effort.
Authentication/model access still depend on the installed CLI account. See the
[official non-interactive guide](https://developers.openai.com/codex/noninteractive).
