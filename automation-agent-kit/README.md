# GIMPshop Web Automation Agent Kit

This folder is a local, offline handoff for LLMs and browser agents working with GIMPshop Web automation.

## Start Here

1. Read prompts/llm-automation-prompt.md for the recipe-writing rules.
2. Read playbook/agent-playbook.md for browser transport order and report checks.
3. Read manifest/agent-capabilities.json to choose the safest command, required input, and validation path.
4. Load manifest/openai-tools.json when an LLM API needs function tool definitions with API-safe names.
5. Use schemas/*.json before generating creative briefs, recipes, visible Agent Command JSON, or job sheets.
6. Validate generated files with validation/commands.md before opening the browser.
7. Convert LLM function-call JSON with examples/tool-call-plan-creative-brief.json and npm run automation:tool-call when the agent emits tool calls.
8. Use examples/tool-call-apply-photo-action.json for a one-step image edit tool call such as denoise.
9. Paste examples/photo-action-agent-command.json into the visible Agent Command inbox for a no-secret browser smoke of the image-action runtime path.
10. Run browser/openai-mock-ai-edit-smoke.js in the app page to prove the OpenAI AI Edit loop mutates the editor through the browser bridge without a real network request.
11. Run browser/openai-mock-source-image-ai-edit-smoke.js to prove source-image import plus the no-key OpenAI AI Edit loop.
12. Run browser/openai-mock-run-ai-edit.js to prove an arbitrary natural-language edit instruction and optional source image without a provider key.
13. Run browser/openai-live-ai-edit-smoke.js after pasting a session key, or click Live Smoke in the AI Edit panel, for browser provider proof.
14. Run npm run automation:openai-smoke -- --mock for local harness verification, compare the shape with validation/openai-smoke-report.example.json, or use --image ./sample.png and --live with OPENAI_API_KEY for CLI image-context/provider proof.
15. Run npm run automation:openai-edit with --mock to verify arbitrary instruction-file plumbing and instruction-keyword photo-action routing without a provider key, then rerun with OPENAI_API_KEY and --command-out when an agent needs live instruction-to-Agent-Command planning outside the browser.
16. Run npm run automation:openai-edit with --mock --queue ./openai-edit-queue.json --out-dir ./openai-edit-runs when an agent needs a repeatable batch of instruction-image jobs; each job folder gets report.json and a replayable agent-command.json when a tool call validates.
17. Run npm run automation:openai-edit with --browser-command-out to create a browser-owned OpenAI edit command without putting the key in Node; it embeds a local source image when --image is present, otherwise it includes a blank document fallback, and --instruction-file works there too.
18. Paste examples/openai-mock-edit-agent-command.json into the visible Agent Command inbox when a browser agent needs a no-key arbitrary instruction proof through the same panel path.
19. Use browser/openai-run-ai-edit.js or examples/openai-edit-agent-command.json for a natural-language AI edit after a session key is set.
20. Prefer examples/creative-brief-agent-command.json for client or campaign intake, or paste examples/social-launch-agent-command.json when you already know the exact task pack.
21. Use browser/*.js snippets for direct page API, DOM event, or visible fallback browser control.

## Included

- Recipes: 5
- Designer loop task packs: 4
- Agent capabilities: 26
- API tool definitions: 18
- Tool-call adapter: npm run automation:tool-call --
- Browser snippets: 9 helpers
- Local validation modes: --manifest, --recipe path/to/recipe.json, --command path/to/agent-command.json, --job-sheet path/to/automation-job-sheet.json, --brief path/to/creative-brief.json

No backend is required. All commands are local npm scripts or browser-page automation surfaces. Live OpenAI AI Edit commands read the API key from the browser session field, while mock OpenAI edit commands never read a provider key; never put API keys in Agent Command JSON. The generated OpenAI default model is gpt-5-mini; override it only when the target key/account supports another Responses API model.
