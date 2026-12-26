# Browser Transport Snippets

Use these snippets inside a browser automation context after opening Creative Gates.

1. Prefer window-api-plan-creative-brief.js when window.gimpshopAutomation is reachable.
2. Use openai-mock-ai-edit-smoke.js when proving the deterministic image-edit loop without sending a network request or storing a provider key.
3. Use openai-mock-source-image-ai-edit-smoke.js when proving source-image import plus the no-key image-edit loop.
4. Use openai-mock-run-ai-edit.js to send an arbitrary instruction payload through window.gimpshopAutomation.runOpenAiMockEdit without a provider key; it defaults to an embedded PNG source image, and payload.sourceImage can override it with a PNG/JPEG/WebP data URL.
5. Use dom-event-plan-creative-brief.js when page globals are hidden but CustomEvent dispatch is available.
6. Use visible-fallback-plan-creative-brief.js when the agent can only interact with visible controls.

The creative-brief snippets plan the same brief into a job sheet and first Agent Command without mutating pixels. The mock smoke calls window.gimpshopAutomation.runOpenAiMockSmoke(), creates a tiny document when needed, and runs the image-edit bridge path with a deterministic mocked Responses payload. The mock source-image smoke calls window.gimpshopAutomation.runOpenAiMockSourceImageSmoke(), opens an embedded PNG through the normal decoder, and proves the source-image report path without a provider key. The mock arbitrary edit snippet calls window.gimpshopAutomation.runOpenAiMockEdit(), routes instruction keywords to a deterministic photo action, opens an embedded PNG or payload.sourceImage before the mocked edit run, and mirrors sourceImageName in the visible report. Browser API mock runs emit gimpshop:openai-automation-run, which updates the visible report and verification badges. Use the external Node CLI handoff for provider-backed work.

## Readiness

No snippet sleeps. Every snippet opens with a readiness helper and waits on a real signal:

- `waitForGimpshopAutomation({ methods })` resolves with `window.gimpshopAutomation` once the bridge is installed AND every listed method is callable. The bridge sets the global first and writes `data-gimpshop-automation="ready"` on the document root last, so the helper observes that attribute mutation and resolves on the same task the bridge finishes installing.
- `waitForAutomationBridgeRoot()` is the DOM-only form used by dom-event-plan-creative-brief.js, for contexts where page globals are hidden but the CustomEvent transport is reachable.
- `waitForAutomationElement(selector)` observes the DOM for a visible panel host, used by visible-fallback-plan-creative-brief.js.

Each helper takes a bounded timeout (15000 ms by default) and rejects with an actionable message on expiry. Those are timeouts, not delays: a ready bridge resolves immediately.

## Return values are the contract

Read results from the resolved value of the bridge call, never from panel DOM attributes. `runOpenAiMockSmoke()`, `runOpenAiMockSourceImageSmoke()`, and `runOpenAiMockEdit(payload)` resolve with the run result plus an additive `browserRun` block:

```
result.browserRun = {
  imageContextLabel,     // e.g. "1080 × 1080 compositor snapshot", or null
  imageContextError,     // non-fatal snapshot capture error, or null
  imageContextSource,    // "canvas" | "compositor" | "disabled" | "none"
  instruction,           // the trimmed instruction the run executed
  mutationVerification,  // "verified" | "unverified" | "failed"
  source,                // "mock"
  sourceImageName,       // imported source image file name, or null
}
```

`mutationVerification` is the same verdict the panel's Mock verification badge shows, and `sourceImageName` is the same value the panel mirrors. The panel remains a human surface; its `data-automation-openai-*` attributes are not an agent API.
