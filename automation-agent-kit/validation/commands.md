# GIMPshop Automation Validation Commands

Run these before asking a browser agent to mutate the editor.

```bash
npm run automation:agent-preflight
npm run automation:validate -- --manifest
npm run automation:validate -- --recipe ./client-launch-square.gimpshop-recipe.json
npm run automation:validate -- --command ./agent-command.json
npm run automation:validate -- --command ./creative-brief-agent-command.json
npm run automation:validate -- --command ./openai-mock-edit-agent-command.json
npm run automation:validate -- --command ./photo-action-agent-command.json
npm run automation:validate -- --job-sheet ./automation-job-sheet.json
npm run automation:validate -- --brief ./creative-brief.json
npm run automation:tool-call -- --call ./tool-call.json --out ./agent-command.json
npm run automation:tool-call -- --call ./tool-call-apply-photo-action.json --out ./photo-action-agent-command.json
npm run automation:ai-smoke -- --mock
npm run automation:ai-smoke -- --mock --out ./ai-smoke-report.json
npm run automation:ai-edit -- --mock --instruction-file ./edit-instructions.txt --out ./mock-ai-edit-report.json --command-out ./mock-ai-edit-agent-command.json
npm run automation:ai-edit -- --mock --queue ./ai-edit-queue.json --out-dir ./ai-edit-runs
~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:ai-edit -- --live --allow-remote-content --image ./sample.png --instruction "Denoise this image" --out ./gemini-edit-report.json --command-out ./gemini-edit-agent-command.json
OPENAI_API_KEY=... npm run automation:ai-edit -- --live --provider openai --allow-remote-content --image ./sample.png --instruction "Denoise this image"
~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:ai-smoke -- --live --allow-remote-content --action denoise
OPENAI_API_KEY=... npm run automation:ai-smoke -- --live --provider openai --allow-remote-content --action denoise
npm run automation:brief -- --config ./creative-brief.json --out ./automation-job-sheet.json
npm run automation:brief -- --config ./creative-brief.json --bundle-dir ./automation-handoff-queue
npm run automation:job-sheet -- --config ./automation-job-sheet.json --out-dir ./automation-handoff-queue
```
