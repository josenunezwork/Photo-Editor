# GIMPshop Web Automation Agent Kit

This folder is a local, offline handoff for LLMs and browser agents working with GIMPshop Web automation.

Read AGENT_RULES.md first for local batch work. Run npm run automation:agent-preflight, then use prompts/headless-codex.md or prompts/headless-antigravity.md with the shared prompts/headless-task.md. These coding-agent recipes run the same offline pipelines.

## Start Here

1. Read prompts/llm-automation-prompt.md for the recipe-writing rules.
2. Read playbook/agent-playbook.md for browser transport order and report checks.
3. Read manifest/agent-capabilities.json to choose the safest command, required input, and validation path.
4. Read manifest/agent-run-capabilities.json when using the typed Agent Run companion. It is a capability and consent catalog, not a browser command bridge or provider tool schema.
5. Load manifest/openai-tools.json when an LLM API needs function tool definitions with API-safe names.
6. Use schemas/*.json before generating creative briefs, recipes, visible Agent Command JSON, or job sheets.
7. Validate generated files with validation/commands.md before opening the browser.
8. Convert LLM function-call JSON with examples/tool-call-plan-creative-brief.json and npm run automation:tool-call when the agent emits tool calls.
9. Use examples/tool-call-apply-photo-action.json for a one-step image edit tool call such as denoise.
10. Paste examples/photo-action-agent-command.json into the visible Agent Command inbox for a no-secret browser smoke of the image-action runtime path.
11. Run browser/openai-mock-ai-edit-smoke.js in the app page to prove the OpenAI AI Edit loop mutates the editor through the browser bridge without a real network request.
12. Run browser/openai-mock-source-image-ai-edit-smoke.js to prove source-image import plus the no-key OpenAI AI Edit loop.
13. Run browser/openai-mock-run-ai-edit.js to prove an arbitrary natural-language edit instruction and optional source image without a provider key.
14. Run npm run automation:ai-smoke -- --mock for local harness verification, compare the shape with validation/openai-smoke-report.example.json, or use --image ./sample.png and --live through ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- for the Gemini-first smoke proof.
15. Run npm run automation:ai-edit with --mock to verify arbitrary instruction-file plumbing and instruction-keyword photo-action routing without a provider key, then rerun it through ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- with --live --allow-remote-content when an agent needs Gemini-first instruction-to-Agent-Command planning outside the browser.
16. Gemini live planning defaults to gemini-4-carbon and reads GEMINI_API_KEY, then GOOGLE_API_KEY. Use --provider openai for an explicit OpenAI run; browser commands never read either key.
17. Run npm run automation:ai-edit with --mock --queue ./ai-edit-queue.json --out-dir ./ai-edit-runs when an agent needs a repeatable batch of instruction-image jobs; each job folder gets report.json and a replayable agent-command.json when a tool call validates.
18. Paste examples/openai-mock-edit-agent-command.json into the visible Agent Command inbox when a browser agent needs a no-key arbitrary instruction proof through the same panel path.
19. Prefer examples/creative-brief-agent-command.json for client or campaign intake, or paste examples/social-launch-agent-command.json when you already know the exact task pack.
20. Use browser/*.js snippets for direct page API, DOM event, or visible fallback browser control.

## Included

- Recipes: 5
- Designer loop task packs: 4
- Agent capabilities: 59
- API tool definitions: 43
- Tool-call adapter: npm run automation:tool-call --
- Browser snippets: 6 helpers
- Local validation modes: --manifest, --recipe path/to/recipe.json, --command path/to/agent-command.json, --job-sheet path/to/automation-job-sheet.json, --brief path/to/creative-brief.json

No backend is required. Browser commands are deterministic and never read provider credentials. Use the local Node CLI handoff for provider-backed work, and never put API keys in Agent Command JSON. Live ai-edit defaults to Gemini model gemini-4-carbon (GEMINI_API_KEY, then GOOGLE_API_KEY); use --provider openai for OpenAI. The browser mock remains based on the OpenAI-shaped compatibility harness with default model gpt-6.2-sol.
