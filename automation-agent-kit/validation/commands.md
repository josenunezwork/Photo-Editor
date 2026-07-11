# GIMPshop Automation Validation Commands

Run these before asking a browser agent to mutate the editor.

```bash
npm run automation:validate -- --manifest
npm run automation:validate -- --recipe ./client-launch-square.gimpshop-recipe.json
npm run automation:validate -- --command ./agent-command.json
npm run automation:validate -- --command ./creative-brief-agent-command.json
npm run automation:validate -- --command ./openai-edit-agent-command.json
npm run automation:validate -- --command ./openai-mock-edit-agent-command.json
npm run automation:validate -- --command ./photo-action-agent-command.json
npm run automation:validate -- --job-sheet ./automation-job-sheet.json
npm run automation:validate -- --brief ./creative-brief.json
npm run automation:tool-call -- --call ./tool-call.json --out ./agent-command.json
npm run automation:tool-call -- --call ./tool-call-apply-photo-action.json --out ./photo-action-agent-command.json
npm run automation:openai-smoke -- --mock
npm run automation:openai-smoke -- --mock --out ./openai-smoke-report.json
npm run automation:openai-edit -- --mock --instruction-file ./edit-instructions.txt --out ./mock-openai-edit-report.json --command-out ./mock-openai-edit-agent-command.json
npm run automation:openai-edit -- --mock --queue ./openai-edit-queue.json --out-dir ./openai-edit-runs
OPENAI_API_KEY=... npm run automation:openai-smoke -- --live --action denoise
OPENAI_API_KEY=... npm run automation:openai-edit -- --image ./sample.png --instruction "Denoise this image" --out ./openai-edit-report.json --command-out ./openai-edit-agent-command.json
OPENAI_API_KEY=... npm run automation:openai-edit -- --image ./sample.png --instruction-file ./edit-instructions.txt --out ./openai-edit-report.json
npm run automation:openai-edit -- --image ./sample.png --instruction "Denoise this image" --browser-command-out ./browser-openai-edit-command.json
npm run automation:brief -- --config ./creative-brief.json --out ./automation-job-sheet.json
npm run automation:brief -- --config ./creative-brief.json --bundle-dir ./automation-handoff-queue
npm run automation:job-sheet -- --config ./automation-job-sheet.json --out-dir ./automation-handoff-queue
```
