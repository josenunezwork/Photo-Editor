const api = window.gimpshopAutomation;

if (!api) {
  throw new Error('window.gimpshopAutomation is not available. Open GIMPshop Web and wait for the automation bridge.');
}

if (typeof api.getOpenAiEditStatus !== 'function') {
  throw new Error('window.gimpshopAutomation.getOpenAiEditStatus is not available. Refresh the app and try again.');
}

const readiness = api.getOpenAiEditStatus();
const panel = document.querySelector('[data-automation-openai-harness="ready"]');

console.log(JSON.stringify({
  ok: readiness.browserBridge.ready && readiness.capabilities.canRunMockSmoke,
  canRunLiveSmoke: readiness.capabilities.canRunLiveSmoke,
  canRunSourceImageEdit: readiness.capabilities.canRunSourceImageEdit,
  recommendedNextAction: readiness.recommendedNextAction,
  readiness,
  visiblePanel: {
    imageContext: panel?.getAttribute('data-automation-openai-image-context') ?? null,
    key: panel?.getAttribute('data-automation-openai-key') ?? null,
    model: panel?.getAttribute('data-automation-openai-model') ?? null,
    readiness: panel?.getAttribute('data-automation-openai-readiness') ?? null,
    runSourceImageName: panel?.getAttribute('data-automation-openai-run-source-image-name') ?? null,
    sourceFile: panel?.getAttribute('data-automation-openai-source-file') ?? null,
    sourceFileName: panel?.getAttribute('data-automation-openai-source-file-name') ?? null,
    sourceImage: panel?.getAttribute('data-automation-openai-source-image') ?? null,
  },
}, null, 2));
