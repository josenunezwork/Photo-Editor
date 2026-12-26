// Wait for the bridge's DOM readiness marker instead of sleeping. It is the
// last write of a successful bridge installation, and it is observable even
// when page globals are hidden from the agent.
async function waitForAutomationBridgeRoot(timeoutMs) {
  const budgetMs = timeoutMs || 15000;
  const isReady = () => document.documentElement.getAttribute('data-gimpshop-automation') === 'ready';

  if (isReady()) {
    return true;
  }

  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (!isReady()) {
        return;
      }

      window.clearTimeout(timer);
      observer.disconnect();
      resolve(true);
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error('The Creative Gates automation bridge did not report data-gimpshop-automation="ready" within ' + budgetMs + 'ms. Open Creative Gates and try again.'));
    }, budgetMs);

    observer.observe(document.documentElement, {
      attributeFilter: ['data-gimpshop-automation'],
      attributes: true,
    });
  });
}

// Wait for the automation bridge instead of sleeping. The bridge installs
// window.gimpshopAutomation first and marks the document root with
// data-gimpshop-automation="ready" last, so that attribute mutation is the
// completion signal. Resolves immediately when the bridge is already up.
async function waitForGimpshopAutomation(options) {
  const settings = options || {};
  const methods = settings.methods || [];
  const timeoutMs = settings.timeoutMs || 15000;
  const missingMethods = (api) => methods.filter((name) => typeof api[name] !== 'function');
  const readyApi = () => {
    const api = window.gimpshopAutomation;

    if (!api) {
      return null;
    }

    if (document.documentElement.getAttribute('data-gimpshop-automation') !== 'ready') {
      return null;
    }

    return missingMethods(api).length === 0 ? api : null;
  };
  const immediate = readyApi();

  if (immediate) {
    return immediate;
  }

  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      const api = readyApi();

      if (!api) {
        return;
      }

      window.clearTimeout(timer);
      observer.disconnect();
      resolve(api);
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();

      const api = window.gimpshopAutomation;

      reject(new Error(api
        ? 'window.gimpshopAutomation is missing required methods after ' + timeoutMs + 'ms: ' + missingMethods(api).join(', ') + '. Refresh Creative Gates and try again.'
        : 'window.gimpshopAutomation was not installed within ' + timeoutMs + 'ms. Open Creative Gates, or fall back to dom-event-plan-creative-brief.js.'));
    }, timeoutMs);

    observer.observe(document.documentElement, {
      attributeFilter: ['data-gimpshop-automation'],
      attributes: true,
    });
  });
}

const api = await waitForGimpshopAutomation({ methods: ['getStatus', 'runOpenAiMockEdit'] });

const sourceImage = window.GIMPSHOP_OPENAI_EDIT_SOURCE_IMAGE || {
  dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR42mP47+Dw36Hh/38Gh/8L/v9/4PAfAF6tCzmOBOTtAAAAAElFTkSuQmCC',
  mode: 'open',
  name: 'openai-mock-source.png',
};
const defaultPayload = {
  document: { width: 1080, height: 1080, name: 'OpenAI mock instructed edit', dpi: 72 },
  includeImageContext: true,
  instruction: window.GIMPSHOP_OPENAI_EDIT_INSTRUCTION || 'Remove haze from this foggy product photo.',
  maxRounds: 4,
  ...(sourceImage ? { sourceImage } : {}),
};
const payload = window.GIMPSHOP_OPENAI_EDIT_PAYLOAD || defaultPayload;
// Everything below reads from the resolved value. result.browserRun mirrors
// the run facts the Automation panel renders, so no DOM scrape and no sleep.
const result = await api.runOpenAiMockEdit(payload);
const run = result.browserRun;
const status = api.getStatus();
const commandJsons = result.executions.map((execution) => execution.agentCommandJson);
const toolNames = result.executions.map((execution) => execution.toolCall.name);
const requestedSourceImageName = payload.sourceImage?.name ?? null;

console.log(JSON.stringify({
  commandIncludesPhotoAction: commandJsons.some((commandJson) => commandJson.includes('apply-photo-action')),
  documentName: status.document?.name ?? null,
  hasDocument: status.hasDocument,
  imageContextIncluded: result.imageContextIncluded,
  imageContextSource: run.imageContextSource,
  instruction: run.instruction,
  mutationVerification: run.mutationVerification,
  ok: result.toolCallCount >= 1 && run.source === 'mock' && run.mutationVerification === 'verified' && (requestedSourceImageName === null || run.sourceImageName === requestedSourceImageName),
  requestedSourceImageName,
  responseIds: result.responseIds,
  rounds: result.rounds,
  runSource: run.source,
  sourceImageName: run.sourceImageName,
  toolCallCount: result.toolCallCount,
  toolNames,
  commandJsons,
}, null, 2));
